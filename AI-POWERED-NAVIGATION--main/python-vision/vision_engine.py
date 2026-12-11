from __future__ import annotations

import base64
from collections import deque
from dataclasses import dataclass, field
import math
import os
from pathlib import Path
import queue
import threading
import time
from typing import Any, Callable, Deque, Dict, Iterator, List, Optional, Tuple
import urllib.request

import cv2
import numpy as np

from alert_manager import VoiceAlertManager
from face_cues import analyze_observable_face_cues
from gemini_scene import PythonGeminiSceneService
from path_analyzer import (
    analyze_walking_corridor,
    compute_corridor_intersection,
    detect_structural_and_ground_hazards,
)
from stabilizer import VideoStabilizer
from tracker import ObstacleTracker

MODELS_DIR = Path(__file__).resolve().parent / "models"
YOLOX_MODEL_PATH = MODELS_DIR / "yolox_s.onnx"
PALM_MODEL_PATH = MODELS_DIR / "palm_det.onnx"
HANDPOSE_MODEL_PATH = MODELS_DIR / "handpose.onnx"

YOLOX_MODEL_URL = (
    "https://github.com/opencv/opencv_zoo/raw/main/models/"
    "object_detection_yolox/object_detection_yolox_2022nov.onnx"
)
PALM_MODEL_URL = (
    "https://github.com/opencv/opencv_zoo/raw/main/models/"
    "palm_detection_mediapipe/palm_detection_mediapipe_2023feb.onnx"
)
HANDPOSE_MODEL_URL = (
    "https://github.com/opencv/opencv_zoo/raw/main/models/"
    "handpose_estimation_mediapipe/handpose_estimation_mediapipe_2023feb.onnx"
)

COCO_CLASSES = (
    "person", "bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck",
    "boat", "traffic light", "fire hydrant", "stop sign", "parking meter", "bench",
    "bird", "cat", "dog", "horse", "sheep", "cow", "elephant", "bear", "zebra",
    "giraffe", "backpack", "umbrella", "handbag", "tie", "suitcase", "frisbee",
    "skis", "snowboard", "sports ball", "kite", "baseball bat", "baseball glove",
    "skateboard", "surfboard", "tennis racket", "bottle", "wine glass", "cup",
    "fork", "knife", "spoon", "bowl", "banana", "apple", "sandwich", "orange",
    "broccoli", "carrot", "hot dog", "pizza", "donut", "cake", "chair", "couch",
    "potted plant", "bed", "dining table", "toilet", "tv", "laptop", "mouse",
    "remote", "keyboard", "cell phone", "microwave", "oven", "toaster", "sink",
    "refrigerator", "book", "clock", "vase", "scissors", "teddy bear",
    "hair drier", "toothbrush",
)

ACCESSIBILITY_RELEVANT_LABELS = {
    "person", "bicycle", "car", "motorcycle", "bus", "truck", "traffic light",
    "stop sign", "bench", "chair", "couch", "dining table", "potted plant",
    "fire hydrant", "backpack", "suitcase", "handbag", "dog", "toilet",
}

HIGH_PRIORITY_CLASSES = {"car", "bus", "truck", "motorcycle", "bicycle"}


def ensure_model_file(path: Path, url: str) -> bool:
    if path.exists() and path.stat().st_size > 10_000:
        return True
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(".tmp")
    try:
        urllib.request.urlretrieve(url, tmp_path)
        os.replace(tmp_path, path)
        return path.exists() and path.stat().st_size > 10_000
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        return False


