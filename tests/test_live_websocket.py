"""Live WebSocket contract test with a generated project CNN checkpoint."""
from __future__ import annotations

from pathlib import Path

import numpy as np
import torch
import yaml
from fastapi.testclient import TestClient

from backend.app.main import app
from models.cnn_detector import LFCCCNNDetector

ROOT = Path(__file__).resolve().parents[1]


def _write_test_checkpoint(path: Path) -> None:
    config = yaml.safe_load((ROOT / "configs" / "baseline.yaml").read_text(encoding="utf-8"))
    model = LFCCCNNDetector(dropout=0.3, seed=42)
    torch.save(
        {
            "model_state_dict": model.state_dict(),
            "architecture_settings": {"name": "LFCCCNNDetector", "dropout": 0.3},
            "random_seed": 42,
            "class_mapping": {"bona_fide": 0, "spoof": 1},
            "preprocessing_config": config,
            "training_metadata": {"evaluation_split_used": False},
            "epoch": 2,
        },
        path,
    )


def test_live_websocket_runs_model_window_and_persists_metadata(tmp_path, monkeypatch):
    checkpoint = tmp_path / "test-checkpoint.pt"
    _write_test_checkpoint(checkpoint)
    monkeypatch.setenv("SONARA_CHECKPOINT_PATH", str(checkpoint))
    monkeypatch.setenv("SONARA_HISTORY_DB", str(tmp_path / "history.sqlite3"))

    with TestClient(app) as client:
        with client.websocket_connect("/api/live") as websocket:
            websocket.send_json({"type": "start", "sample_rate_hz": 16000, "channels": 1, "encoding": "float32le"})
            ready = websocket.receive_json()
            assert ready["type"] == "ready"
            assert ready["target_sample_rate_hz"] == 16000
            signal = 0.15 * np.sin(2 * np.pi * 220 * np.arange(32000, dtype=np.float32) / 16000)
            websocket.send_bytes(signal.astype("<f4").tobytes())
            prediction = websocket.receive_json()
            assert prediction["type"] == "prediction"
            assert prediction["classification"] in {"BONA_FIDE", "SPOOF", "UNKNOWN"}
            assert 0 <= prediction["bona_fide_score"] <= 1
            assert 0 <= prediction["spoof_score"] <= 1
            assert prediction["history_saved"] is True
            websocket.send_json({"type": "stop"})
            assert websocket.receive_json()["type"] == "stopped"

        history = client.get("/api/history")
        assert history.status_code == 200
        body = history.json()
        assert body["total"] == 1
        assert body["items"][0]["detection_id"] == prediction["detection_id"]
        assert body["items"][0]["input_source"] == "live_microphone"
