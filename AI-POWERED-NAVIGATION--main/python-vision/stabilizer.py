from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, Dict, Optional, Tuple

import cv2
import numpy as np


@dataclass
class StabilizationOutput:
    stabilized_bgr: np.ndarray
    status: str  # INITIALIZING | ACTIVE | LOW_FEATURES | BLUR_SKIPPED | HIGH_SHAKE
    shake_level: str  # LOW | MODERATE | HIGH
    shake_magnitude_px: float
    ego_dx: float  # Net background shift X in output coordinates
    ego_dy: float  # Net background shift Y in output coordinates
    ego_da_deg: float
    feature_count: int
    inlier_ratio: float
    smoothed_applied: bool

    def to_metadata(self) -> Dict[str, Any]:
        return {
            "status": self.status,
            "shakeLevel": self.shake_level,
            "shakeMagnitudePx": round(self.shake_magnitude_px, 2),
            "egoShiftPx": [round(self.ego_dx, 2), round(self.ego_dy, 2)],
            "egoRotationDeg": round(self.ego_da_deg, 2),
            "featureCount": self.feature_count,
            "inlierRatio": round(self.inlier_ratio, 2),
            "smoothedApplied": self.smoothed_applied,
        }


class VideoStabilizer:
    """
    Lightweight real-time OpenCV software stabilizer designed for walking mobile video:
    - Uses CLAHE-normalized grayscale copy for Lucas-Kanade optical flow in low light.
    - Uses RANSAC partial affine estimation so moving foreground objects do not skew ego-motion.
    - Smooths camera trajectory via EMA while clamping warp shifts (<= 7.5% frame, <= 3.5 deg)
      and BORDER_REPLICATE padding to preserve field-of-view without black borders or distortion.
    """

    def __init__(
        self,
        smoothing_alpha: float = 0.25,
        max_shift_ratio: float = 0.075,
        max_angle_deg: float = 3.5,
    ) -> None:
        self.smoothing_alpha = smoothing_alpha
        self.max_shift_ratio = max_shift_ratio
        self.max_angle_deg = max_angle_deg
        self._clahe = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(8, 8))

        self.prev_gray: Optional[np.ndarray] = None
        self.prev_pts: Optional[np.ndarray] = None
        self.prev_dims: Optional[Tuple[int, int]] = None

        # Raw accumulated camera path vs EMA-smoothed desired camera path
        self.cum_x: float = 0.0
        self.cum_y: float = 0.0
        self.cum_a: float = 0.0
        self.smooth_x: float = 0.0
        self.smooth_y: float = 0.0
        self.smooth_a: float = 0.0
        self.prev_corr_x: float = 0.0
        self.prev_corr_y: float = 0.0
        self.prev_corr_a: float = 0.0

    def reset(self) -> None:
        self.prev_gray = None
        self.prev_pts = None
        self.prev_dims = None
        self.cum_x = 0.0
        self.cum_y = 0.0
        self.cum_a = 0.0
        self.smooth_x = 0.0
        self.smooth_y = 0.0
        self.smooth_a = 0.0
        self.prev_corr_x = 0.0
        self.prev_corr_y = 0.0
        self.prev_corr_a = 0.0

    def _prepare_tracking_gray(self, bgr: np.ndarray) -> Tuple[np.ndarray, float, float, float]:
        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
        mean_luma = float(np.mean(gray))
        contrast_std = float(np.std(gray))
        sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
        if mean_luma < 85.0:
            track_gray = self._clahe.apply(gray)
        else:
            track_gray = gray
        return track_gray, mean_luma, contrast_std, sharpness

    def _detect_features(self, gray: np.ndarray) -> Optional[np.ndarray]:
        return cv2.goodFeaturesToTrack(
            gray,
            maxCorners=140,
            qualityLevel=0.015,
            minDistance=18,
            blockSize=5,
        )

    def process(self, bgr: np.ndarray) -> StabilizationOutput:
        h, w = bgr.shape[:2]
        if h < 32 or w < 32:
            return StabilizationOutput(
                stabilized_bgr=bgr,
                status="LOW_FEATURES",
                shake_level="LOW",
                shake_magnitude_px=0.0,
                ego_dx=0.0,
                ego_dy=0.0,
                ego_da_deg=0.0,
                feature_count=0,
                inlier_ratio=0.0,
                smoothed_applied=False,
            )

        track_gray, _luma, contrast_std, sharpness = self._prepare_tracking_gray(bgr)

        # Resolution changed -> clean baseline reset
        if self.prev_dims != (w, h) or self.prev_gray is None:
            self.reset()
            self.prev_dims = (w, h)
            self.prev_gray = track_gray
            self.prev_pts = self._detect_features(track_gray)
            feat_n = int(len(self.prev_pts)) if self.prev_pts is not None else 0
            return StabilizationOutput(
                stabilized_bgr=bgr,
                status="INITIALIZING" if feat_n >= 6 else "LOW_FEATURES",
                shake_level="LOW",
                shake_magnitude_px=0.0,
                ego_dx=0.0,
                ego_dy=0.0,
                ego_da_deg=0.0,
                feature_count=feat_n,
                inlier_ratio=1.0 if feat_n >= 6 else 0.0,
                smoothed_applied=False,
            )

        # Flat featureless surface -> LOW_FEATURES before blur check
        if contrast_std < 8.0:
            self.prev_gray = track_gray
            self.prev_pts = self._detect_features(track_gray)
            self.prev_corr_x *= 0.6
            self.prev_corr_y *= 0.6
            self.prev_corr_a *= 0.6
            return StabilizationOutput(
                stabilized_bgr=bgr,
                status="LOW_FEATURES",
                shake_level="LOW",
                shake_magnitude_px=0.0,
                ego_dx=0.0,
                ego_dy=0.0,
                ego_da_deg=0.0,
                feature_count=int(len(self.prev_pts)) if self.prev_pts is not None else 0,
                inlier_ratio=0.0,
                smoothed_applied=False,
            )

        # Heavy motion blur -> avoid corrupting camera trajectory
        if sharpness < 12.0:
            self.prev_gray = track_gray
            self.prev_pts = self._detect_features(track_gray)
            self.prev_corr_x *= 0.5
            self.prev_corr_y *= 0.5
            self.prev_corr_a *= 0.5
            return StabilizationOutput(
                stabilized_bgr=bgr,
                status="BLUR_SKIPPED",
                shake_level="HIGH",
                shake_magnitude_px=0.0,
                ego_dx=0.0,
                ego_dy=0.0,
                ego_da_deg=0.0,
                feature_count=int(len(self.prev_pts)) if self.prev_pts is not None else 0,
                inlier_ratio=0.0,
                smoothed_applied=False,
            )

        if self.prev_pts is None or len(self.prev_pts) < 8:
            self.prev_gray = track_gray
            self.prev_pts = self._detect_features(track_gray)
            feat_n = int(len(self.prev_pts)) if self.prev_pts is not None else 0
            self.prev_corr_x *= 0.5
            self.prev_corr_y *= 0.5
            self.prev_corr_a *= 0.5
            return StabilizationOutput(
                stabilized_bgr=bgr,
                status="INITIALIZING" if feat_n >= 8 else "LOW_FEATURES",
                shake_level="LOW",
                shake_magnitude_px=0.0,
                ego_dx=0.0,
                ego_dy=0.0,
                ego_da_deg=0.0,
                feature_count=feat_n,
                inlier_ratio=0.0,
                smoothed_applied=False,
            )

        curr_pts, status_arr, err_arr = cv2.calcOpticalFlowPyrLK(
            self.prev_gray,
            track_gray,
            self.prev_pts,
            None,
            winSize=(21, 21),
            maxLevel=3,
            criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 20, 0.03),
        )

        if curr_pts is None or status_arr is None:
            self.prev_gray = track_gray
            self.prev_pts = self._detect_features(track_gray)
            return StabilizationOutput(
                stabilized_bgr=bgr,
                status="LOW_FEATURES",
                shake_level="LOW",
                shake_magnitude_px=0.0,
                ego_dx=0.0,
                ego_dy=0.0,
                ego_da_deg=0.0,
                feature_count=0,
                inlier_ratio=0.0,
                smoothed_applied=False,
            )

        valid_mask = status_arr.ravel() == 1
        if err_arr is not None:
            valid_mask = valid_mask & (err_arr.ravel() < 22.0)

        p0 = self.prev_pts[valid_mask]
        p1 = curr_pts[valid_mask]

        if len(p0) < 6:
            self.prev_gray = track_gray
            self.prev_pts = self._detect_features(track_gray)
            return StabilizationOutput(
                stabilized_bgr=bgr,
                status="LOW_FEATURES",
                shake_level="LOW",
                shake_magnitude_px=0.0,
                ego_dx=0.0,
                ego_dy=0.0,
                ego_da_deg=0.0,
                feature_count=int(len(p0)),
                inlier_ratio=0.0,
                smoothed_applied=False,
            )

        affine, inliers = cv2.estimateAffinePartial2D(
            p0,
            p1,
            method=cv2.RANSAC,
            ransacReprojThreshold=3.0,
            maxIters=600,
            confidence=0.99,
        )

        if affine is None or inliers is None:
            self.prev_gray = track_gray
            self.prev_pts = self._detect_features(track_gray)
            return StabilizationOutput(
                stabilized_bgr=bgr,
                status="LOW_FEATURES",
                shake_level="LOW",
                shake_magnitude_px=0.0,
                ego_dx=0.0,
                ego_dy=0.0,
                ego_da_deg=0.0,
                feature_count=int(len(p0)),
                inlier_ratio=0.0,
                smoothed_applied=False,
            )

        inlier_ratio = float(np.mean(inliers))
        dx = float(affine[0, 2])
        dy = float(affine[1, 2])
        da = float(math.atan2(affine[1, 0], affine[0, 0]))

        # Guard against huge moving foreground vehicles hijacking global motion
        if inlier_ratio < 0.32 or math.hypot(dx, dy) > max(w, h) * 0.28:
            self.prev_gray = track_gray
            self.prev_pts = self._detect_features(track_gray)
            self.prev_corr_x *= 0.6
            self.prev_corr_y *= 0.6
            self.prev_corr_a *= 0.6
            return StabilizationOutput(
                stabilized_bgr=bgr,
                status="LOW_FEATURES",
                shake_level="MODERATE",
                shake_magnitude_px=round(math.hypot(dx, dy), 2),
                ego_dx=0.0,
                ego_dy=0.0,
                ego_da_deg=0.0,
                feature_count=int(len(p0)),
                inlier_ratio=inlier_ratio,
                smoothed_applied=False,
            )

        self.cum_x += dx
        self.cum_y += dy
        self.cum_a += da

        alpha = self.smoothing_alpha
        self.smooth_x = (1.0 - alpha) * self.smooth_x + alpha * self.cum_x
        self.smooth_y = (1.0 - alpha) * self.smooth_y + alpha * self.cum_y
        self.smooth_a = (1.0 - alpha) * self.smooth_a + alpha * self.cum_a

        # Clamp corrective shift & rotation to preserve FOV and avoid distortion
        max_dx = w * self.max_shift_ratio
        max_dy = h * self.max_shift_ratio
        max_da = math.radians(self.max_angle_deg)

        corr_x = max(-max_dx, min(max_dx, self.smooth_x - self.cum_x))
        corr_y = max(-max_dy, min(max_dy, self.smooth_y - self.cum_y))
        corr_a = max(-max_da, min(max_da, self.smooth_a - self.cum_a))

        # Apply affine correction around image center
        cx, cy = w / 2.0, h / 2.0
        warp_mat = cv2.getRotationMatrix2D((cx, cy), math.degrees(corr_a), 1.0)
        warp_mat[0, 2] += corr_x
        warp_mat[1, 2] += corr_y

        stabilized = cv2.warpAffine(
            bgr,
            warp_mat,
            (w, h),
            flags=cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_REPLICATE,
        )

        # Effective background pixel displacement between prev stabilized and curr stabilized frame
        net_ego_dx = dx + (corr_x - self.prev_corr_x)
        net_ego_dy = dy + (corr_y - self.prev_corr_y)

        self.prev_corr_x = corr_x
        self.prev_corr_y = corr_y
        self.prev_corr_a = corr_a

        # Refresh keypoints on every frame if count dropped, else re-seed cleanly
        self.prev_gray = track_gray
        self.prev_pts = p1.reshape(-1, 1, 2) if len(p1) >= 45 else self._detect_features(track_gray)

        shake_mag = math.hypot(dx, dy)
        if shake_mag >= 11.0:
            shake_level = "HIGH"
            status = "HIGH_SHAKE"
        elif shake_mag >= 3.5:
            shake_level = "MODERATE"
            status = "ACTIVE"
        else:
            shake_level = "LOW"
            status = "ACTIVE"

        return StabilizationOutput(
            stabilized_bgr=stabilized,
            status=status,
            shake_level=shake_level,
            shake_magnitude_px=shake_mag,
            ego_dx=net_ego_dx,
            ego_dy=net_ego_dy,
            ego_da_deg=math.degrees(da),
            feature_count=int(len(p0)),
            inlier_ratio=inlier_ratio,
            smoothed_applied=True,
        )