def decode_base64_bgr(image_b64: str) -> np.ndarray:
    clean = image_b64.split(",", 1)[-1].strip()
    if not clean:
        raise ValueError("Empty base64 image payload.")
    raw = base64.b64decode(clean)
    arr = np.frombuffer(raw, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None or img.size == 0:
        raise ValueError("Could not decode image bytes via OpenCV.")
    return img


def compute_relative_position(bbox: List[int], frame_width: int) -> str:
    if frame_width <= 0:
        return "CENTER"
    cx = bbox[0] + (bbox[2] / 2.0)
    ratio = cx / float(frame_width)
    if ratio < 0.35:
        return "LEFT"
    if ratio > 0.65:
        return "RIGHT"
    return "CENTER"


def build_obstacle_message(
    label: str,
    position: str,
    is_hazard: bool = False,
    close_in_frame: bool = False,
) -> str:
    pos_phrase = (
        "ahead"
        if position == "CENTER"
        else ("on your left" if position == "LEFT" else "on your right")
    )
    norm = label.lower()
    if is_hazard:
        msg = f"Possible surface hazard ({norm}) detected {pos_phrase}."
    elif norm == "person":
        msg = f"Person detected {pos_phrase}."
    elif norm in {"car", "bus", "truck", "motorcycle"}:
        msg = f"A vehicle ({norm}) is detected {pos_phrase}. Please be cautious."
    elif norm == "bicycle":
        msg = f"Bicycle detected {pos_phrase}."
    else:
        msg = f"There is a {norm} {pos_phrase}."

    if close_in_frame:
        msg = f"{msg} (close in frame)"
    return msg


def analyze_camera_visibility(
    bgr_img: np.ndarray,
    has_object_detections: bool = False,
) -> Dict[str, Any]:
    gray = cv2.cvtColor(bgr_img, cv2.COLOR_BGR2GRAY)
    brightness = float(np.mean(gray))
    full_sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())

    # Normalized resolution thumbnail makes spatial edge/contrast checks invariant to camera MP
    small = cv2.resize(gray, (160, 90), interpolation=cv2.INTER_AREA)
    contrast_std = float(np.std(small))
    small_sharpness = float(cv2.Laplacian(small, cv2.CV_64F).var())
    edges = cv2.Canny(small, 45, 130)
    edge_density = float(np.mean(edges > 0))

    upper = small[:36, :]
    lower = small[54:, :]
    upper_mean = float(np.mean(upper))
    upper_std = float(np.std(upper))
    upper_edge = float(np.mean(edges[:36, :] > 0))
    lower_edge = float(np.mean(edges[54:, :] > 0))

    status = "OK"
    message: Optional[str] = None

    if brightness < 20.0 or (contrast_std < 12.0 and edge_density < 0.015):
        status = "BLOCKED"
        message = (
            "Camera view is obstructed. Please adjust your phone. Lens appears covered or blocked."
        )
    elif brightness < 30.0:
        status = "TOO_DARK"
        message = (
            "Camera view is obstructed. Please adjust your phone. Surroundings are too dark to see clearly."
        )
    elif not has_object_detections and contrast_std < 16.0 and edge_density < 0.022:
        status = "TOO_CLOSE"
        message = (
            "Camera view is obstructed. Please adjust your phone. Step back from any close surface and point straight ahead."
        )
    elif (
        not has_object_detections
        and upper_mean > 175.0
        and upper_std < 18.0
        and upper_edge < 0.015
        and lower_edge < 0.03
    ):
        status = "POINTING_UP"
        message = (
            "Camera view is obstructed. Please adjust your phone. Tilt the phone slightly down toward the path ahead."
        )
    elif (
        not has_object_detections
        and upper_edge < 0.015
        and upper_std < 16.0
        and edge_density < 0.032
        and upper_mean <= 175.0
    ):
        status = "POINTING_DOWN"
        message = (
            "Camera view is obstructed. Please adjust your phone. Lift the phone upright so it faces forward."
        )
    elif small_sharpness < 18.0 and edge_density < 0.025:
        status = "BLURRY"
        message = (
            "Camera view is obstructed. Please adjust your phone. Hold the phone steady at chest height."
        )

    return {
        "status": status,
        "isUsable": status == "OK",
        "message": message,
        "brightness": round(brightness, 1),
        "sharpness": round(full_sharpness, 1),
        "contrastStd": round(contrast_std, 1),
        "edgeDensity": round(edge_density, 4),
    }


def analyze_frame_quality(bgr_img: np.ndarray) -> Tuple[float, float, Optional[str]]:
    vis = analyze_camera_visibility(bgr_img, has_object_detections=False)
    return float(vis["brightness"]), float(vis["sharpness"]), vis["message"]


def detect_opencv_ground_hazards(bgr_img: np.ndarray) -> List[Dict[str, Any]]:
    h, w = bgr_img.shape[:2]
    if h < 40 or w < 40:
        return []
    gray = cv2.cvtColor(bgr_img, cv2.COLOR_BGR2GRAY)
    lower_roi = gray[int(h * 0.55) :, :]
    row_means = np.mean(lower_roi, axis=1)
    diffs = np.abs(np.diff(row_means))
    strong_edges = int(np.sum(diffs > 20.0))
    dark_ratio = float(np.mean(lower_roi < 26))

    hazards: List[Dict[str, Any]] = []
    if strong_edges >= max(10, int(lower_roi.shape[0] * 0.09)):
        bbox = [int(w * 0.2), int(h * 0.6), int(w * 0.6), int(h * 0.35)]
        hazards.append(
            {
                "id": f"py-hazard-stair-{int(time.time() * 1000)}",
                "label": "possible stairs / step edges",
                "confidence": 0.64,
                "bbox": bbox,
                "position": "CENTER",
                "severity": "HIGH",
                "alertMessage": build_obstacle_message("stairs / steps", "CENTER", is_hazard=True),
                "source": "PYTHON_OPENCV_HAZARD",
            }
        )
    elif dark_ratio > 0.35:
        bbox = [int(w * 0.25), int(h * 0.65), int(w * 0.5), int(h * 0.28)]
        hazards.append(
            {
                "id": f"py-hazard-drain-{int(time.time() * 1000)}",
                "label": "possible ground depression / drain",
                "confidence": 0.58,
                "bbox": bbox,
                "position": "CENTER",
                "severity": "MEDIUM",
                "alertMessage": build_obstacle_message("pothole or open drain", "CENTER", is_hazard=True),
                "source": "PYTHON_OPENCV_HAZARD",
            }
        )
    return hazards


def _dist2d(a: Dict[str, float], b: Dict[str, float]) -> float:
    return math.hypot(a["x"] - b["x"], a["y"] - b["y"])


def _joint_alignment(a: Dict[str, float], b: Dict[str, float], c: Dict[str, float]) -> float:
    v1x, v1y = b["x"] - a["x"], b["y"] - a["y"]
    v2x, v2y = c["x"] - b["x"], c["y"] - b["y"]
    mag1 = math.hypot(v1x, v1y)
    mag2 = math.hypot(v2x, v2y)
    if mag1 < 1e-4 or mag2 < 1e-4:
        return 0.0
    return (v1x * v2x + v1y * v2y) / (mag1 * mag2)


