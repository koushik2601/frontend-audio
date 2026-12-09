from __future__ import annotations

from datetime import date

from backend.app.history import DetectionHistory


def _save(store: DetectionHistory, **overrides):
    fields = {
        "classification": "SPOOF",
        "bona_fide_score": 0.15,
        "spoof_score": 0.85,
        "model_version": "checkpoint-epoch-4",
        "input_source": "file_upload",
        "processing_duration_ms": 12.5,
        "filename": "voice.wav",
        "detection_id": "record-1",
        "timestamp_utc": "2026-12-08T12:30:00+00:00",
    }
    fields.update(overrides)
    return store.save(**fields)


def test_history_persists_scores_and_metadata_without_audio(tmp_path):
    database = tmp_path / "history.sqlite3"
    store = DetectionHistory(database)
    saved = _save(store)

    reopened = DetectionHistory(database)
    fetched = reopened.get(saved.detection_id)
    assert fetched == saved
    assert fetched.confidence == 0.85
    assert fetched.input_source == "file_upload"
    assert "audio" not in {field.casefold() for field in fetched.to_dict()}


def test_history_filters_searches_and_pages(tmp_path):
    store = DetectionHistory(tmp_path / "history.sqlite3")
    _save(store)
    _save(
        store,
        detection_id="record-2",
        classification="BONA_FIDE",
        bona_fide_score=0.91,
        spoof_score=0.09,
        input_source="live_microphone",
        filename=None,
        timestamp_utc="2026-12-09T08:15:00+00:00",
    )

    items, total = store.list(classification="SPOOF", date_from=date(2026, 12, 8), search="voice", limit=10)
    assert total == 1
    assert [item.detection_id for item in items] == ["record-1"]

    first_page, total = store.list(limit=1, offset=0)
    second_page, _ = store.list(limit=1, offset=1)
    assert total == 2
    assert first_page[0].detection_id != second_page[0].detection_id


def test_history_deletion_and_clear_are_idempotent(tmp_path):
    store = DetectionHistory(tmp_path / "history.sqlite3")
    _save(store)
    assert store.delete("record-1") is True
    assert store.delete("record-1") is False
    _save(store)
    assert store.clear() == 1
    assert store.clear() == 0
