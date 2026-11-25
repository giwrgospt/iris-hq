"""Replay HISTORICAL ASR text through current routing, never load an ASR model.

This is a routing regression, not a new transcription/accuracy/speed benchmark.
"""
from pathlib import Path
import argparse
import dataclasses
import hashlib
import json
import sys
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_voice as checks
iris = checks.iris
APP, WORKSPACE = iris.APP_DIR, iris.APP_DIR.parent
LAB = APP / "iris-asr-lab"
RESULTS = ["whisper-20261028T135042268380Z.json", "parakeet-20261028T135105864538Z.json"]


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def replay():
    manifest = LAB / "fixtures/manifest.json"
    expected_hash = digest(manifest)
    fixtures = json.loads(manifest.read_text(encoding="utf-8"))["samples"]
    fixture_ids = [sample["id"] for sample in fixtures]
    for sample in fixtures:
        path = (LAB / sample["file"]).resolve()
        assert path.is_relative_to(LAB.resolve())
        assert digest(path) == sample["sha256"]
    cfg = iris.load_config()
    inputs, rows = {}, []
    with patch.object(iris, "log"), patch.object(iris, "_CUSTOM_CORRECTIONS_CACHE", {}), \
         patch.object(iris, "WhisperModel", side_effect=AssertionError("No ASR in historical replay")), \
         patch.object(iris, "FastRecognizer", side_effect=AssertionError("No ASR in historical replay")):
        for name in RESULTS:
            path = LAB / "results" / name
            inputs[name] = digest(path)
            result = json.loads(path.read_text(encoding="utf-8"))
            assert result["fixtures_manifest_sha256"] == expected_hash
            assert [sample["id"] for sample in result["samples"]] == fixture_ids
            for sample in result["samples"]:
                assert len(sample["runs"]) == 3
                raw = sample["runs"][0]["text"]
                assert all(run["text"] == raw for run in sample["runs"])
                for mode in ["accurate", "fast"]:
                    for gated in [True, False]:
                        local_cfg = dataclasses.replace(cfg, wake_toggle_enabled=gated, always_on_wake_word=False,
                            auto_paste=False, ai_enabled=False, tts_enabled=False,
                            fast_dictation=False)  # Pin the strict fast-command profile (fast_dictation defaults to True).
                        bridge = checks.bridge(local_cfg)
                        bridge._mode, bridge._voice_active = mode, not gated
                        bridge._transcribe_audio = Mock(return_value=(raw, "el", 0.0))
                        bridge._deliver_text = Mock()
                        bridge._run_windows_action = Mock()
                        bridge._speak_response = Mock()
                        bridge.transcribe_and_send(checks.np.zeros(512))  # Stub input: no inference is performed.
                        assert bridge._last_raw_text == raw
                        if mode == "fast":
                            bridge._deliver_text.assert_not_called()
                        for call in bridge._run_windows_action.call_args_list:
                            assert call.args[0] in {"notepad", "calc", "explorer"}
                        if gated and sample["id"] == "real-10s-1":
                            assert bridge._voice_active, "The observed leading name must now be recognized"
                            assert bridge._deliver_text.call_count == (1 if mode == "accurate" else 0)
                        rows.append({"provider": result["provider"], "sample": sample["id"], "mode": mode,
                            "wake_gated": gated, "active_after": bridge._voice_active,
                            "raw_text": raw, "delivered": [call.args[0] for call in bridge._deliver_text.call_args_list],
                            "confirmation_requests": [call.args[0] for call in bridge._run_windows_action.call_args_list],
                            "spoken_replies": [call.args[0] for call in bridge._speak_response.call_args_list]})
    assert len(rows) == 72
    for name, expected in inputs.items():
        assert digest(LAB / "results" / name) == expected
    return {"scope": "Historical-text routing only; custom corrections disabled; no new audio, ASR, accuracy or latency measurement",
            "historical_input_hashes": inputs, "fixture_manifest_sha256": expected_hash,
            "current_source_hashes": {name: digest(APP / name) for name in ["iris_voice_toggle.py", "config.json"]},
            "cases": len(rows), "rows": rows}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=APP / ".cache/replay-improvements.json")
    args = parser.parse_args()
    output = args.output.resolve()
    if not output.is_relative_to(WORKSPACE.resolve()):
        parser.error("Output must remain inside the workspace")
    result = replay()
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"PASS {result['cases']} historical-text routing cases; no ASR inference or actions. Evidence: {output}")