def _is_finger_extended(lm: List[Dict[str, float]], mcp: int, pip: int, dip: int, tip: int) -> bool:
    wrist = lm[0]
    tip_to_wrist = _dist2d(lm[tip], wrist)
    pip_to_wrist = _dist2d(lm[pip], wrist)
    mcp_to_wrist = _dist2d(lm[mcp], wrist)
    cos_pip = _joint_alignment(lm[mcp], lm[pip], lm[dip])
    cos_dip = _joint_alignment(lm[pip], lm[dip], lm[tip])
    straight = cos_pip > 0.45 and cos_dip > 0.35
    return (tip_to_wrist > pip_to_wrist * 1.12 and pip_to_wrist >= mcp_to_wrist * 0.9) or (
        straight and tip_to_wrist > pip_to_wrist * 1.04
    )


def classify_hand_landmarks_py(
    landmarks: Optional[List[Dict[str, float]]],
    motion_span_x: float = 0.0,
) -> Dict[str, Any]:
    if not landmarks or len(landmarks) < 21:
        return {
            "handDetected": False,
            "gesture": "None",
            "phrase": "",
            "confidence": 0.0,
            "uncertain": False,
            "details": "No hand detected in frame.",
        }

    wrist = landmarks[0]
    index_mcp = landmarks[5]
    pinky_mcp = landmarks[17]
    thumb_mcp = landmarks[2]
    thumb_ip = landmarks[3]
    thumb_tip = landmarks[4]

    palm_scale = max(0.04, _dist2d(wrist, landmarks[9]))

    index_open = _is_finger_extended(landmarks, 5, 6, 7, 8)
    middle_open = _is_finger_extended(landmarks, 9, 10, 11, 12)
    ring_open = _is_finger_extended(landmarks, 13, 14, 15, 16)
    pinky_open = _is_finger_extended(landmarks, 17, 18, 19, 20)

    thumb_span_ratio = _dist2d(thumb_tip, pinky_mcp) / palm_scale
    thumb_tip_ratio = _dist2d(thumb_tip, index_mcp) / palm_scale
    thumb_out = _dist2d(thumb_tip, wrist) > _dist2d(thumb_ip, wrist) * 1.07 and (
        thumb_span_ratio > 0.92 or thumb_tip_ratio > 0.68
    )

    dy_thumb = thumb_tip["y"] - thumb_mcp["y"]
    dx_thumb = abs(thumb_tip["x"] - thumb_mcp["x"])
    thumb_up = thumb_out and dy_thumb < -palm_scale * 0.34 and dx_thumb < palm_scale * 0.78
    thumb_down = thumb_out and dy_thumb > palm_scale * 0.34 and dx_thumb < palm_scale * 0.78

    if index_open and middle_open and ring_open and pinky_open and thumb_out:
        if abs(motion_span_x) >= 0.045:
            return {
                "handDetected": True,
                "gesture": "Hello",
                "phrase": "Hello",
                "confidence": 0.88,
                "uncertain": False,
                "details": "Python CV: Open palm with horizontal wave motion detected.",
            }
        return {
            "handDetected": True,
            "gesture": "Stop",
            "phrase": "Stop",
            "confidence": 0.90,
            "uncertain": False,
            "details": "Python CV: Steady open palm detected.",
        }

    if thumb_up and not (index_open or middle_open or ring_open or pinky_open):
        return {
            "handDetected": True,
            "gesture": "Yes",
            "phrase": "Yes",
            "confidence": 0.89,
            "uncertain": False,
            "details": "Python CV: Thumbs-up orientation detected.",
        }

    if thumb_down and not (index_open or middle_open or ring_open or pinky_open):
        return {
            "handDetected": True,
            "gesture": "No",
            "phrase": "No",
            "confidence": 0.87,
            "uncertain": False,
            "details": "Python CV: Thumbs-down orientation detected.",
        }

    if thumb_out and index_open and pinky_open and not middle_open and not ring_open:
        return {
            "handDetected": True,
            "gesture": "I need assistance",
            "phrase": "I need assistance.",
            "confidence": 0.86,
            "uncertain": False,
            "details": "Python CV: Three-finger assistance sign detected.",
        }

    if index_open and middle_open and not ring_open and not pinky_open:
        return {
            "handDetected": True,
            "gesture": "Thank you",
            "phrase": "Thank you.",
            "confidence": 0.83,
            "uncertain": False,
            "details": "Python CV: Two-finger V sign detected.",
        }

    if index_open and not middle_open and not ring_open and not pinky_open and not thumb_out:
        idx_tip = landmarks[8]
        dx_idx = idx_tip["x"] - index_mcp["x"]
        dy_idx = idx_tip["y"] - index_mcp["y"]
        if abs(dx_idx) > palm_scale * 0.52 and abs(dx_idx) > abs(dy_idx) * 1.15:
            if dx_idx < 0:
                return {
                    "handDetected": True,
                    "gesture": "Pointing Left",
                    "phrase": "Look or go left.",
                    "confidence": 0.84,
                    "uncertain": False,
                    "details": "Python CV: Index finger pointing left detected.",
                }
            return {
                "handDetected": True,
                "gesture": "Pointing Right",
                "phrase": "Look or go right.",
                "confidence": 0.84,
                "uncertain": False,
                "details": "Python CV: Index finger pointing right detected.",
            }
        return {
            "handDetected": True,
            "gesture": "Help",
            "phrase": "I need help.",
            "confidence": 0.82,
            "uncertain": False,
            "details": "Python CV: Raised index finger detected.",
        }

    return {
        "handDetected": True,
        "gesture": "Unclear Gesture",
        "phrase": "",
        "confidence": 0.44,
        "uncertain": True,
        "details": "Gesture not recognized clearly. Please try again or type your message.",
    }


