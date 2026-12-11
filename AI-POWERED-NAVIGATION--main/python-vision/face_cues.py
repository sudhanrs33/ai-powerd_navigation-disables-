from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, Optional

import cv2
import numpy as np


@lru_cache(maxsize=1)
def _load_cascades() -> Dict[str, Optional[cv2.CascadeClassifier]]:
    base = Path(getattr(cv2.data, "haarcascades", ""))
    result: Dict[str, Optional[cv2.CascadeClassifier]] = {
        "face": None,
        "smile": None,
        "eye": None,
    }
    specs = {
        "face": base / "haarcascade_frontalface_default.xml",
        "smile": base / "haarcascade_smile.xml",
        "eye": base / "haarcascade_eye.xml",
    }
    for key, path in specs.items():
        if path.exists():
            clf = cv2.CascadeClassifier(str(path))
            if not clf.empty():
                result[key] = clf
    return result


DISCLAIMER_TEXT = (
    "Uncertain observable visual cue only — does not identify people or determine actual feelings, "
    "thoughts, or intentions."
)


def analyze_observable_face_cues(bgr_img: np.ndarray) -> Dict[str, Any]:
    """
    OpenCV-only observable facial-expression cue analyzer.
    Performs zero face recognition, zero identity storage, and zero psychological inference.
    """
    h, w = bgr_img.shape[:2]
    if h < 48 or w < 48:
        return {
            "faceDetected": False,
            "cue": "No clear face in frame",
            "confidence": 0.0,
            "uncertain": True,
            "disclaimer": DISCLAIMER_TEXT,
        }

    cascades = _load_cascades()
    face_clf = cascades.get("face")
    if face_clf is None:
        return {
            "faceDetected": False,
            "cue": "Expression cue detector unavailable on host",
            "confidence": 0.0,
            "uncertain": True,
            "disclaimer": DISCLAIMER_TEXT,
        }

    gray = cv2.cvtColor(bgr_img, cv2.COLOR_BGR2GRAY)
    gray_eq = cv2.equalizeHist(gray)
    faces = face_clf.detectMultiScale(gray_eq, scaleFactor=1.15, minNeighbors=4, minSize=(42, 42))
    if len(faces) == 0:
        return {
            "faceDetected": False,
            "cue": "No clear face in frame",
            "confidence": 0.0,
            "uncertain": True,
            "disclaimer": DISCLAIMER_TEXT,
        }

    # Pick largest face region cleanly without persisting image
    fx, fy, fw, fh = max(faces, key=lambda r: int(r[2]) * int(r[3]))
    face_gray = gray_eq[fy : fy + fh, fx : fx + fw]
    lower_face = face_gray[int(fh * 0.52) : int(fh * 0.96), int(fw * 0.14) : int(fw * 0.86)]
    upper_face = face_gray[int(fh * 0.16) : int(fh * 0.52), int(fw * 0.12) : int(fw * 0.88)]

    smile_detected = False
    smile_clf = cascades.get("smile")
    if smile_clf is not None and lower_face.size > 0:
        smiles = smile_clf.detectMultiScale(
            lower_face,
            scaleFactor=1.35,
            minNeighbors=14,
            minSize=(max(18, fw // 5), max(10, fh // 10)),
        )
        smile_detected = len(smiles) > 0

    eye_count = 0
    eye_clf = cascades.get("eye")
    if eye_clf is not None and upper_face.size > 0:
        eyes = eye_clf.detectMultiScale(
            upper_face,
            scaleFactor=1.12,
            minNeighbors=4,
            minSize=(max(12, fw // 8), max(10, fh // 10)),
        )
        eye_count = int(len(eyes))

    # Observable gradient/edge heuristics inside brow + mouth ROIs
    mouth_curv_score = 0.0
    if lower_face.shape[0] >= 12 and lower_face.shape[1] >= 16:
        mid_row = lower_face.shape[0] // 2
        center_band = float(np.mean(lower_face[mid_row:, lower_face.shape[1] // 3 : (2 * lower_face.shape[1]) // 3]))
        corner_band = float(np.mean(lower_face[:mid_row, : lower_face.shape[1] // 4]))
        mouth_curv_score = corner_band - center_band

    brow_energy = 0.0
    if upper_face.size > 0:
        gy_upper = np.abs(cv2.Sobel(upper_face, cv2.CV_32F, 0, 1, ksize=3))
        brow_energy = float(np.mean(gy_upper))

    if smile_detected or mouth_curv_score > 14.0:
        return {
            "faceDetected": True,
            "cue": "Possible smiling-like visual cue",
            "confidence": 0.68 if smile_detected else 0.58,
            "uncertain": True,
            "disclaimer": DISCLAIMER_TEXT,
        }

    if eye_count >= 2 and brow_energy > 28.0:
        return {
            "faceDetected": True,
            "cue": "Possible raised-brow or wide-eye surprise-like visual cue",
            "confidence": 0.56,
            "uncertain": True,
            "disclaimer": DISCLAIMER_TEXT,
        }

    if brow_energy > 24.0 and not smile_detected and mouth_curv_score < -10.0:
        return {
            "faceDetected": True,
            "cue": "Possible lowered-brow or frowning-like visual cue",
            "confidence": 0.54,
            "uncertain": True,
            "disclaimer": DISCLAIMER_TEXT,
        }

    return {
        "faceDetected": True,
        "cue": "Neutral / calm observable facial posture",
        "confidence": 0.55,
        "uncertain": True,
        "disclaimer": DISCLAIMER_TEXT,
    }
