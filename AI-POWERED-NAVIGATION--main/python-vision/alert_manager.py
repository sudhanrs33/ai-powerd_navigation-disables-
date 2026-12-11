from __future__ import annotations

import time
from typing import Any, Dict, List, Optional


RISK_WEIGHT = {
    "CRITICAL": 4,
    "WARNING": 3,
    "CAUTION": 2,
    "INFORMATIONAL": 1,
}

COOLDOWNS_BY_RISK = {
    "CRITICAL": 2.5,
    "WARNING": 4.2,
    "CAUTION": 6.5,
    "INFORMATIONAL": 10.0,
}


class VoiceAlertManager:
    """
    Event-driven, cooldown-guarded Python voice alert planner:
    - Prioritizes CRITICAL/WARNING alerts and allows urgent threats to interrupt.
    - Suppresses duplicate warnings within risk-scaled cooldown windows.
    - Stops escalation if tracked object is MOVING_AWAY or LEAVING_PATH.
    - Never announces path clear when visibility or tracking confidence is uncertain.
    """

    def __init__(self) -> None:
        self._last_spoken_by_key: Dict[str, float] = {}
        self._last_global_spoken_at: float = 0.0
        self._last_global_priority: int = 0
        self._was_corridor_blocked: bool = False
        self._last_clear_announced_at: float = 0.0

    def reset(self) -> None:
        self._last_spoken_by_key.clear()
        self._last_global_spoken_at = 0.0
        self._last_global_priority = 0
        self._was_corridor_blocked = False
        self._last_clear_announced_at = 0.0

    def _build_spoken_message(
        self,
        det: Dict[str, Any],
        corridor_analysis: Dict[str, Any],
    ) -> str:
        label = str(det.get("label", "obstacle")).lower()
        pos = str(det.get("position", "CENTER"))
        move = str(det.get("movementState", "STATIONARY"))
        risk = str(det.get("riskLevel", "CAUTION"))
        in_corridor = bool(det.get("inCorridor", False))

        pos_phrase = (
            "ahead"
            if pos == "CENTER"
            else ("from your left" if pos == "LEFT" else "from your right")
        )
        side_phrase = (
            "ahead"
            if pos == "CENTER"
            else ("on your left" if pos == "LEFT" else "on your right")
        )

        is_vehicle = label in {"car", "bus", "truck", "motorcycle", "bicycle"}

        if move == "APPROACHING":
            if is_vehicle:
                return f"Warning. A moving vehicle is approaching {pos_phrase}."
            if label == "person":
                return (
                    "Person approaching ahead. Please slow down."
                    if pos == "CENTER"
                    else f"Person approaching {pos_phrase}."
                )
            return f"Moving {label} approaching {pos_phrase}. Please slow down."

        if move in {"CROSSING_LEFT_TO_RIGHT", "CROSSING_RIGHT_TO_LEFT", "ENTERING_PATH"}:
            if label == "person":
                return "Person crossing ahead. Please wait."
            if is_vehicle:
                return f"Warning. Vehicle crossing {side_phrase}. Please stop and check."
            return f"{label.capitalize()} moving into your path. Please pause."

        if label in {"stairs", "steps"}:
            return "Stairs detected ahead. Please stop and check."
        if label == "ground depression":
            return "Possible step or uneven ground ahead. Please slow down."

        shift = corridor_analysis.get("suggestedShift")
        if in_corridor or pos == "CENTER":
            if shift == "SLIGHTLY_LEFT":
                return "Obstacle ahead. Please move slightly left, if safe."
            if shift == "SLIGHTLY_RIGHT":
                return "Obstacle ahead. Please move slightly right, if safe."
            if risk == "CRITICAL":
                return f"Warning. {label.capitalize()} directly ahead. Please stop."
            return "Obstacle ahead. Please slow down."

        if is_vehicle:
            return f"Vehicle detected {side_phrase}. Please be cautious."
        return f"{label.capitalize()} {side_phrase}."

    def evaluate(
        self,
        detections: List[Dict[str, Any]],
        corridor_analysis: Dict[str, Any],
        camera_guidance: Dict[str, Any],
        now_s: Optional[float] = None,
    ) -> Dict[str, Any]:
        now = now_s if now_s is not None else time.monotonic()

        # 1. Visibility / phone-angle safety check takes top priority when view is unusable
        if not camera_guidance.get("isUsable", True):
            status = str(camera_guidance.get("status", "LOW_VISIBILITY"))
            msg = str(
                camera_guidance.get("message")
                or "Unable to determine the path. Please stop and check."
            )
            key = f"cam-{status}"
            last_t = self._last_spoken_by_key.get(key, 0.0)
            should_speak = (now - last_t) >= 4.5
            if should_speak:
                self._last_spoken_by_key[key] = now
                self._last_global_spoken_at = now
                self._last_global_priority = 4
            return {
                "shouldSpeak": should_speak,
                "interrupt": True,
                "priority": "WARNING",
                "message": msg,
                "hapticPattern": [120, 60, 120],
                "reason": "CAMERA_VISIBILITY",
            }

        # 2. Uncertain walking path cannot claim safety
        if corridor_analysis.get("pathStatus") == "UNCERTAIN":
            msg = "Unable to determine the path. Please stop and check."
            last_t = self._last_spoken_by_key.get("path-uncertain", 0.0)
            should_speak = (now - last_t) >= 5.0
            if should_speak:
                self._last_spoken_by_key["path-uncertain"] = now
                self._last_global_spoken_at = now
                self._last_global_priority = 3
            return {
                "shouldSpeak": should_speak,
                "interrupt": True,
                "priority": "WARNING",
                "message": msg,
                "hapticPattern": [100, 60, 100],
                "reason": "PATH_UNCERTAIN",
            }

        # 3. Filter active threats (suppress receding objects moving away unless critical inside corridor)
        actionable = [
            d
            for d in detections
            if d.get("movementState") not in {"MOVING_AWAY", "LEAVING_PATH"}
            or (d.get("riskLevel") == "CRITICAL" and d.get("inCorridor"))
        ]

        if not actionable:
            # Announce "Path appears clear ahead" ONLY when previously blocked or after calm 12s check
            should_speak_clear = (
                corridor_analysis.get("corridorClear", False)
                and self._was_corridor_blocked
                and (now - self._last_clear_announced_at) >= 6.0
            )
            self._was_corridor_blocked = False
            if should_speak_clear:
                self._last_clear_announced_at = now
                self._last_global_spoken_at = now
                self._last_global_priority = 1
            return {
                "shouldSpeak": should_speak_clear,
                "interrupt": False,
                "priority": "INFORMATIONAL",
                "message": "Path appears clear ahead." if should_speak_clear else "",
                "hapticPattern": None,
                "reason": "CORRIDOR_CLEAR" if should_speak_clear else "NONE",
            }

        primary = actionable[0]
        risk = str(primary.get("riskLevel", "CAUTION"))
        priority_num = RISK_WEIGHT.get(risk, 2)
        message = self._build_spoken_message(primary, corridor_analysis)
        track_key = str(primary.get("trackId") or primary.get("label"))
        event_key = f"{track_key}:{primary.get('movementState')}:{primary.get('position')}:{risk}"

        if primary.get("inCorridor") or priority_num >= 3:
            self._was_corridor_blocked = True

        cooldown = COOLDOWNS_BY_RISK.get(risk, 6.0)
        last_key_ts = self._last_spoken_by_key.get(event_key, 0.0)
        # Also prevent spamming identical phrase for another track ID within short span
        phrase_key = f"phrase:{message}"
        last_phrase_ts = self._last_spoken_by_key.get(phrase_key, 0.0)

        urgent_interrupt = priority_num >= 3 and priority_num > self._last_global_priority
        min_global_gap = 1.1 if urgent_interrupt else 2.2

        can_speak = (
            (now - last_key_ts) >= cooldown
            and (now - last_phrase_ts) >= cooldown
            and (now - self._last_global_spoken_at) >= min_global_gap
        )

        # Prune old cooldown keys cleanly
        if len(self._last_spoken_by_key) > 96:
            cutoff = now - 30.0
            self._last_spoken_by_key = {
                k: v for k, v in self._last_spoken_by_key.items() if v >= cutoff
            }

        if can_speak:
            self._last_spoken_by_key[event_key] = now
            self._last_spoken_by_key[phrase_key] = now
            self._last_global_spoken_at = now
            self._last_global_priority = priority_num

        haptic = (
            [180, 70, 180]
            if risk == "CRITICAL"
            else ([110, 50, 110] if risk == "WARNING" else [70])
        )
        return {
            "shouldSpeak": can_speak,
            "interrupt": risk in {"CRITICAL", "WARNING"},
            "priority": risk,
            "message": message,
            "hapticPattern": haptic,
            "reason": f"{primary.get('movementState')}_{risk}",
        }