def _generate_yolox_grids() -> Tuple[np.ndarray, np.ndarray]:
    grids = []
    expanded_strides = []
    for stride in (8, 16, 32):
        size = 640 // stride
        xv, yv = np.meshgrid(np.arange(size), np.arange(size))
        grid = np.stack((xv, yv), 2).reshape(1, -1, 2)
        grids.append(grid)
        expanded_strides.append(np.full((*grid.shape[:2], 1), stride))
    return np.concatenate(grids, 1), np.concatenate(expanded_strides, 1)


def _generate_palm_anchors() -> np.ndarray:
    anchors: List[List[float]] = []
    for y in range(24):
        for x in range(24):
            cx, cy = (x + 0.5) / 24.0, (y + 0.5) / 24.0
            anchors.extend([[cx, cy], [cx, cy]])
    for y in range(12):
        for x in range(12):
            cx, cy = (x + 0.5) / 12.0, (y + 0.5) / 12.0
            for _ in range(6):
                anchors.append([cx, cy])
    return np.array(anchors, dtype=np.float32)


MAX_VISION_SESSIONS = 32


@dataclass
class SessionPerceptionPipeline:
    stabilizer: VideoStabilizer = field(default_factory=VideoStabilizer)
    tracker: ObstacleTracker = field(default_factory=ObstacleTracker)
    alert_manager: VoiceAlertManager = field(default_factory=VoiceAlertManager)
    latency_window_ms: Deque[float] = field(default_factory=lambda: deque(maxlen=12))
    frame_count: int = 0
    dropped_frames: int = 0
    last_used_ts: float = field(default_factory=time.monotonic)


class CameraStreamWorker:
    """
    Bounded dual-stage Python camera capture & perception worker:
    - Producer thread pulls frames from OpenCV VideoCapture (or a synthetic/video iterator)
      and places them into a size-2 queue, dropping the stale buffered frame when saturated.
    - Consumer thread runs PythonVisionEngine.detect_obstacles_from_bgr asynchronously
      so slow inference never blocks capture and memory remains strictly bounded.
    - Cleanly handles camera disconnection & stop signals without leaking threads.
    """

    def __init__(
        self,
        engine: "PythonVisionEngine",
        source: Any = 0,
        session_id: str = "stream-default",
        max_queue_size: int = 2,
        frame_generator: Optional[Callable[[], Iterator[Optional[np.ndarray]]]] = None,
    ) -> None:
        self.engine = engine
        self.source = source
        self.session_id = session_id
        self.frame_generator = frame_generator
        self._queue: queue.Queue[Optional[np.ndarray]] = queue.Queue(maxsize=max(1, max_queue_size))
        self._stop_event = threading.Event()
        self._producer_thread: Optional[threading.Thread] = None
        self._consumer_thread: Optional[threading.Thread] = None
        self._lock = threading.Lock()
        self.status: str = "IDLE"  # IDLE | READY | RUNNING | DISCONNECTED | STOPPED
        self.dropped_frames: int = 0
        self.processed_frames: int = 0
        self.latest_result: Optional[Dict[str, Any]] = None
        self.last_error: Optional[str] = None

    def _enqueue_latest(self, frame: np.ndarray) -> None:
        if self._queue.full():
            try:
                _ = self._queue.get_nowait()
                self.dropped_frames += 1
            except queue.Empty:
                pass
        try:
            self._queue.put_nowait(frame)
        except queue.Full:
            self.dropped_frames += 1

    def start(self) -> bool:
        if self._stop_event.is_set():
            self._stop_event.clear()
        cap: Optional[cv2.VideoCapture] = None
        if self.frame_generator is None:
            cap = cv2.VideoCapture(self.source)
            if not cap.isOpened():
                cap.release()
                self.status = "DISCONNECTED"
                self.last_error = "Camera device unavailable or permission denied."
                return False

        self.status = "RUNNING"
        self.last_error = None

        def _produce() -> None:
            try:
                if self.frame_generator is not None:
                    for frame in self.frame_generator():
                        if self._stop_event.is_set():
                            break
                        if frame is None:
                            self.status = "DISCONNECTED"
                            self.last_error = "Camera stream disconnected."
                            break
                        self._enqueue_latest(frame)
                elif cap is not None:
                    while not self._stop_event.is_set():
                        ok, frame = cap.read()
                        if not ok or frame is None:
                            self.status = "DISCONNECTED"
                            self.last_error = "Camera stream ended or disconnected."
                            break
                        self._enqueue_latest(frame)
            finally:
                if cap is not None:
                    cap.release()
                try:
                    self._queue.put_nowait(None)
                except queue.Full:
                    pass

        def _consume() -> None:
            while not self._stop_event.is_set():
                try:
                    item = self._queue.get(timeout=0.2)
                except queue.Empty:
                    continue
                if item is None:
                    break
                res = self.engine.detect_obstacles_from_bgr(
                    item,
                    specialized_scan=True,
                    session_id=self.session_id,
                )
                with self._lock:
                    self.processed_frames += 1
                    res["metrics"]["droppedFrames"] = self.dropped_frames
                    self.latest_result = res

        self._producer_thread = threading.Thread(target=_produce, daemon=True)
        self._consumer_thread = threading.Thread(target=_consume, daemon=True)
        self._producer_thread.start()
        self._consumer_thread.start()
        return True

    def stop(self) -> None:
        self._stop_event.set()
        while not self._queue.empty():
            try:
                _ = self._queue.get_nowait()
            except queue.Empty:
                break
        if self._producer_thread is not None:
            self._producer_thread.join(timeout=1.5)
        if self._consumer_thread is not None:
            self._consumer_thread.join(timeout=1.5)
        self.engine.reset_session(self.session_id)
        if self.status != "DISCONNECTED":
            self.status = "STOPPED"


