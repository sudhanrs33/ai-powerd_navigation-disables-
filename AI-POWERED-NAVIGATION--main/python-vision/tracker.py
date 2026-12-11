from __future__ import annotations

import math
import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np


# Conservative visual-height priors (only used for relative monocular proximity bands,
# never presented as calibrated metric distance guarantees).
CLASS_PRIORITY_CLASSES = {"car", "bus", "truck", "motorcycle", "bicycle"}

RISK_ORDER = {
    "INFORMATIONAL": 1,
    "CAUTION": 2,
    "WARNING": 3,
    "CRITICAL": 4,
}


def _bbox_iou(a: List[int], b: List[int]) -> float:
    ax1, ay1, aw, ah = a
    bx1, by1, bw, bh = b
    ax2, ay2 = ax1 + aw, ay1 + ah
    bx2, by2 = bx1 + bw, by1 + bh
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    iw, ih = max(0, ix2 - ix1), max(0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0:
        return 0.0
    union = aw * ah + bw * bh - inter
    return float(inter) / float(max(1, union))


def estimate_relative_distance_band(
    bbox: List[int],
    frame_w: int,
    frame_h: int,
    label: str,
) -> Tuple[str, Optional[float]]:
    """
    Estimates conservative monocular relative proximity band ('IMMEDIATE', 'NEAR', 'MID', 'FAR')
    plus a relative proximity index in [0.0..1.0] (1.0 = closest) without fabricating exact meters.
    """
    if frame_w <= 0 or frame_h <= 0:
        return "UNKNOWN", None
    _x, _y, bw, bh = bbox
    height_ratio = float(bh) / float(frame_h)
    area_ratio = float(bw * bh) / float(max(1, frame_w * frame_h))
    score = max(height_ratio, math.sqrt(max(0.0, area_ratio)))

    # Vehicles look dangerously close sooner at smaller height ratios than chairs/cups
    is_vehicle = label.lower() in CLASS_PRIORITY_CLASSES
    if is_vehicle:
        if score >= 0.42 or area_ratio >= 0.24:
            return "IMMEDIATE", round(min(1.0, score * 1.4), 2)
        if score >= 0.24 or area_ratio >= 0.09:
            return "NEAR", round(min(1.0, score * 1.4), 2)
        if score >= 0.12:
            return "MID", round(min(1.0, score * 1.4), 2)
        return "FAR", round(min(1.0, score * 1.4), 2)

    if score >= 0.56 or area_ratio >= 0.28:
        return "IMMEDIATE", round(min(1.0, score * 1.25), 2)
    if score >= 0.34 or area_ratio >= 0.12:
        return "NEAR", round(min(1.0, score * 1.25), 2)
    if score >= 0.18:
        return "MID", round(min(1.0, score * 1.25), 2)
    return "FAR", round(min(1.0, score * 1.25), 2)


@dataclass
class TrackState:
    track_id: str
    label: str
    kf: cv2.KalmanFilter
    bbox: List[int]
    confidence: float
    last_seen_ts: float
    first_seen_ts: float
    hits: int = 1
    missed: int = 0
    # Normalized history for multi-frame scale/path hysteresis
    height_ratios: List[float] = field(default_factory=list)
    center_x_ratios: List[float] = field(default_factory=list)
    smoothed_vx: float = 0.0
    smoothed_vy: float = 0.0
    smoothed_scale_rate: float = 0.0
    movement_state: str = "STATIONARY"
    risk_level: str = "INFORMATIONAL"
    risk_pending_level: str = "INFORMATIONAL"
    risk_pending_count: int = 0
    in_corridor: bool = False
    was_in_corridor: bool = False


class ObstacleTracker:
    """
    Temporal multi-object tracker using OpenCV 2D Kalman filters + ego-motion compensation:
    - Separates camera pan/shake (ego_dx, ego_dy) from true obstacle movement.
    - Classifies STATIONARY, APPROACHING, MOVING_AWAY, CROSSING_LEFT_TO_RIGHT,
      CROSSING_RIGHT_TO_LEFT, ENTERING_PATH, LEAVING_PATH, and DANGEROUSLY_CLOSE.
    - Applies risk-level hysteresis so alerts do not rapidly flicker.
    """

    def __init__(self, max_tracks: int = 32, max_missed_frames: int = 4) -> None:
        self.max_tracks = max_tracks
        self.max_missed_frames = max_missed_frames
        self._next_seq: int = 1
        self._tracks: Dict[str, TrackState] = {}
        self._last_ts: Optional[float] = None

    def reset(self) -> None:
        self._tracks.clear()
        self._next_seq = 1
        self._last_ts = None

    def _new_kalman(self, cx: float, cy: float) -> cv2.KalmanFilter:
        kf = cv2.KalmanFilter(4, 2)
        kf.transitionMatrix = np.array(
            [[1, 0, 1, 0], [0, 1, 0, 1], [0, 0, 1, 0], [0, 0, 0, 1]],
            dtype=np.float32,
        )
        kf.measurementMatrix = np.array(
            [[1, 0, 0, 0], [0, 1, 0, 0]],
            dtype=np.float32,
        )
        kf.processNoiseCov = np.eye(4, dtype=np.float32) * 0.04
        kf.measurementNoiseCov = np.eye(2, dtype=np.float32) * 2.5
        kf.errorCovPost = np.eye(4, dtype=np.float32) * 10.0
        kf.statePost = np.array([[cx], [cy], [0.0], [0.0]], dtype=np.float32)
        return kf

    def _classify_movement(
        self,
        track: TrackState,
        vx_norm_per_sec: float,
        scale_rate_per_sec: float,
        distance_band: str,
        in_corridor: bool,
    ) -> str:
        # Never infer trajectory from a single frame
        if track.hits < 2:
            if distance_band == "IMMEDIATE" and in_corridor:
                return "DANGEROUSLY_CLOSE"
            return "STATIONARY"

        # Strong negative growth -> receding away from user
        if scale_rate_per_sec <= -0.045:
            return "MOVING_AWAY"

        # Strong positive growth -> approaching camera
        if scale_rate_per_sec >= 0.055:
            if distance_band == "IMMEDIATE" and in_corridor:
                return "DANGEROUSLY_CLOSE"
            return "APPROACHING"

        # Horizontal crossing across walking corridor
        if abs(vx_norm_per_sec) >= 0.08:
            if not track.was_in_corridor and in_corridor:
                return "ENTERING_PATH"
            if track.was_in_corridor and not in_corridor:
                return "LEAVING_PATH"
            return (
                "CROSSING_LEFT_TO_RIGHT"
                if vx_norm_per_sec > 0
                else "CROSSING_RIGHT_TO_LEFT"
            )

        if distance_band == "IMMEDIATE" and in_corridor:
            return "DANGEROUSLY_CLOSE"
        return "STATIONARY"

    def _evaluate_candidate_risk(
        self,
        label: str,
        movement_state: str,
        distance_band: str,
        in_corridor: bool,
        hits: int,
    ) -> str:
        if movement_state in {"MOVING_AWAY", "LEAVING_PATH"}:
            return "INFORMATIONAL"

        is_priority = label.lower() in CLASS_PRIORITY_CLASSES

        if movement_state == "DANGEROUSLY_CLOSE":
            return "CRITICAL"
        if movement_state == "APPROACHING":
            if is_priority or distance_band in {"IMMEDIATE", "NEAR"} or in_corridor:
                return "CRITICAL" if distance_band in {"IMMEDIATE", "NEAR"} or is_priority else "WARNING"
            return "CAUTION"
        if movement_state in {"CROSSING_LEFT_TO_RIGHT", "CROSSING_RIGHT_TO_LEFT", "ENTERING_PATH"}:
            if in_corridor or is_priority:
                return "WARNING" if hits >= 2 else "CAUTION"
            return "CAUTION"

        # Stationary object
        if in_corridor:
            if distance_band == "IMMEDIATE":
                return "CRITICAL"
            if distance_band == "NEAR" or is_priority:
                return "WARNING"
            return "CAUTION"

        if is_priority and distance_band in {"IMMEDIATE", "NEAR"}:
            return "CAUTION"
        return "INFORMATIONAL"

    def _apply_risk_hysteresis(self, track: TrackState, candidate_risk: str) -> str:
        if track.hits <= 1:
            # First frame cannot escalate straight to WARNING/CRITICAL unless physically immediate in corridor
            if RISK_ORDER[candidate_risk] > RISK_ORDER["CAUTION"] and track.movement_state != "DANGEROUSLY_CLOSE":
                candidate_risk = "CAUTION"
            track.risk_level = candidate_risk
            track.risk_pending_level = candidate_risk
            track.risk_pending_count = 0
            return track.risk_level

        if candidate_risk == track.risk_level:
            track.risk_pending_level = candidate_risk
            track.risk_pending_count = 0
            return track.risk_level

        # Immediate de-escalation when an obstacle is confirmed moving away/leaving and not immediate
        if candidate_risk == "INFORMATIONAL" and track.movement_state in {"MOVING_AWAY", "LEAVING_PATH"}:
            track.risk_level = "INFORMATIONAL"
            track.risk_pending_level = "INFORMATIONAL"
            track.risk_pending_count = 0
            return track.risk_level

        # Immediate escalation allowed for sudden CRITICAL safety threats when tracked across >= 2 frames
        if candidate_risk == "CRITICAL" and track.hits >= 2:
            track.risk_level = "CRITICAL"
            track.risk_pending_level = "CRITICAL"
            track.risk_pending_count = 0
            return track.risk_level

        if track.risk_pending_level == candidate_risk:
            track.risk_pending_count += 1
        else:
            track.risk_pending_level = candidate_risk
            track.risk_pending_count = 1

        if track.risk_pending_count >= 2:
            track.risk_level = candidate_risk
            track.risk_pending_count = 0

        return track.risk_level

    def update(
        self,
        raw_detections: List[Dict[str, Any]],
        frame_w: int,
        frame_h: int,
        ego_dx: float = 0.0,
        ego_dy: float = 0.0,
        corridor_fn=None,
        timestamp_s: Optional[float] = None,
    ) -> List[Dict[str, Any]]:
        now = timestamp_s if timestamp_s is not None else time.monotonic()
        dt = max(0.05, min(1.5, now - self._last_ts)) if self._last_ts is not None else 0.25
        self._last_ts = now

        # 1. Predict all existing tracks + compensate global camera ego-motion cleanly
        for tr in self._tracks.values():
            tr.kf.statePost[0, 0] += float(ego_dx)
            tr.kf.statePost[1, 0] += float(ego_dy)
            tr.kf.statePre = tr.kf.predict()
            tr.missed += 1

        # 2. Match detections to existing tracks by label + IoU/centroid proximity
        unmatched_det_indices = set(range(len(raw_detections)))
        matched_pairs: List[Tuple[str, int]] = []
        used_track_ids = set()

        candidates: List[Tuple[float, str, int]] = []
        max_center_dist = max(48.0, math.hypot(frame_w, frame_h) * 0.18)

        for tid, tr in self._tracks.items():
            pred_cx = float(tr.kf.statePre[0, 0])
            pred_cy = float(tr.kf.statePre[1, 0])
            for idx, det in enumerate(raw_detections):
                if det["label"] != tr.label:
                    continue
                bx, by, bw, bh = det["bbox"]
                dcx, dcy = bx + bw / 2.0, by + bh / 2.0
                dist = math.hypot(dcx - pred_cx, dcy - pred_cy)
                iou = _bbox_iou(tr.bbox, det["bbox"])
                if iou >= 0.15 or dist <= max_center_dist:
                    score = iou * 2.0 + max(0.0, 1.0 - dist / max_center_dist)
                    candidates.append((score, tid, idx))

        candidates.sort(key=lambda item: item[0], reverse=True)
        for _score, tid, det_idx in candidates:
            if tid in used_track_ids or det_idx not in unmatched_det_indices:
                continue
            used_track_ids.add(tid)
            unmatched_det_indices.remove(det_idx)
            matched_pairs.append((tid, det_idx))

        # 3. Update matched tracks + create new tracks
        enriched_detections: List[Dict[str, Any]] = []
        wall_ts = time.time()

        def _update_track(tr: TrackState, det: Dict[str, Any], is_new: bool) -> Dict[str, Any]:
            bx, by, bw, bh = det["bbox"]
            dcx, dcy = bx + bw / 2.0, by + bh / 2.0
            in_corridor, corridor_overlap = (
                corridor_fn(det["bbox"], frame_w, frame_h)
                if corridor_fn is not None
                else (det.get("position") == "CENTER", 0.5)
            )
            tr.was_in_corridor = tr.in_corridor if not is_new else in_corridor
            tr.in_corridor = in_corridor

            if not is_new:
                prev_cx = float(tr.kf.statePost[0, 0])
                prev_cy = float(tr.kf.statePost[1, 0])
                raw_inst_vx = (dcx - prev_cx) / max(1, frame_w) / dt
                raw_inst_vy = (dcy - prev_cy) / max(1, frame_h) / dt
                tr.smoothed_vx = 0.55 * raw_inst_vx + 0.45 * tr.smoothed_vx
                tr.smoothed_vy = 0.55 * raw_inst_vy + 0.45 * tr.smoothed_vy
                tr.kf.correct(np.array([[np.float32(dcx)], [np.float32(dcy)]]))
                tr.hits += 1
            else:
                tr.smoothed_vx = 0.0
                tr.smoothed_vy = 0.0

            h_ratio = float(bh) / float(max(1, frame_h))
            cx_ratio = dcx / float(max(1, frame_w))
            tr.height_ratios = (tr.height_ratios + [h_ratio])[-6:]
            tr.center_x_ratios = (tr.center_x_ratios + [cx_ratio])[-6:]

            if len(tr.height_ratios) >= 2:
                # Look at recent short-horizon (<=3 frames) scale trend so direction reversals respond rapidly
                lookback = min(3, len(tr.height_ratios) - 1)
                total_scale_delta = tr.height_ratios[-1] - tr.height_ratios[-1 - lookback]
                inst_scale_rate = total_scale_delta / max(0.08, dt * lookback)
                tr.smoothed_scale_rate = 0.65 * inst_scale_rate + 0.35 * tr.smoothed_scale_rate
            else:
                tr.smoothed_scale_rate = 0.0

            tr.bbox = det["bbox"]
            tr.confidence = det["confidence"]
            tr.last_seen_ts = now
            tr.missed = 0

            dist_band, rel_prox = estimate_relative_distance_band(
                det["bbox"], frame_w, frame_h, det["label"]
            )
            movement_state = self._classify_movement(
                tr,
                tr.smoothed_vx,
                tr.smoothed_scale_rate,
                dist_band,
                in_corridor,
            )
            tr.movement_state = movement_state
            cand_risk = self._evaluate_candidate_risk(
                det["label"], movement_state, dist_band, in_corridor, tr.hits
            )
            stable_risk = self._apply_risk_hysteresis(tr, cand_risk)

            severity = (
                "HIGH"
                if stable_risk in {"CRITICAL", "WARNING"}
                else ("MEDIUM" if stable_risk == "CAUTION" else "LOW")
            )

            return {
                **det,
                "trackId": tr.track_id,
                "timestamp": round(wall_ts, 3),
                "hits": tr.hits,
                "inCorridor": in_corridor,
                "corridorOverlap": round(corridor_overlap, 2),
                "distanceBand": dist_band,
                "relativeProximity": rel_prox,
                "movementState": movement_state,
                "riskLevel": stable_risk,
                "severity": severity,
                "velocityNorm": [round(tr.smoothed_vx, 3), round(tr.smoothed_vy, 3)],
                "closingRate": round(tr.smoothed_scale_rate, 3),
            }

        for tid, det_idx in matched_pairs:
            enriched_detections.append(
                _update_track(self._tracks[tid], raw_detections[det_idx], is_new=False)
            )

        for det_idx in sorted(unmatched_det_indices):
            det = raw_detections[det_idx]
            bx, by, bw, bh = det["bbox"]
            tid = f"trk-{self._next_seq}"
            self._next_seq += 1
            tr = TrackState(
                track_id=tid,
                label=det["label"],
                kf=self._new_kalman(bx + bw / 2.0, by + bh / 2.0),
                bbox=det["bbox"],
                confidence=det["confidence"],
                last_seen_ts=now,
                first_seen_ts=now,
            )
            self._tracks[tid] = tr
            enriched_detections.append(_update_track(tr, det, is_new=True))

        # 4. Prune expired tracks and enforce bounded memory
        stale_ids = [
            tid for tid, tr in self._tracks.items() if tr.missed > self.max_missed_frames
        ]
        for tid in stale_ids:
            del self._tracks[tid]

        if len(self._tracks) > self.max_tracks:
            sorted_ids = sorted(
                self._tracks.keys(), key=lambda k: self._tracks[k].last_seen_ts
            )
            for k in sorted_ids[: len(self._tracks) - self.max_tracks]:
                del self._tracks[k]

        # Prioritize most critical / closest corridor detections first
        enriched_detections.sort(
            key=lambda d: (
                RISK_ORDER.get(d.get("riskLevel", "INFORMATIONAL"), 1),
                1 if d.get("inCorridor") else 0,
                d.get("relativeProximity") or 0.0,
            ),
            reverse=True,
        )
        return enriched_detections
