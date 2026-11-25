"""Validate completed runs and replay wake routing with all delivery/speech mocked."""
from pathlib import Path
import json
import sys
from unittest.mock import Mock, patch

from benchmark import APP, LAB, environment, inside, read_json, save_json, score, sha256, verify_protected

environment()
verify_protected()
sys.path[:0] = [str(APP / "tests"), str(APP)]
import check_voice as checks
iris = checks.iris
environment()
cfg = iris.load_config()
assert not cfg.ai_enabled and not cfg.auto_paste and not cfg.press_enter

supervision = read_json(sorted((LAB / "results").glob("supervision-*.json"))[-1])
assert len(supervision) == 2 and all(r.get("exit_code") == 0 and "result" in r for r in supervision)
manifest = read_json(LAB / "fixtures/manifest.json")
expected_ids = [s["id"] for s in manifest["samples"]]
summary = {"scope": "3 real segments from two approved recordings, 5 cached synthetic clips, 1 silence control; not general/live accuracy",
           "metric": "Casefold, remove accents/punctuation, preserve word boundaries; no wake-name substitutions. CER includes normalized spaces.",
           "models": [], "routing": []}
for run in supervision:
    result_path = inside(run["result"], LAB)
    result = read_json(result_path)
    assert result["fixtures_manifest_sha256"] == sha256(LAB / "fixtures/manifest.json")
    assert [s["id"] for s in result["samples"]] == expected_ids
    for sample, original in zip(result["samples"], manifest["samples"]):
        assert all(sample[k] == original[k] for k in original)
        assert sha256(LAB / sample["file"]) == sample["sha256"]
        assert len(sample["runs"]) == 3 and sample["stable_transcript"]
        for measured in sample["runs"]:
            assert measured["score"] == score(sample["reference"], measured["text"])
            assert measured["seconds"] > 0

    groups = {}
    for kind in ["real-recorded", "synthetic-cached"]:
        samples = [s for s in result["samples"] if s["kind"] == kind]
        errors = sum(s["runs"][0]["score"]["word_errors"] for s in samples)
        words = sum(s["runs"][0]["score"]["reference_words"] for s in samples)
        char_errors = sum(s["runs"][0]["score"]["character_errors"] for s in samples)
        chars = sum(s["runs"][0]["score"]["reference_characters"] for s in samples)
        groups[kind] = {"word_errors": errors, "reference_words": words, "wer": errors / words,
                        "cer": char_errors / chars,
                        "total_median_seconds": sum(s["median_seconds"] for s in samples)}
    model = {"provider": result["provider"], "result_file": str(result_path), "groups": groups,
             "model_load_seconds": result["model_load_seconds"], "memory": result["memory"],
             "minimum_system_available_bytes": run["minimum_available_bytes"]}
    summary["models"].append(model)

    actual = next(s for s in result["samples"] if s["id"] == "real-10s-1")["runs"][0]["text"]
    routing = {"provider": result["provider"], "raw_text": actual,
               "wake_recognized": iris.is_wake_phrase(actual, cfg.wake_phrases), "outcomes": []}
    for gating in [True, False]:
        bridge = checks.bridge(cfg)
        bridge._wake_gating_enabled = gating
        bridge._voice_active = not gating
        bridge._transcribe_audio = Mock(return_value=(actual, "el", 1.0))
        bridge._deliver_text = Mock()
        bridge._speak_response = Mock()
        bridge._listening_status = Mock()
        with patch.object(iris, "log", lambda _: None), patch.object(iris, "beep", Mock()):
            bridge.transcribe_and_send(checks.np.zeros(16000, dtype=checks.np.float32))
        routing["outcomes"].append({"gating": gating, "became_active": bridge._voice_active,
                                     "delivered": bridge._deliver_text.call_count,
                                     "spoke": bridge._speak_response.call_count})
    summary["routing"].append(routing)

by_model = {m["provider"]: m for m in summary["models"]}
by_routing = {r["provider"]: r for r in summary["routing"]}
whisper = by_model["whisper"]["groups"]
parakeet = by_model["parakeet"]["groups"]
summary["real_segment_speedup"] = whisper["real-recorded"]["total_median_seconds"] / parakeet["real-recorded"]["total_median_seconds"]
summary["candidate_checks"] = {
    "current_wake_compatible": by_routing["parakeet"]["wake_recognized"],
    "real_word_errors_no_worse": parakeet["real-recorded"]["word_errors"] <= whisper["real-recorded"]["word_errors"],
    "synthetic_word_errors_no_worse": parakeet["synthetic-cached"]["word_errors"] <= whisper["synthetic-cached"]["word_errors"],
}
summary["decision"] = "Keep current production configuration. Candidate fails replacement checks." if not all(summary["candidate_checks"].values()) else "Further representative evaluation required; no production promotion authorized by these tests."
summary["protected_files_verified"] = verify_protected()
save_json(LAB / "results/comparison-summary.json", summary)
print(json.dumps({"speedup": summary["real_segment_speedup"], "checks": summary["candidate_checks"],
                  "routing": summary["routing"], "decision": summary["decision"],
                  "protected_files_verified": summary["protected_files_verified"]}, ensure_ascii=False, indent=2))
print("PASS shared fixture hashes, all raw scores, three stable repeats, mocked routing, production integrity")
