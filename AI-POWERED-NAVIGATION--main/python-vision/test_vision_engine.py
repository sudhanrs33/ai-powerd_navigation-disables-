import base64
import os
import time
import unittest

import cv2
import numpy as np

from alert_manager import VoiceAlertManager
from gemini_scene import PythonGeminiSceneService
from path_analyzer import analyze_walking_corridor, compute_corridor_intersection
from stabilizer import VideoStabilizer
from tracker import ObstacleTracker, estimate_relative_distance_band
from vision_engine import (
    CameraStreamWorker,
    MAX_VISION_SESSIONS,
    PythonVisionEngine,
    analyze_camera_visibility,
    analyze_frame_quality,
    classify_hand_landmarks_py,
    decode_base64_bgr,
    detect_opencv_ground_hazards,
)


def make_base64_png(width: int = 320, height: int = 240, brightness: int = 128) -> str:
    img = np.full((height, width, 3), brightness, dtype=np.uint8)
    ok, buf = cv2.imencode(".png", img)
    assert ok
    return "data:image/png;base64," + base64.b64encode(buf.tobytes()).decode("ascii")


def make_hand():
    return [{"x": 0.5, "y": 0.5, "z": 0.0} for _ in range(21)]


class PythonVisionEngineTests(unittest.TestCase):
    def test_decode_and_quality_analysis(self):
        b64 = make_base64_png(320, 240, 120)
        bgr = decode_base64_bgr(b64)
        self.assertEqual(bgr.shape, (240, 320, 3))
        bright, sharp, warn = analyze_frame_quality(bgr)
        self.assertAlmostEqual(bright, 120.0, delta=1.0)
        self.assertIsNotNone(warn)  # solid uniform image has zero sharpness

        # Textured sharp frame has high sharpness and no low-light warning
        noisy = np.random.default_rng(42).integers(40, 220, (240, 320, 3), dtype=np.uint8)
        b2, s2, w2 = analyze_frame_quality(noisy)
        self.assertGreater(b2, 50.0)
        self.assertGreater(s2, 100.0)
        self.assertIsNone(w2)

    def test_opencv_hazard_detection_ignores_plain_flat_surface(self):
        flat = np.full((240, 320, 3), 160, dtype=np.uint8)
        self.assertEqual(detect_opencv_ground_hazards(flat), [])

    def test_gesture_classifier_py(self):
        palm = make_hand()
        palm[0] = {"x": 0.5, "y": 0.85, "z": 0.0}
        palm[2] = {"x": 0.42, "y": 0.72, "z": 0.0}
        palm[3] = {"x": 0.35, "y": 0.65, "z": 0.0}
        palm[4] = {"x": 0.25, "y": 0.58, "z": 0.0}
        palm[5] = {"x": 0.44, "y": 0.60, "z": 0.0}
        palm[6] = {"x": 0.44, "y": 0.48, "z": 0.0}
        palm[7] = {"x": 0.44, "y": 0.39, "z": 0.0}
        palm[8] = {"x": 0.44, "y": 0.30, "z": 0.0}
        palm[9] = {"x": 0.50, "y": 0.58, "z": 0.0}
        palm[10] = {"x": 0.50, "y": 0.45, "z": 0.0}
        palm[11] = {"x": 0.50, "y": 0.35, "z": 0.0}
        palm[12] = {"x": 0.50, "y": 0.25, "z": 0.0}
        palm[13] = {"x": 0.56, "y": 0.60, "z": 0.0}
        palm[14] = {"x": 0.56, "y": 0.48, "z": 0.0}
        palm[15] = {"x": 0.56, "y": 0.39, "z": 0.0}
        palm[16] = {"x": 0.56, "y": 0.30, "z": 0.0}
        palm[17] = {"x": 0.62, "y": 0.64, "z": 0.0}
        palm[18] = {"x": 0.62, "y": 0.52, "z": 0.0}
        palm[19] = {"x": 0.62, "y": 0.44, "z": 0.0}
        palm[20] = {"x": 0.62, "y": 0.36, "z": 0.0}

        stop_res = classify_hand_landmarks_py(palm, motion_span_x=0.0)
        self.assertEqual(stop_res["gesture"], "Stop")
        self.assertFalse(stop_res["uncertain"])

        hello_res = classify_hand_landmarks_py(palm, motion_span_x=0.06)
        self.assertEqual(hello_res["gesture"], "Hello")

        empty = classify_hand_landmarks_py([])
        self.assertFalse(empty["handDetected"])

    def test_engine_detect_and_fastapi_handlers(self):
        import app
        from vision_engine import (
            HANDPOSE_MODEL_PATH,
            PALM_MODEL_PATH,
            PythonVisionEngine,
            YOLOX_MODEL_PATH,
        )

        img = np.full((360, 640, 3), 180, dtype=np.uint8)
        cv2.rectangle(img, (180, 60), (320, 320), (40, 60, 180), -1)
        ok, buf = cv2.imencode(".jpg", img)
        self.assertTrue(ok)
        b64 = base64.b64encode(buf.tobytes()).decode("ascii")

        offline_engine = PythonVisionEngine(lazy_download=False)
        obs = offline_engine.detect_obstacles(b64, specialized_scan=True)
        self.assertEqual(obs["width"], 640)
        self.assertEqual(obs["height"], 360)
        self.assertEqual(obs["engine"], "python-opencv-mediapipe")
        self.assertIsInstance(obs["detections"], list)

        hands = offline_engine.detect_hands(b64, motion_span_x=0.0)
        self.assertFalse(hands["handDetected"])
        self.assertEqual(hands["landmarks"], [])
        self.assertEqual(hands["engine"], "python-opencv-mediapipe")

        if YOLOX_MODEL_PATH.exists() and PALM_MODEL_PATH.exists() and HANDPOSE_MODEL_PATH.exists():
            app.engine.initialize_models()
            health = app.health()
            self.assertEqual(health["status"], "ok")
            self.assertTrue(health["models"]["objectDetectorReady"])
            self.assertTrue(health["models"]["handLandmarkerReady"])

            obs_res = app.detect_obstacles(app.ObstacleFrameRequest(image_base64=b64, specialized_scan=True))
            self.assertEqual(obs_res["width"], 640)
            self.assertIn("cameraGuidance", obs_res)
            hand_res = app.detect_hands(app.HandFrameRequest(image_base64=b64, motion_span_x=0.1))
            self.assertIn("handDetected", hand_res)

    def test_camera_visibility_and_angle_guidance(self):
        # Covered dark pocket or blocked lens
        dark = np.full((240, 320, 3), 8, dtype=np.uint8)
        vis_dark = analyze_camera_visibility(dark)
        self.assertEqual(vis_dark["status"], "BLOCKED")
        self.assertFalse(vis_dark["isUsable"])

        # Uniform warm skin finger pressing directly against lens
        finger = np.full((240, 320, 3), (110, 145, 195), dtype=np.uint8)
        vis_finger = analyze_camera_visibility(finger)
        self.assertEqual(vis_finger["status"], "BLOCKED")
        self.assertFalse(vis_finger["isUsable"])

        # Camera pointed upward toward bright featureless white ceiling
        ceiling = np.full((240, 320, 3), 235, dtype=np.uint8)
        ceiling[150:, :] = 190
        cv2.line(ceiling, (0, 175), (320, 175), (165, 165, 165), 1)
        vis_up = analyze_camera_visibility(ceiling)
        self.assertEqual(vis_up["status"], "POINTING_UP")
        self.assertFalse(vis_up["isUsable"])

        # Textured outdoor/indoor scene with obstacles visible -> OK
        scene = np.full((240, 320, 3), 150, dtype=np.uint8)
        cv2.rectangle(scene, (40, 30), (140, 210), (35, 70, 120), 3)
        cv2.rectangle(scene, (180, 20), (290, 200), (60, 130, 80), 3)
        cv2.line(scene, (0, 120), (320, 120), (25, 25, 25), 2)
        vis_ok = analyze_camera_visibility(scene, has_object_detections=True)
        self.assertEqual(vis_ok["status"], "OK")
        self.assertTrue(vis_ok["isUsable"])


