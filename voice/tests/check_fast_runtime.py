"""Explicit, future real-worker check on existing fixtures. No microphone/GUI/actions.
Not part of run_offline_checks.py. Requires --run-model and adequate free RAM.
"""
from pathlib import Path
import argparse
import hashlib
import json
import sys
import time
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import numpy as np
from iris_fast_asr import APP, WORKSPACE, LAB, FastRecognizer, available_memory


def sha(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-model", action="store_true", required=True,
                        help="Explicitly permit loading the real local Parakeet model")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    output = (args.output or APP / ".cache" / f"fast-runtime-{uuid.uuid4().hex[:12]}.json").resolve()
    if not output.is_relative_to(WORKSPACE.resolve()):
        parser.error("Output must remain inside the workspace")
    if output.exists():
        parser.error("Choose a new output path; previous evidence is not overwritten")
    report = {"scope": "Real isolated-worker integration against frozen transcripts; not live voice accuracy",
              "available_gib_before": available_memory() / 2**30, "samples": [], "status": "started"}
    client = None
    try:
        reference = LAB / "results/parakeet-20261028T135105864538Z.json"
        historical = json.loads(reference.read_text(encoding="utf-8"))
        manifest = LAB / "fixtures/manifest.json"
        if sha(manifest) != historical["fixtures_manifest_sha256"]:
            raise ValueError("Historical fixture manifest changed")
        samples = json.loads(manifest.read_text(encoding="utf-8"))["samples"]
        expected = {s["id"]: s["runs"][0]["text"] for s in historical["samples"]}
        if set(expected) != {s["id"] for s in samples}:
            raise ValueError("Historical fixture ids changed")
        for sample in samples:
            path = (LAB / sample["file"]).resolve()
            if not path.is_relative_to(LAB.resolve()) or sha(path) != sample["sha256"] or sample["sample_rate"] != 16000:
                raise ValueError("Invalid or changed audio fixture")
        started = time.perf_counter()
        client = FastRecognizer(6)  # Own RAM/timeout guards and pinned model checks remain active.
        report["startup_hash_load_warmup_s"] = time.perf_counter() - started
        for sample in samples:
            audio = np.load(LAB / sample["file"], allow_pickle=False)
            started = time.perf_counter()
            raw = client.transcribe(audio)
            report["samples"].append({"id": sample["id"], "raw_text": raw,
                "ipc_asr_s": time.perf_counter() - started, "matches_frozen_output": raw == expected[sample["id"]]})
        report["historical_result_sha256"] = sha(reference)
        report["status"] = "passed" if all(s["matches_frozen_output"] for s in report["samples"]) else "output_changed"
    except Exception as exc:
        report["status"] = "blocked_or_failed"
        report["error"] = str(exc)
    finally:
        if client is not None:
            client.close()
            report["owned_child_exit_code"] = client._process.poll()
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"{report['status']}: {output}")
    if report.get("error"):
        print(report["error"])
    return 0 if report["status"] == "passed" and report.get("owned_child_exit_code") is not None else 1


if __name__ == "__main__":
    raise SystemExit(main())
