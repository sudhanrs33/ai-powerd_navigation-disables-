from __future__ import annotations

import base64
import hashlib
import json
import os
import time
import urllib.error
import urllib.request
from typing import Any, Callable, Dict, Optional, Tuple

import cv2
import numpy as np


GEMINI_REST_BASE = "https://generativelanguage.googleapis.com/v1beta/models"
CACHE_TTL_S = 8.0
MIN_REQUEST_INTERVAL_S = 6.0


def _decode_and_prepare_gemini_jpeg(bgr: np.ndarray, max_dim: int = 640) -> Tuple[str, int, int]:
    h, w = bgr.shape[:2]
    scale = min(1.0, float(max_dim) / float(max(h, w, 1)))
    if scale < 1.0:
        resized = cv2.resize(
            bgr,
            (max(1, int(w * scale)), max(1, int(h * scale))),
            interpolation=cv2.INTER_AREA,
        )
    else:
        resized = bgr
    ok, buf = cv2.imencode(".jpg", resized, [int(cv2.IMWRITE_JPEG_QUALITY), 75])
    if not ok:
        raise ValueError("Could not JPEG-encode camera frame for scene description.")
    b64 = base64.b64encode(buf.tobytes()).decode("ascii")
    return b64, resized.shape[1], resized.shape[0]


