from __future__ import annotations

import time
from typing import Any, Dict, List, Tuple

import cv2
import numpy as np


def compute_corridor_intersection(
    bbox: List[int],
    frame_w: int,
    frame_h: int,
) -> Tuple[bool, float]:
    """
    Checks whether a bounding box intersects the estimated trapezoidal forward walking corridor.
    At top horizon (y = 0.25*h) width spans [0.35w..0.65w]; at ground foreground (y = h) [0.22w..0.78w].
    """
    if frame_w <= 0 or frame_h <= 0:
        return False, 0.0
    bx, by, bw, bh = bbox
    bx2 = bx + bw
    by2 = by + bh
    if bw <= 0 or bh <= 0:
        return False, 0.0

    # Evaluate corridor bounds at the vertical midpoint of the lower half of the object (ground contact)
    contact_y = min(float(frame_h), by + bh * 0.85)
    t = max(0.0, min(1.0, (contact_y - frame_h * 0.25) / max(1.0, frame_h * 0.75)))
    corr_left = frame_w * (0.35 - 0.13 * t)
    corr_right = frame_w * (0.65 + 0.13 * t)

    inter_w = max(0.0, min(float(bx2), corr_right) - max(float(bx), corr_left))
    overlap_ratio = inter_w / float(max(1, bw))
    in_corridor = (inter_w > 0.0) and (
        overlap_ratio >= 0.28 or (corr_left <= (bx + bw / 2.0) <= corr_right)
    )
    return in_corridor, min(1.0, overlap_ratio)


def _overlaps_any(bbox: List[int], boxes: List[List[int]], threshold: float = 0.35) -> bool:
    ax1, ay1, aw, ah = bbox
    ax2, ay2 = ax1 + aw, ay1 + ah
    area_a = max(1, aw * ah)
    for bx, by, bw, bh in boxes:
        ix1, iy1 = max(ax1, bx), max(ay1, by)
        ix2, iy2 = min(ax2, bx + bw), min(ay2, by + bh)
        inter = max(0, ix2 - ix1) * max(0, iy2 - iy1)
        if inter / float(area_a) >= threshold:
            return True
    return False


def detect_structural_and_ground_hazards(
    bgr: np.ndarray,
    existing_boxes: List[List[int]],
    visibility_ok: bool = True,
) -> Tuple[List[Dict[str, Any]], Dict[str, bool]]:
    """
    Detects stairs/steps, ground depressions/potholes, and strong unlabelled vertical poles/barriers
    inside the forward walking corridor using OpenCV gradients & adaptive local contrast.
    Returns (detections, flags). Never fabricates hazards on dark/blocked/plain uniform surfaces.
    """
    flags = {"stairsDetected": False, "roadEdgeDetected": False, "potholeRisk": False}
    if not visibility_ok:
        return [], flags

    h, w = bgr.shape[:2]
    if h < 80 or w < 100:
        return [], flags

    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    results: List[Dict[str, Any]] = []
    now_ms = int(time.time() * 1000)

    # 1. Lower foreground corridor ROI for stairs & potholes
    rx1, rx2 = int(w * 0.24), int(w * 0.76)
    ry1, ry2 = int(h * 0.56), int(h * 0.96)
    ground_roi = gray[ry1:ry2, rx1:rx2]
    if ground_roi.size > 0:
        gy = np.abs(cv2.Sobel(ground_roi, cv2.CV_32F, 0, 1, ksize=3))
        row_energy = np.mean(gy, axis=1)
        ridge_mask = row_energy > max(28.0, float(np.mean(row_energy)) * 1.9 + 12.0)

        # Count separated horizontal step-like ridges (spaced >= 3 px apart)
        step_peaks = 0
        last_peak = -10
        for r_idx, is_ridge in enumerate(ridge_mask):
            if is_ridge and (r_idx - last_peak) >= 4:
                step_peaks += 1
                last_peak = r_idx

        if step_peaks >= 5:
            bbox = [rx1, int(h * 0.60), rx2 - rx1, int(h * 0.34)]
            if not _overlaps_any(bbox, existing_boxes, 0.55):
                flags["stairsDetected"] = True
                results.append(
                    {
                        "id": f"py-stairs-{now_ms}",
                        "label": "stairs",
                        "confidence": 0.66,
                        "bbox": bbox,
                        "position": "CENTER",
                        "severity": "HIGH",
                        "alertMessage": "Possible stairs or steps ahead. Please slow down.",
                        "source": "PYTHON_OPENCV_HAZARD",
                    }
                )

        # Ground depression / open drain check via adaptive local dark contrast
        local_bg = cv2.GaussianBlur(ground_roi, (31, 31), 0)
        diff = local_bg.astype(np.int16) - ground_roi.astype(np.int16)
        dark_blob = (diff > 38) & (ground_roi < 60)
        blob_ratio = float(np.mean(dark_blob))
        if 0.04 <= blob_ratio <= 0.36 and not flags["stairsDetected"]:
            ys, xs = np.where(dark_blob)
            if len(xs) > 25:
                bx = rx1 + int(np.min(xs))
                by = ry1 + int(np.min(ys))
                bw = max(12, int(np.max(xs) - np.min(xs)))
                bh = max(12, int(np.max(ys) - np.min(ys)))
                bbox = [bx, by, bw, bh]
                if not _overlaps_any(bbox, existing_boxes, 0.45):
                    flags["potholeRisk"] = True
                    results.append(
                        {
                            "id": f"py-ground-{now_ms}",
                            "label": "ground depression",
                            "confidence": 0.57,
                            "bbox": bbox,
                            "position": "CENTER",
                            "severity": "MEDIUM",
                            "alertMessage": "Possible pothole or uneven ground ahead.",
                            "source": "PYTHON_OPENCV_HAZARD",
                        }
                    )

    # 2. Vertical pole / pillar check inside central corridor when not already covered by COCO detections
    mx1, mx2 = int(w * 0.35), int(w * 0.65)
    my1, my2 = int(h * 0.22), int(h * 0.85)
    mid_roi = gray[my1:my2, mx1:mx2]
    if mid_roi.size > 0:
        gx = np.abs(cv2.Sobel(mid_roi, cv2.CV_32F, 1, 0, ksize=3))
        col_energy = np.mean(gx, axis=0)
        # Sharp isolated narrow vertical peaks spanning central corridor height
        strong_cols = np.where(col_energy > max(44.0, float(np.mean(col_energy)) * 2.4 + 14.0))[0]
        if 2 <= len(strong_cols) <= int((mx2 - mx1) * 0.14):
            span = int(strong_cols[-1] - strong_cols[0])
            if 4 <= span <= int(w * 0.14):
                bbox = [mx1 + int(strong_cols[0]), my1, max(16, span + 12), my2 - my1]
                if not _overlaps_any(bbox, existing_boxes, 0.30):
                    results.append(
                        {
                            "id": f"py-pole-{now_ms}",
                            "label": "pole or barrier",
                            "confidence": 0.56,
                            "bbox": bbox,
                            "position": "CENTER",
                            "severity": "MEDIUM",
                            "alertMessage": "Possible vertical pole or obstacle ahead.",
                            "source": "PYTHON_OPENCV_HAZARD",
                        }
                    )

    # 3. Road/curb edge heuristic on outer lower borders
    lower_edges = cv2.Canny(gray[int(h * 0.65) :, :], 55, 145)
    left_edge_density = float(np.mean(lower_edges[:, : int(w * 0.22)] > 0))
    right_edge_density = float(np.mean(lower_edges[:, int(w * 0.78) :] > 0))
    if left_edge_density > 0.08 or right_edge_density > 0.08:
        flags["roadEdgeDetected"] = True

    return results, flags


