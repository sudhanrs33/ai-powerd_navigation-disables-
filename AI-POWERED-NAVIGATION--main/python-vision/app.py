import os
from contextlib import asynccontextmanager

import cv2
import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from vision_engine import PythonVisionEngine

load_dotenv()

engine = PythonVisionEngine(lazy_download=False)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    engine.initialize_models()
    yield


app = FastAPI(
    title="NAVIGUIDE AI — Python Computer Vision Service",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


class ObstacleFrameRequest(BaseModel):
    image_base64: str = Field(min_length=32, max_length=2_400_000)
    specialized_scan: bool = True
    session_id: str = Field(default="default", min_length=1, max_length=64)


class HandFrameRequest(BaseModel):
    image_base64: str = Field(min_length=32, max_length=2_400_000)
    motion_span_x: float = Field(default=0.0, ge=0.0, le=2.0)
    include_expression_cues: bool = False


class ResetSessionRequest(BaseModel):
    session_id: str = Field(default="default", min_length=1, max_length=64)


class DescribeSceneRequest(BaseModel):
    image_base64: str = Field(min_length=32, max_length=2_400_000)
    question: str | None = Field(default=None, max_length=300)
    local_summary: str | None = Field(default=None, max_length=500)
    session_id: str = Field(default="default", min_length=1, max_length=64)
    user_consent_confirmed: bool = False


@app.get("/health")
def health():
    return {
        "status": "ok",
        "engine": "python-opencv-mediapipe",
        "opencvVersion": cv2.__version__,
        "mediapipeVersion": "onnx-cv2-dnn",
        "geminiConfigured": bool((os.environ.get("GEMINI_API_KEY") or "").strip()),
        "models": {
            "objectDetectorReady": engine.yolox_net is not None,
            "handLandmarkerReady": engine.palm_net is not None and engine.handpose_net is not None,
        },
    }


@app.post("/vision/obstacles")
def detect_obstacles(payload: ObstacleFrameRequest):
    try:
        return engine.detect_obstacles(
            payload.image_base64,
            specialized_scan=payload.specialized_scan,
            session_id=payload.session_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/vision/reset")
def reset_vision_session(payload: ResetSessionRequest):
    return engine.reset_session(payload.session_id)


@app.post("/vision/describe-scene")
def describe_vision_scene(payload: DescribeSceneRequest):
    if not payload.user_consent_confirmed:
        raise HTTPException(
            status_code=400,
            detail="Explicit user consent is required before sending a scene frame to Gemini AI.",
        )
    try:
        return engine.describe_scene(
            payload.image_base64,
            local_summary=payload.local_summary or "",
            user_question=payload.question or "What is in front of me?",
            session_id=payload.session_id,
            user_consent_confirmed=True,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/vision/hands")
def detect_hands(payload: HandFrameRequest):
    try:
        return engine.detect_hands(
            payload.image_base64,
            motion_span_x=payload.motion_span_x,
            include_expression_cues=payload.include_expression_cues,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


if __name__ == "__main__":
    port = int(os.environ.get("PYTHON_VISION_PORT") or os.environ.get("PORT") or "8001")
    uvicorn.run(app, host="0.0.0.0", port=port)
