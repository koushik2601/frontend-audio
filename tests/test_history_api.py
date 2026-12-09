from __future__ import annotations

from fastapi.testclient import TestClient

from backend.app.main import app


def test_history_routes_filter_detail_and_delete(tmp_path, monkeypatch):
    monkeypatch.setenv("SONARA_HISTORY_DB", str(tmp_path / "history.sqlite3"))
    with TestClient(app) as client:
        repository = app.state.history_store
        record = repository.save(
            detection_id="api-record-1",
            timestamp_utc="2026-12-08T10:30:00+00:00",
            classification="UNKNOWN",
            bona_fide_score=0.5,
            spoof_score=0.5,
            model_version="checkpoint-epoch-2",
            input_source="live_microphone",
            processing_duration_ms=8.25,
        )

        response = client.get("/api/history", params={"classification": "UNKNOWN", "date_from": "2026-12-08"})
        assert response.status_code == 200
        assert response.json()["total"] == 1
        assert response.json()["items"][0]["detection_id"] == record.detection_id

        detail = client.get(f"/api/history/{record.detection_id}")
        assert detail.status_code == 200
        assert detail.json()["input_source"] == "live_microphone"
        assert client.get("/api/history/missing").status_code == 404

        deleted = client.delete(f"/api/history/{record.detection_id}")
        assert deleted.status_code == 200
        assert deleted.json()["deleted"] is True
        assert client.delete(f"/api/history/{record.detection_id}").status_code == 404

        repository.save(
            classification="SPOOF", bona_fide_score=0.1, spoof_score=0.9,
            model_version="checkpoint-epoch-2", input_source="file_upload", processing_duration_ms=12,
        )
        assert client.delete("/api/history").json()["deleted"] == 1