class PythonGeminiSceneService:
    """
    Python-managed supplementary Gemini Vision scene describer:
    - Samples and downscales frames cleanly via OpenCV.
    - Rejects blurred/covered frames locally without wasting API quota.
    - Applies strict per-session rate limit & short response cache.
    - Reads GEMINI_API_KEY exclusively from backend environment variables.
    - Falls back cleanly with local obstacle summary when Gemini is unavailable.
    """

    def __init__(self, transport: Optional[Callable[[str, bytes, float], Dict[str, Any]]] = None) -> None:
        self._transport = transport
        self._cache: Dict[str, tuple[float, Dict[str, Any]]] = {}
        self._last_request_by_session: Dict[str, float] = {}

    def describe_scene(
        self,
        bgr: np.ndarray,
        local_summary: str,
        user_question: str = "What is in front of me?",
        session_id: str = "default",
        user_consent_confirmed: bool = False,
        timeout_s: float = 12.0,
    ) -> Dict[str, Any]:
        if not user_consent_confirmed:
            return {
                "available": False,
                "fallbackUsed": True,
                "description": local_summary or "Consent is required before sending a sampled frame to Gemini.",
                "observation": local_summary or "Local camera analysis only.",
                "interpretationNote": "Consent not granted; no image left local processing.",
                "safetyNotice": "Camera AI is supplementary only and never replaces a white cane or guide dog.",
                "confidenceLevel": "UNCERTAIN",
                "shouldSpeak": True,
                "model": "python-local-fallback",
                "error": "Explicit user consent is required.",
            }

        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
        sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
        brightness = float(np.mean(gray))
        if brightness < 20.0 or sharpness < 12.0:
            msg = "Camera image is too dark or blurry to describe clearly. Local obstacle alerts remain active."
            return {
                "available": True,
                "fallbackUsed": True,
                "description": msg,
                "observation": local_summary or "Low-visibility frame rejected before cloud request.",
                "interpretationNote": "Frame failed local sharpness/brightness gate.",
                "safetyNotice": "Please slow down and check your surroundings with your cane or guide aid.",
                "confidenceLevel": "UNCERTAIN",
                "shouldSpeak": True,
                "model": "python-local-gate",
            }

        jpeg_b64, _pw, _ph = _decode_and_prepare_gemini_jpeg(bgr)
        frame_sig = hashlib.sha256(f"{session_id}:{user_question}:{jpeg_b64[:512]}".encode("ascii")).hexdigest()
        now = time.monotonic()

        cached = self._cache.get(frame_sig)
        if cached and (now - cached[0]) < CACHE_TTL_S:
            return {**cached[1], "cached": True}

        last_req = self._last_request_by_session.get(session_id, 0.0)
        if (now - last_req) < MIN_REQUEST_INTERVAL_S:
            return {
                "available": False,
                "fallbackUsed": True,
                "description": local_summary or "Rate limit cooldown active; continuing with local Python obstacle alerts.",
                "observation": local_summary,
                "interpretationNote": "Local cooldown active to prevent continuous cloud frame uploads.",
                "safetyNotice": "Camera AI is supplementary only; never rely on it to cross roads.",
                "confidenceLevel": "MEDIUM" if local_summary else "UNCERTAIN",
                "shouldSpeak": False,
                "model": "python-local-fallback",
                "error": "Please wait a few seconds between Gemini scene descriptions.",
            }

        api_key = os.environ.get("GEMINI_API_KEY", "").strip()
        model_id = os.environ.get("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"

        if not api_key:
            return {
                "available": False,
                "fallbackUsed": True,
                "description": (
                    f"Cloud Gemini description is unavailable right now. Local scan: {local_summary}"
                    if local_summary
                    else "Cloud Gemini description is unavailable right now. Local obstacle detection continues active."
                ),
                "observation": local_summary or "No cloud API key configured.",
                "interpretationNote": "Using local Python OpenCV/YOLOX detection fallback.",
                "safetyNotice": "Camera AI is supplementary only and never replaces a white cane or guide dog.",
                "confidenceLevel": "MEDIUM" if local_summary else "UNCERTAIN",
                "shouldSpeak": True,
                "model": "python-local-fallback",
                "error": "GEMINI_API_KEY is not configured.",
            }

        self._last_request_by_session[session_id] = now

        system_prompt = (
            "You describe a single pedestrian camera frame concisely for a blind traveler. "
            "Focus on doorways, stairs, obstacles, vehicles, and people (left, ahead, right). "
            "NEVER invent exact metric distances in meters and NEVER say it is safe to cross a road. "
            f"Question: {user_question}. Local CV summary: {local_summary or 'None'}. "
            'Return strict JSON: {"description": "...", "observation": "...", "interpretationNote": "...", "safetyNotice": "...", "confidenceLevel": "HIGH"|"MEDIUM"|"UNCERTAIN"}.'
        )
        body = {
            "contents": [
                {
                    "role": "user",
                    "parts": [
                        {"text": system_prompt},
                        {"inlineData": {"mimeType": "image/jpeg", "data": jpeg_b64}},
                    ],
                }
            ],
            "generationConfig": {
                "temperature": 0.2,
                "maxOutputTokens": 260,
                "responseMimeType": "application/json",
            },
        }
        payload_bytes = json.dumps(body).encode("utf-8")

        candidates = list(dict.fromkeys([model_id, "gemini-3.5-flash-lite", "gemini-3.5-flash"]))
        last_err_msg = "Gemini service temporarily unavailable."
        for cand_model in candidates:
            url = f"{GEMINI_REST_BASE}/{cand_model}:generateContent?key={api_key}"
            try:
                if self._transport is not None:
                    raw_resp = self._transport(url, payload_bytes, timeout_s)
                else:
                    req = urllib.request.Request(
                        url,
                        data=payload_bytes,
                        headers={"Content-Type": "application/json"},
                        method="POST",
                    )
                    with urllib.request.urlopen(req, timeout=timeout_s) as resp:
                        raw_resp = json.loads(resp.read().decode("utf-8"))

                text = (
                    raw_resp.get("candidates", [{}])[0]
                    .get("content", {})
                    .get("parts", [{}])[0]
                    .get("text", "")
                ).strip()
                if not text:
                    last_err_msg = "Empty Gemini response."
                    continue

                clean_json = (
                    text.removeprefix("```json")
                    .removeprefix("```")
                    .removesuffix("```")
                    .strip()
                )
                parsed = json.loads(clean_json)
                desc = str(parsed.get("description", "")).strip()
                if not desc:
                    last_err_msg = "Invalid Gemini scene payload."
                    continue

                result = {
                    "available": True,
                    "fallbackUsed": False,
                    "description": desc,
                    "observation": str(parsed.get("observation", local_summary or desc)).strip(),
                    "interpretationNote": str(
                        parsed.get("interpretationNote", "AI scene interpretation is approximate.")
                    ).strip(),
                    "safetyNotice": str(
                        parsed.get(
                            "safetyNotice",
                            "Camera AI is supplementary only and never replaces a white cane or guide dog.",
                        )
                    ).strip(),
                    "confidenceLevel": (
                        parsed.get("confidenceLevel")
                        if parsed.get("confidenceLevel") in {"HIGH", "MEDIUM", "UNCERTAIN"}
                        else "MEDIUM"
                    ),
                    "shouldSpeak": True,
                    "model": cand_model,
                }
                if len(self._cache) > 24:
                    self._cache.clear()
                self._cache[frame_sig] = (now, result)
                return result
            except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError, KeyError) as exc:
                last_err_msg = f"Gemini request failed cleanly ({type(exc).__name__})."
                continue

        return {
            "available": False,
            "fallbackUsed": True,
            "description": (
                f"Gemini scene AI is temporarily unreachable. Local obstacle scan: {local_summary}"
                if local_summary
                else "Gemini scene AI is temporarily unreachable. Local obstacle scanning continues active."
            ),
            "observation": local_summary or "No cloud response.",
            "interpretationNote": "Fell back to local Python CV detector.",
            "safetyNotice": "Camera AI is supplementary only and never replaces a white cane or guide dog.",
            "confidenceLevel": "MEDIUM" if local_summary else "UNCERTAIN",
            "shouldSpeak": True,
            "model": "python-local-fallback",
            "error": last_err_msg,
        }