class PythonVisionEngine:
    def __init__(self, lazy_download: bool = True) -> None:
        self.yolox_net: Optional[cv2.dnn.Net] = None
        self.palm_net: Optional[cv2.dnn.Net] = None
        self.handpose_net: Optional[cv2.dnn.Net] = None
        self._yolox_grids, self._yolox_strides = _generate_yolox_grids()
        self._palm_anchors = _generate_palm_anchors()
        self._sessions: Dict[str, SessionPerceptionPipeline] = {}
        self._sessions_lock = threading.Lock()
        self.gemini_scene = PythonGeminiSceneService()
        if lazy_download:
            self.initialize_models()

    def _get_session(self, session_id: str) -> SessionPerceptionPipeline:
        clean_id = (session_id or "default").strip()[:64] or "default"
        now = time.monotonic()
        with self._sessions_lock:
            if clean_id not in self._sessions:
                if len(self._sessions) >= MAX_VISION_SESSIONS:
                    oldest_key = min(
                        self._sessions.keys(),
                        key=lambda k: self._sessions[k].last_used_ts,
                    )
                    del self._sessions[oldest_key]
                self._sessions[clean_id] = SessionPerceptionPipeline()
            sess = self._sessions[clean_id]
            sess.last_used_ts = now
            return sess

    def reset_session(self, session_id: str = "default") -> Dict[str, Any]:
        clean_id = (session_id or "default").strip()[:64] or "default"
        with self._sessions_lock:
            sess = self._sessions.get(clean_id)
            if sess is not None:
                sess.stabilizer.reset()
                sess.tracker.reset()
                sess.alert_manager.reset()
                sess.latency_window_ms.clear()
                sess.frame_count = 0
        return {"reset": True, "sessionId": clean_id}

    def initialize_models(self) -> None:
        if self.yolox_net is None and ensure_model_file(YOLOX_MODEL_PATH, YOLOX_MODEL_URL):
            self.yolox_net = cv2.dnn.readNetFromONNX(str(YOLOX_MODEL_PATH))

        if self.palm_net is None and ensure_model_file(PALM_MODEL_PATH, PALM_MODEL_URL):
            self.palm_net = cv2.dnn.readNetFromONNX(str(PALM_MODEL_PATH))

        if self.handpose_net is None and ensure_model_file(HANDPOSE_MODEL_PATH, HANDPOSE_MODEL_URL):
            self.handpose_net = cv2.dnn.readNetFromONNX(str(HANDPOSE_MODEL_PATH))

    @staticmethod
    def _enhance_low_light_for_inference(bgr: np.ndarray, brightness: float) -> np.ndarray:
        if brightness >= 72.0:
            return bgr
        lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)
        l_ch, a_ch, b_ch = cv2.split(lab)
        clahe = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(8, 8))
        l_eq = clahe.apply(l_ch)
        return cv2.cvtColor(cv2.merge((l_eq, a_ch, b_ch)), cv2.COLOR_LAB2BGR)

    def _run_yolox_on_frame(self, bgr: np.ndarray) -> List[Dict[str, Any]]:
        if self.yolox_net is None:
            return []
        h, w = bgr.shape[:2]
        ratio = min(640.0 / w, 640.0 / h)
        nw, nh = int(w * ratio), int(h * ratio)
        resized = cv2.resize(bgr, (nw, nh), interpolation=cv2.INTER_LINEAR)
        padded = np.full((640, 640, 3), 114, dtype=np.uint8)
        padded[:nh, :nw] = resized
        blob = np.transpose(padded.astype(np.float32), (2, 0, 1))[np.newaxis, :, :, :]

        self.yolox_net.setInput(blob)
        outputs = self.yolox_net.forward(self.yolox_net.getUnconnectedOutLayersNames())[0]
        dets = outputs[0].copy()
        dets[:, :2] = (dets[:, :2] + self._yolox_grids[0]) * self._yolox_strides[0]
        dets[:, 2:4] = np.exp(dets[:, 2:4]) * self._yolox_strides[0]

        boxes_xywh = np.empty((dets.shape[0], 4), dtype=np.float32)
        boxes_xywh[:, 0] = dets[:, 0] - dets[:, 2] / 2.0
        boxes_xywh[:, 1] = dets[:, 1] - dets[:, 3] / 2.0
        boxes_xywh[:, 2] = dets[:, 2]
        boxes_xywh[:, 3] = dets[:, 3]

        scores = dets[:, 4:5] * dets[:, 5:]
        max_scores = np.amax(scores, axis=1)
        class_ids = np.argmax(scores, axis=1)

        keep = cv2.dnn.NMSBoxesBatched(
            boxes_xywh.tolist(),
            max_scores.tolist(),
            class_ids.tolist(),
            0.46,
            0.5,
        )
        frame_area = max(1, w * h)
        results: List[Dict[str, Any]] = []
        if len(keep) > 0:
            for idx in np.array(keep).flatten()[:10]:
                cls_id = int(class_ids[idx])
                score = float(max_scores[idx])
                label = COCO_CLASSES[cls_id] if 0 <= cls_id < len(COCO_CLASSES) else "object"
                if label not in ACCESSIBILITY_RELEVANT_LABELS and score < 0.65:
                    continue
                bx, by, bw, bh = boxes_xywh[idx]
                x1 = max(0, min(w - 1, int(bx / ratio)))
                y1 = max(0, min(h - 1, int(by / ratio)))
                cw = max(1, min(w - x1, int(bw / ratio)))
                ch = max(1, min(h - y1, int(bh / ratio)))
                bbox = [x1, y1, cw, ch]
                position = compute_relative_position(bbox, w)
                close_in_frame = (cw * ch) / float(frame_area) >= 0.22
                severity = (
                    "HIGH"
                    if label in HIGH_PRIORITY_CLASSES
                    else ("MEDIUM" if close_in_frame or label == "person" or score >= 0.72 else "LOW")
                )
                results.append(
                    {
                        "id": f"py-yolox-{int(time.time() * 1000)}-{idx}",
                        "label": label,
                        "confidence": round(score, 2),
                        "bbox": bbox,
                        "position": position,
                        "severity": severity,
                        "alertMessage": build_obstacle_message(label, position, False, close_in_frame),
                        "source": "PYTHON_MEDIAPIPE",
                    }
                )
        return results

    def detect_obstacles_from_bgr(
        self,
        bgr: np.ndarray,
        specialized_scan: bool = True,
        session_id: str = "default",
        now_s: Optional[float] = None,
        external_detections: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        started = time.perf_counter()
        sess = self._get_session(session_id)
        sess.frame_count += 1
        h, w = bgr.shape[:2]

        # 1. Real-time optical-flow camera stabilization & ego-motion estimation
        stab = sess.stabilizer.process(bgr)
        work_bgr = stab.stabilized_bgr

        # Quick pre-inference visibility stats
        raw_vis = analyze_camera_visibility(work_bgr, has_object_detections=False)
        infer_bgr = (
            self._enhance_low_light_for_inference(work_bgr, raw_vis["brightness"])
            if raw_vis["status"] != "BLOCKED"
            else work_bgr
        )

        # 2. Pretrained object detection (or test-injected detections for controlled multi-frame tracking tests)
        if external_detections is not None:
            raw_detections: List[Dict[str, Any]] = []
            for d in external_detections:
                conf = float(d.get("confidence", 0.0))
                if conf < 0.45:
                    continue
                bbox = [int(v) for v in d["bbox"]]
                pos = d.get("position") or compute_relative_position(bbox, w)
                raw_detections.append(
                    {
                        "id": d.get("id") or f"py-det-{sess.frame_count}",
                        "label": d["label"],
                        "confidence": round(conf, 2),
                        "bbox": bbox,
                        "position": pos,
                        "severity": d.get("severity", "MEDIUM"),
                        "alertMessage": d.get("alertMessage")
                        or build_obstacle_message(d["label"], pos, False, False),
                        "source": d.get("source", "PYTHON_MEDIAPIPE"),
                    }
                )
        elif raw_vis["status"] == "BLOCKED":
            raw_detections = []
        else:
            raw_detections = self._run_yolox_on_frame(infer_bgr)

        has_model_dets = len(raw_detections) > 0
        camera_guidance = analyze_camera_visibility(
            work_bgr, has_object_detections=has_model_dets
        )

        # 3. Structural & ground hazards (stairs, potholes, poles, curb edges)
        hazard_flags = {"stairsDetected": False, "roadEdgeDetected": False, "potholeRisk": False}
        if specialized_scan and external_detections is None:
            existing_boxes = [d["bbox"] for d in raw_detections]
            hazards, hazard_flags = detect_structural_and_ground_hazards(
                work_bgr,
                existing_boxes=existing_boxes,
                visibility_ok=bool(camera_guidance["isUsable"]),
            )
            raw_detections.extend(hazards)

        # 4. Ego-motion-compensated temporal Kalman tracking & distance/risk scoring
        tracked_detections = sess.tracker.update(
            raw_detections,
            frame_w=w,
            frame_h=h,
            ego_dx=stab.ego_dx,
            ego_dy=stab.ego_dy,
            corridor_fn=compute_corridor_intersection,
            timestamp_s=now_s,
        )

        # 5. Walking corridor synthesis & prioritized cooldown voice alert
        corridor_analysis = analyze_walking_corridor(
            tracked_detections,
            visibility_ok=bool(camera_guidance["isUsable"]),
            stabilizer_status=stab.status,
            hazard_flags=hazard_flags,
        )
        voice_alert = sess.alert_manager.evaluate(
            tracked_detections,
            corridor_analysis=corridor_analysis,
            camera_guidance=camera_guidance,
            now_s=now_s,
        )

        if not camera_guidance["isUsable"]:
            camera_status = "Low visibility"
        elif corridor_analysis["pathStatus"] == "UNCERTAIN":
            camera_status = "Unable to determine path"
        elif len(tracked_detections) > 0:
            camera_status = "Obstacle detected"
        elif stab.status in {"ACTIVE", "HIGH_SHAKE"}:
            camera_status = "Stabilization active"
        else:
            camera_status = "Detecting surroundings"

        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        sess.latency_window_ms.append(elapsed_ms)
        avg_ms = sum(sess.latency_window_ms) / float(len(sess.latency_window_ms))
        est_fps = round(min(30.0, 1000.0 / max(1.0, avg_ms)), 1)
        recommended_width = 480 if avg_ms > 170.0 else 640

        return {
            "width": w,
            "height": h,
            "brightness": camera_guidance["brightness"],
            "sharpness": camera_guidance["sharpness"],
            "lowQualityWarning": camera_guidance["message"],
            "cameraGuidance": camera_guidance,
            "cameraStatus": camera_status,
            "stabilization": stab.to_metadata(),
            "corridorAnalysis": corridor_analysis,
            "voiceAlert": voice_alert,
            "detections": tracked_detections,
            "processingMs": elapsed_ms,
            "metrics": {
                "processingMs": elapsed_ms,
                "avgProcessingMs": round(avg_ms, 2),
                "estimatedFps": est_fps,
                "recommendedCaptureWidth": recommended_width,
                "frameNumber": sess.frame_count,
                "activeTracks": len(sess.tracker._tracks),
                "droppedFrames": sess.dropped_frames,
            },
            "sessionId": session_id,
            "engine": "python-opencv-mediapipe",
        }

    def detect_obstacles(
        self,
        image_b64: str,
        specialized_scan: bool = True,
        session_id: str = "default",
    ) -> Dict[str, Any]:
        bgr = decode_base64_bgr(image_b64)
        return self.detect_obstacles_from_bgr(
            bgr,
            specialized_scan=specialized_scan,
            session_id=session_id,
        )

    def describe_scene(
        self,
        image_b64: str,
        local_summary: str = "",
        user_question: str = "What is in front of me?",
        session_id: str = "default",
        user_consent_confirmed: bool = False,
    ) -> Dict[str, Any]:
        bgr = decode_base64_bgr(image_b64)
        summary = local_summary.strip()
        if not summary:
            local_res = self.detect_obstacles_from_bgr(bgr, specialized_scan=True, session_id=session_id)
            dets = local_res.get("detections", [])
            if dets:
                summary = ", ".join(
                    f"{d['label']} ({d['position']}, {d.get('distanceBand', 'MID')})" for d in dets[:5]
                )
            else:
                summary = local_res.get("corridorAnalysis", {}).get(
                    "freeCorridorSummary", "No clear obstacles detected in frame."
                )
        return self.gemini_scene.describe_scene(
            bgr=bgr,
            local_summary=summary,
            user_question=user_question,
            session_id=session_id,
            user_consent_confirmed=user_consent_confirmed,
        )

    def _detect_best_palm(self, bgr: np.ndarray) -> Optional[np.ndarray]:
        if self.palm_net is None:
            return None
        h, w = bgr.shape[:2]
        ratio = min(192.0 / h, 192.0 / w)
        nh, nw = int(h * ratio), int(w * ratio)
        resized = cv2.resize(bgr, (nw, nh))
        top = (192 - nh) // 2
        left = (192 - nw) // 2
        padded = cv2.copyMakeBorder(
            resized, top, 192 - nh - top, left, 192 - nw - left, cv2.BORDER_CONSTANT, value=(0, 0, 0)
        )
        rgb = cv2.cvtColor(padded, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
        self.palm_net.setInput(rgb[np.newaxis, :, :, :])
        outs = self.palm_net.forward(self.palm_net.getUnconnectedOutLayersNames())
        reg = outs[0][0]
        raw_score = outs[1][0, :, 0].astype(np.float64)
        score = 1.0 / (1.0 + np.exp(-np.clip(raw_score, -40.0, 40.0)))

        scale = max(w, h)
        cxy = reg[:, :2] / 192.0
        wh = reg[:, 2:4] / 192.0
        xy1 = (cxy - wh / 2.0 + self._palm_anchors) * scale
        xy2 = (cxy + wh / 2.0 + self._palm_anchors) * scale
        boxes = np.concatenate([xy1, xy2], axis=1)
        boxes -= np.array([left / ratio, top / ratio, left / ratio, top / ratio])

        keep = cv2.dnn.NMSBoxes(boxes.tolist(), score.tolist(), 0.5, 0.3)
        if len(keep) == 0:
            return None
        best_idx = int(np.array(keep).flatten()[0])
        lm7 = reg[best_idx, 4:18].reshape(7, 2) / 192.0
        lm7 = (lm7 + self._palm_anchors[best_idx]) * scale - np.array([left / ratio, top / ratio])
        return np.r_[boxes[best_idx], lm7.reshape(-1), score[best_idx]]

    def _infer_handpose(self, bgr: np.ndarray, palm: np.ndarray) -> Optional[List[Dict[str, float]]]:
        if self.handpose_net is None:
            return None
        h, w = bgr.shape[:2]
        palm_bbox = palm[0:4].reshape(2, 2)
        wh_p = palm_bbox[1] - palm_bbox[0]
        c_p = np.sum(palm_bbox, axis=0) / 2.0
        half = (wh_p * 4.0) / 2.0
        crop_box = np.array([c_p - half, c_p + half], dtype=np.int32)
        crop_box[:, 0] = np.clip(crop_box[:, 0], 0, w)
        crop_box[:, 1] = np.clip(crop_box[:, 1], 0, h)
        crop = bgr[crop_box[0, 1] : crop_box[1, 1], crop_box[0, 0] : crop_box[1, 0]]
        if crop.size == 0:
            return None

        side = int(np.linalg.norm(crop.shape[:2]))
        pad_h = max(0, side - crop.shape[0])
        pad_w = max(0, side - crop.shape[1])
        left, top = pad_w // 2, pad_h // 2
        padded = cv2.copyMakeBorder(
            crop, top, pad_h - top, left, pad_w - left, cv2.BORDER_CONSTANT, value=(0, 0, 0)
        )
        rgb = cv2.cvtColor(padded, cv2.COLOR_BGR2RGB)
        bias = crop_box[0] - np.array([left, top])

        palm_lm = palm[4:18].reshape(7, 2) - bias
        p1, p2 = palm_lm[0], palm_lm[2]
        rad = np.pi / 2.0 - np.arctan2(-(p2[1] - p1[1]), p2[0] - p1[0])
        rad -= 2 * np.pi * np.floor((rad + np.pi) / (2 * np.pi))
        angle = float(np.rad2deg(rad))

        rot_center = np.sum(palm_bbox - bias, axis=0) / 2.0
        rot_mat = cv2.getRotationMatrix2D(tuple(rot_center), angle, 1.0)
        rot_img = cv2.warpAffine(rgb, rot_mat, (rgb.shape[1], rgb.shape[0]))
        hom = np.c_[palm_lm, np.ones(7)]
        rot_lm = np.c_[np.dot(hom, rot_mat[0]), np.dot(hom, rot_mat[1])]
        rbox = np.array([np.amin(rot_lm, axis=0), np.amax(rot_lm, axis=0)])
        rwh = rbox[1] - rbox[0]
        rbox = rbox + np.array([0.0, -0.4]) * rwh
        rc = np.sum(rbox, axis=0) / 2.0
        rhalf = ((rbox[1] - rbox[0]) * 3.0) / 2.0
        rbox = np.array([rc - rhalf, rc + rhalf], dtype=np.int32)
        rbox[:, 0] = np.clip(rbox[:, 0], 0, rot_img.shape[1])
        rbox[:, 1] = np.clip(rbox[:, 1], 0, rot_img.shape[0])
        hand_crop = rot_img[rbox[0, 1] : rbox[1, 1], rbox[0, 0] : rbox[1, 0]]
        if hand_crop.size == 0:
            return None

        rside = int(max(hand_crop.shape[:2]))
        rph, rpw = max(0, rside - hand_crop.shape[0]), max(0, rside - hand_crop.shape[1])
        hand_sq = cv2.copyMakeBorder(
            hand_crop, rph // 2, rph - rph // 2, rpw // 2, rpw - rpw // 2, cv2.BORDER_CONSTANT, value=(0, 0, 0)
        )
        blob = (cv2.resize(hand_sq, (224, 224), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0)[
            np.newaxis, :, :, :
        ]
        self.handpose_net.setInput(blob)
        outs = self.handpose_net.forward(self.handpose_net.getUnconnectedOutLayersNames())
        lm_raw, conf_arr, _handed, _world = outs
        if float(conf_arr[0][0]) < 0.55:
            return None

        pts = lm_raw[0].reshape(-1, 3).copy()
        sf = max(float(rside) / 224.0, 1e-4)
        pts[:, :2] = (pts[:, :2] - 112.0) * sf
        coords_rot = cv2.getRotationMatrix2D((0, 0), angle, 1.0)
        pts[:, :2] = np.dot(pts[:, :2], coords_rot[:, :2])

        rot_comp = rot_mat[:, :2].T
        inv_t = -np.dot(rot_comp, rot_mat[:, 2])
        inv_mat = np.c_[rot_comp, inv_t]
        clipped_rc = np.sum(rbox, axis=0) / 2.0
        r_center = np.array([clipped_rc[0], clipped_rc[1], 1.0])
        orig_center = np.array([np.dot(r_center, inv_mat[0]), np.dot(r_center, inv_mat[1])])
        pts[:, :2] = pts[:, :2] + orig_center + bias

        return [
            {
                "x": round(max(0.0, min(1.0, float(p[0]) / max(1, w))), 5),
                "y": round(max(0.0, min(1.0, float(p[1]) / max(1, h))), 5),
                "z": round(float(p[2]) / max(1, w), 5),
            }
            for p in pts
        ]

    def detect_hands(
        self,
        image_b64: str,
        motion_span_x: float = 0.0,
        include_expression_cues: bool = False,
    ) -> Dict[str, Any]:
        started = time.perf_counter()
        bgr = decode_base64_bgr(image_b64)
        landmarks_out: List[Dict[str, float]] = []
        palm = self._detect_best_palm(bgr)
        if palm is not None:
            pts = self._infer_handpose(bgr, palm)
            if pts:
                landmarks_out = pts

        classified = classify_hand_landmarks_py(landmarks_out, motion_span_x=motion_span_x)
        result: Dict[str, Any] = {
            **classified,
            "landmarks": landmarks_out,
            "engine": "python-opencv-mediapipe",
        }
        if include_expression_cues:
            result["expressionCue"] = analyze_observable_face_cues(bgr)
        result["processingMs"] = round((time.perf_counter() - started) * 1000.0, 2)
        return result