def make_textured_scene(width: int = 480, height: int = 270, seed: int = 7) -> np.ndarray:
    rng = np.random.default_rng(seed)
    base = rng.integers(90, 185, (height, width, 3), dtype=np.uint8)
    for x in range(20, width - 20, 48):
        cv2.rectangle(base, (x, 20), (x + 22, 95), (40, 70, 110), 2)
        cv2.circle(base, (x + 11, height - 45), 9, (180, 210, 60), -1)
    cv2.line(base, (0, int(height * 0.52)), (width, int(height * 0.52)), (30, 30, 30), 2)
    return base


class Phase12PerceptionAndSafetyTests(unittest.TestCase):
    def test_01_02_03_stabilizer_handles_shake_sudden_jump_blur_and_low_features(self):
        stab = VideoStabilizer()
        base = make_textured_scene(480, 270, seed=11)

        out0 = stab.process(base)
        self.assertEqual(out0.status, "INITIALIZING")

        # Gentle walking shake (+6px X, -4px Y)
        m_shake = np.float32([[1, 0, 6.0], [0, 1, -4.0]])
        shaken = cv2.warpAffine(base, m_shake, (480, 270), borderMode=cv2.BORDER_REPLICATE)
        out1 = stab.process(shaken)
        self.assertIn(out1.status, {"ACTIVE", "HIGH_SHAKE"})
        self.assertTrue(out1.smoothed_applied)
        self.assertGreater(out1.feature_count, 10)

        # Low-feature uniform frame recovers smoothly without crash
        uniform = np.full((270, 480, 3), 130, dtype=np.uint8)
        out_low = stab.process(uniform)
        self.assertEqual(out_low.status, "LOW_FEATURES")

        # Recovery on textured frame again
        out_rec = stab.process(base)
        self.assertIn(out_rec.status, {"INITIALIZING", "ACTIVE", "HIGH_SHAKE"})

        # Sudden extreme jump guard (>= 80px jump -> HIGH_SHAKE clamp/recovery)
        m_jump = np.float32([[1, 0, 85.0], [0, 1, 35.0]])
        jumped = cv2.warpAffine(base, m_jump, (480, 270), borderMode=cv2.BORDER_REPLICATE)
        out_jump = stab.process(jumped)
        self.assertIn(out_jump.status, {"ACTIVE", "HIGH_SHAKE", "LOW_FEATURES"})

        # Directional motion blur on high-contrast scene is cleanly flagged as BLUR_SKIPPED
        blur_scene = base.copy()
        cv2.rectangle(blur_scene, (40, 30), (220, 240), (15, 15, 15), -1)
        cv2.rectangle(blur_scene, (260, 30), (440, 240), (245, 245, 245), -1)
        kernel = np.zeros((1, 29), dtype=np.float32)
        kernel[0, :] = 1.0 / 29.0
        blurred = cv2.filter2D(cv2.GaussianBlur(blur_scene, (11, 11), 0), -1, kernel)
        out_blur = stab.process(blurred)
        self.assertEqual(out_blur.status, "BLUR_SKIPPED")

    def test_04_low_light_frame_stabilization_and_clahe_enhancement(self):
        dark_scene = (make_textured_scene(400, 240, seed=21).astype(np.float32) * 0.22).astype(np.uint8)
        stab = VideoStabilizer()
        stab.process(dark_scene)
        m = np.float32([[1, 0, 5.0], [0, 1, 2.0]])
        shifted = cv2.warpAffine(dark_scene, m, (400, 240), borderMode=cv2.BORDER_REPLICATE)
        out = stab.process(shifted)
        self.assertGreater(out.feature_count, 8)
        enhanced = PythonVisionEngine._enhance_low_light_for_inference(dark_scene, float(np.mean(dark_scene)))
        self.assertGreater(float(np.mean(enhanced)), float(np.mean(dark_scene)))

    def test_05_06_07_tracking_approaching_moving_away_and_crossing_behavior(self):
        engine = PythonVisionEngine(lazy_download=False)
        frame = make_textured_scene(640, 360, seed=31)

        # Scenario A: Person approaching directly ahead (bbox height grows across frames)
        t0 = 100.0
        approaching_boxes = [
            [295, 130, 50, 85],
            [288, 118, 64, 112],
            [280, 102, 82, 145],
            [268, 82, 106, 185],
        ]
        last_res = None
        track_ids = set()
        for idx, box in enumerate(approaching_boxes):
            last_res = engine.detect_obstacles_from_bgr(
                frame,
                session_id="test-approach",
                now_s=t0 + idx * 0.25,
                external_detections=[{"label": "person", "confidence": 0.88, "bbox": box}],
            )
            track_ids.add(last_res["detections"][0]["trackId"])

        self.assertEqual(len(track_ids), 1)
        assert last_res is not None
        det = last_res["detections"][0]
        self.assertIn(det["movementState"], {"APPROACHING", "DANGEROUSLY_CLOSE"})
        self.assertIn(det["riskLevel"], {"WARNING", "CRITICAL"})
        self.assertTrue(det["inCorridor"])

        # Scenario B: Object moves away (bbox shrinks across subsequent frames)
        receding_boxes = [
            [280, 100, 82, 145],
            [290, 120, 62, 108],
            [298, 138, 44, 76],
            [304, 152, 30, 52],
        ]
        receding_res = None
        for idx, box in enumerate(receding_boxes):
            receding_res = engine.detect_obstacles_from_bgr(
                frame,
                session_id="test-approach",
                now_s=t0 + 2.0 + idx * 0.25,
                external_detections=[{"label": "person", "confidence": 0.85, "bbox": box}],
            )
        assert receding_res is not None
        self.assertEqual(receding_res["detections"][0]["movementState"], "MOVING_AWAY")
        self.assertEqual(receding_res["voiceAlert"]["priority"], "INFORMATIONAL")
        self.assertFalse(receding_res["voiceAlert"]["shouldSpeak"])

        # Scenario C: Person crossing walking path from LEFT toward CENTER
        cross_res = None
        for idx, x in enumerate([70, 135, 205, 275]):
            cross_res = engine.detect_obstacles_from_bgr(
                frame,
                session_id="test-crossing",
                now_s=200.0 + idx * 0.2,
                external_detections=[{"label": "person", "confidence": 0.9, "bbox": [x, 120, 65, 135]}],
            )
        assert cross_res is not None
        self.assertIn(
            cross_res["detections"][0]["movementState"],
            {"CROSSING_LEFT_TO_RIGHT", "ENTERING_PATH"},
        )

    def test_08_moving_camera_observing_stationary_object_does_not_false_trigger_approaching(self):
        engine = PythonVisionEngine(lazy_download=False)
        base = make_textured_scene(640, 360, seed=41)
        # Stationary pillar at fixed world size; camera pans right by 18px/frame so image shifts left by -18px/frame
        for idx in range(4):
            shift_x = -18.0 * idx
            m = np.float32([[1, 0, shift_x], [0, 1, 0.0]])
            panned = cv2.warpAffine(base, m, (640, 360), borderMode=cv2.BORDER_REPLICATE)
            obj_x = int(420 + shift_x)
            res = engine.detect_obstacles_from_bgr(
                panned,
                session_id="test-pan-stationary",
                now_s=300.0 + idx * 0.25,
                external_detections=[
                    {"label": "chair", "confidence": 0.86, "bbox": [obj_x, 180, 60, 80]}
                ],
            )
        self.assertEqual(res["detections"][0]["movementState"], "STATIONARY")

    def test_09_10_low_confidence_filtering_and_corridor_safe_shift_logic(self):
        engine = PythonVisionEngine(lazy_download=False)
        frame = make_textured_scene(640, 360, seed=51)

        # Low-confidence external detection (<0.45) is ignored cleanly
        res_low = engine.detect_obstacles_from_bgr(
            frame,
            session_id="test-low-conf",
            external_detections=[{"label": "car", "confidence": 0.28, "bbox": [260, 140, 100, 90]}],
        )
        self.assertEqual(res_low["detections"], [])

        # Obstacle on CENTER + RIGHT only (LEFT is verified empty, stationary) -> suggest SLIGHTLY_LEFT
        res_shift = engine.detect_obstacles_from_bgr(
            frame,
            session_id="test-corridor-shift",
            external_detections=[
                {"label": "chair", "confidence": 0.9, "bbox": [275, 195, 90, 110]},
                {"label": "bench", "confidence": 0.85, "bbox": [510, 180, 95, 85]},
            ],
        )
        self.assertEqual(res_shift["corridorAnalysis"]["regions"]["leftCount"], 0)
        self.assertEqual(res_shift["corridorAnalysis"]["suggestedShift"], "SLIGHTLY_LEFT")

        # When visibility is unusable -> uncertain path message
        corridor_uncertain = analyze_walking_corridor(
            [], visibility_ok=False, stabilizer_status="BLUR_SKIPPED", hazard_flags={}
        )
        self.assertEqual(corridor_uncertain["pathStatus"], "UNCERTAIN")
        self.assertIn("cannot clearly determine", corridor_uncertain["freeCorridorSummary"].lower())

        # Verify relative distance bands scale monotonically without fabricating meters
        band_far, idx_far = estimate_relative_distance_band([280, 140, 30, 40], 640, 360, "person")
        band_near, idx_near = estimate_relative_distance_band([240, 60, 120, 220], 640, 360, "person")
        self.assertIn(band_far, {"FAR", "MID"})
        self.assertEqual(band_near, "IMMEDIATE")
        self.assertGreater(idx_near or 0.0, idx_far or 0.0)

        in_corr, _ = compute_corridor_intersection([280, 200, 80, 120], 640, 360)
        self.assertTrue(in_corr)

    def test_11_12_voice_alert_cooldown_duplicate_prevention_and_interrupts(self):
        mgr = VoiceAlertManager()
        corridor = {"pathStatus": "BLOCKED_WARNING", "suggestedShift": None}
        guidance_ok = {"status": "OK", "isUsable": True, "message": None}
        caution_det = [
            {
                "trackId": "trk-1",
                "label": "chair",
                "position": "CENTER",
                "movementState": "STATIONARY",
                "riskLevel": "CAUTION",
                "inCorridor": True,
            }
        ]
        first = mgr.evaluate(caution_det, corridor, guidance_ok, now_s=100.0)
        self.assertTrue(first["shouldSpeak"])

        # Same caution alert repeated 1.5s later must be suppressed
        dup = mgr.evaluate(caution_det, corridor, guidance_ok, now_s=101.5)
        self.assertFalse(dup["shouldSpeak"])

        # Escalation to CRITICAL approaching car overrides wait and sets interrupt=True
        crit_det = [
            {
                "trackId": "trk-2",
                "label": "car",
                "position": "LEFT",
                "movementState": "APPROACHING",
                "riskLevel": "CRITICAL",
                "inCorridor": True,
            }
        ]
        urgent = mgr.evaluate(crit_det, {"pathStatus": "BLOCKED_CRITICAL"}, guidance_ok, now_s=102.0)
        self.assertTrue(urgent["shouldSpeak"])
        self.assertTrue(urgent["interrupt"])
        self.assertIn("vehicle is approaching", urgent["message"].lower())

    def test_13_14_bounded_camera_stream_worker_and_disconnect_handling(self):
        engine = PythonVisionEngine(lazy_download=False)
        sample = make_textured_scene(320, 180, seed=61)

        def fake_camera_stream():
            for _ in range(12):
                yield sample
                time.sleep(0.008)
            yield None  # simulates camera disconnect

        worker = CameraStreamWorker(
            engine=engine,
            session_id="stream-test",
            max_queue_size=2,
            frame_generator=fake_camera_stream,
        )
        self.assertTrue(worker.start())
        deadline = time.time() + 4.0
        while (worker.status != "DISCONNECTED" or worker.processed_frames < 1) and time.time() < deadline:
            time.sleep(0.03)
        worker.stop()
        self.assertEqual(worker.status, "DISCONNECTED")
        self.assertIsNotNone(worker.latest_result)
        self.assertGreaterEqual(worker.processed_frames, 1)

    def test_15_gemini_scene_service_fallback_cache_and_consent(self):
        frame = make_textured_scene(480, 270, seed=71)
        orig_key = os.environ.get("GEMINI_API_KEY")
        try:
            # Missing API key falls back safely without exception
            os.environ["GEMINI_API_KEY"] = ""
            svc = PythonGeminiSceneService()
            no_consent = svc.describe_scene(frame, "chair ahead", user_consent_confirmed=False)
            self.assertTrue(no_consent["fallbackUsed"])

            no_key = svc.describe_scene(frame, "chair ahead", session_id="s1", user_consent_confirmed=True)
            self.assertTrue(no_key["fallbackUsed"])
            self.assertIn("chair ahead", no_key["description"].lower())

            # Mocked successful Gemini JSON response + cache verification
            os.environ["GEMINI_API_KEY"] = "test-placeholder-key"
            calls = {"count": 0}

            def fake_transport(_url, _body, _timeout):
                calls["count"] += 1
                return {
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {
                                        "text": '{"description":"A clear indoor hallway with a chair on your right.","observation":"Chair right","confidenceLevel":"HIGH"}'
                                    }
                                ]
                            }
                        }
                    ]
                }

            svc_ok = PythonGeminiSceneService(transport=fake_transport)
            r1 = svc_ok.describe_scene(frame, "chair right", session_id="s2", user_consent_confirmed=True)
            r2 = svc_ok.describe_scene(frame, "chair right", session_id="s2", user_consent_confirmed=True)
            self.assertFalse(r1["fallbackUsed"])
            self.assertEqual(calls["count"], 1)  # served second call from cache without hitting Gemini again
            self.assertEqual(r1["description"], r2["description"])
        finally:
            if orig_key is None:
                os.environ.pop("GEMINI_API_KEY", None)
            else:
                os.environ["GEMINI_API_KEY"] = orig_key

    def test_16_17_session_bounds_and_adaptive_latency_scaling(self):
        engine = PythonVisionEngine(lazy_download=False)
        frame = make_textured_scene(320, 180, seed=81)
        for idx in range(MAX_VISION_SESSIONS + 5):
            engine.detect_obstacles_from_bgr(frame, session_id=f"sess-{idx}", now_s=500.0 + idx)
        self.assertLessEqual(len(engine._sessions), MAX_VISION_SESSIONS)

        # Simulate high latency window > 170ms -> engine recommends downscaling capture width to 480
        sess = engine._get_session("lat-test")
        for _ in range(5):
            sess.latency_window_ms.append(220.0)
        res = engine.detect_obstacles_from_bgr(frame, session_id="lat-test")
        self.assertEqual(res["metrics"]["recommendedCaptureWidth"], 480)

    def test_18_obstruction_wording_pointing_gestures_and_face_cues(self):
        from face_cues import analyze_observable_face_cues

        # Obstructed / dark frame starts explicitly with requested safe instruction
        dark = np.full((240, 320, 3), 8, dtype=np.uint8)
        vis = analyze_camera_visibility(dark)
        self.assertEqual(vis["status"], "BLOCKED")
        self.assertIn("Camera view is obstructed. Please adjust your phone.", vis["message"])

        # Pointing Left & Pointing Right gestures via index finger vector
        base_hand = [{"x": 0.5, "y": 0.65, "z": 0.0} for _ in range(21)]
        base_hand[0] = {"x": 0.5, "y": 0.72, "z": 0.0}
        base_hand[2] = {"x": 0.48, "y": 0.68, "z": 0.0}
        base_hand[3] = {"x": 0.48, "y": 0.67, "z": 0.0}
        base_hand[4] = {"x": 0.50, "y": 0.68, "z": 0.0}
        base_hand[5] = {"x": 0.46, "y": 0.56, "z": 0.0}
        base_hand[6] = {"x": 0.38, "y": 0.56, "z": 0.0}
        base_hand[7] = {"x": 0.30, "y": 0.56, "z": 0.0}
        base_hand[8] = {"x": 0.22, "y": 0.56, "z": 0.0}
        base_hand[9] = {"x": 0.50, "y": 0.56, "z": 0.0}
        left_res = classify_hand_landmarks_py(base_hand, motion_span_x=0.0)
        self.assertEqual(left_res["gesture"], "Pointing Left")
        self.assertEqual(left_res["phrase"], "Look or go left.")

        right_hand = [dict(pt) for pt in base_hand]
        right_hand[5] = {"x": 0.54, "y": 0.56, "z": 0.0}
        right_hand[6] = {"x": 0.62, "y": 0.56, "z": 0.0}
        right_hand[7] = {"x": 0.70, "y": 0.56, "z": 0.0}
        right_hand[8] = {"x": 0.78, "y": 0.56, "z": 0.0}
        right_res = classify_hand_landmarks_py(right_hand, motion_span_x=0.0)
        self.assertEqual(right_res["gesture"], "Pointing Right")

        # Ambiguous hand pose returns requested unclear prompt safely
        ambig = [{"x": 0.5, "y": 0.5, "z": 0.0} for _ in range(21)]
        uncertain_res = classify_hand_landmarks_py(ambig)
        self.assertTrue(uncertain_res["uncertain"])
        self.assertIn("Gesture not recognized clearly", uncertain_res["details"])

        # Facial-expression cue analyzer stays strictly uncertain and performs zero face ID
        blank = np.full((180, 240, 3), 120, dtype=np.uint8)
        cue_res = analyze_observable_face_cues(blank)
        self.assertTrue(cue_res["uncertain"])
        self.assertIn("feelings", cue_res["disclaimer"].lower())


if __name__ == "__main__":
    unittest.main()