def analyze_walking_corridor(
    detections: List[Dict[str, Any]],
    visibility_ok: bool,
    stabilizer_status: str,
    hazard_flags: Dict[str, bool],
) -> Dict[str, Any]:
    """
    Synthesizes left/center/right region occupancy, free walking corridor state,
    and conservative lateral shift recommendation (only when verified clear on target side).
    """
    left_items = [d for d in detections if d.get("position") == "LEFT"]
    right_items = [d for d in detections if d.get("position") == "RIGHT"]
    center_items = [d for d in detections if d.get("inCorridor") or d.get("position") == "CENTER"]

    if not visibility_ok or stabilizer_status == "BLUR_SKIPPED":
        return {
            "pathStatus": "UNCERTAIN",
            "corridorClear": False,
            "freeCorridorSummary": "I cannot clearly determine the safe path. Please slow down and check your surroundings.",
            "regions": {
                "leftCount": len(left_items),
                "centerCount": len(center_items),
                "rightCount": len(right_items),
            },
            "suggestedShift": None,
            **hazard_flags,
        }

    if len(center_items) == 0:
        return {
            "pathStatus": "CLEAR",
            "corridorClear": True,
            "freeCorridorSummary": "Path appears clear ahead.",
            "regions": {
                "leftCount": len(left_items),
                "centerCount": 0,
                "rightCount": len(right_items),
            },
            "suggestedShift": None,
            **hazard_flags,
        }

    top_risk = center_items[0].get("riskLevel", "CAUTION")
    approaching_anywhere = any(
        d.get("movementState") in {"APPROACHING", "CROSSING_LEFT_TO_RIGHT", "CROSSING_RIGHT_TO_LEFT", "ENTERING_PATH"}
        for d in detections
    )

    # Only advise moving slightly left/right if target side has 0 obstacles AND no moving threat nearby
    suggested_shift = None
    if not approaching_anywhere and not hazard_flags.get("stairsDetected"):
        if len(left_items) == 0 and len(right_items) > 0:
            suggested_shift = "SLIGHTLY_LEFT"
        elif len(right_items) == 0 and len(left_items) > 0:
            suggested_shift = "SLIGHTLY_RIGHT"
        elif len(left_items) == 0 and len(right_items) == 0:
            suggested_shift = None  # Pure center obstacle: user can pause or check either side carefully

    path_status = "BLOCKED_CRITICAL" if top_risk == "CRITICAL" else (
        "BLOCKED_WARNING" if top_risk == "WARNING" else "CAUTION"
    )
    summary = (
        center_items[0].get("alertMessage")
        or "Obstacle in walking corridor ahead. Please slow down."
    )

    return {
        "pathStatus": path_status,
        "corridorClear": False,
        "freeCorridorSummary": summary,
        "regions": {
            "leftCount": len(left_items),
            "centerCount": len(center_items),
            "rightCount": len(right_items),
        },
        "suggestedShift": suggested_shift,
        **hazard_flags,
    }
