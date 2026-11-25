"""Fail-fast checks for this Iris revision; never loads Whisper/Parakeet or records.
--gui adds hidden Tk checks. --model-files hashes the pinned model, without loading it.
"""
from datetime import datetime
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import uuid

APP = Path(__file__).resolve().parents[1]
WORKSPACE = APP.parent


def inside(path):
    path = Path(path).resolve()
    if not path.is_relative_to(WORKSPACE.resolve()):
        raise ValueError("All check paths must remain inside the workspace")
    return path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gui", action="store_true")
    parser.add_argument("--current", action="store_true", help="Accepted for compatibility; file integrity is now tracked by git")
    parser.add_argument("--model-files", action="store_true")
    parser.add_argument("--output-dir", type=Path)
    args = parser.parse_args()
    inside(sys.executable)
    folder = inside(args.output_dir or APP / ".cache/offline-checks" /
                    (datetime.now().strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:6]))
    folder.mkdir(parents=True, exist_ok=False)
    integrity = {"status": "retired", "reason": "file integrity is tracked by git (git status / git diff)"}
    env = os.environ.copy()
    env.pop("PYTHONPATH", None)
    env.update(PYTHONDONTWRITEBYTECODE="1", PYTHONIOENCODING="utf-8", PYTHONNOUSERSITE="1",
               HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", TEMP=str(APP / ".cache/tmp"), TMP=str(APP / ".cache/tmp"))
    checks = [
        ("original", ["tests/check_voice.py"]),
        ("tts-local", ["tests/test_tts.py"]),
        ("tabby-paste", ["tests/test_tabby.py"]),
        ("expanded-commands", ["tests/test_expanded_commands.py"]),
        ("daily-assistant", ["tests/test_daily.py"] + (["--gui"] if args.gui else [])),
        ("preview-reminders", ["tests/test_preview_reminders.py"]),
        ("improvements", ["tests/test_improvements.py"]),
        ("corpus", ["tests/test_corpus.py"]),
        ("ipc-stub", ["tests/test_fast_ipc.py"]),
        ("recorder-10s", ["tests/record_greek_sample.py", "--self-test"]),
        ("recorder-20s", ["tests/record_greek_sample.py", "--extended", "--self-test"]),
        ("historical-routing", ["tests/replay_saved_asr.py", "--output", str(folder / "routing.json")]),
    ]
    if args.gui:
        checks.append(("hidden-gui", ["tests/check_gui.py"]))
        checks.append(("command-center", ["tests/test_command_center.py"]))
    if args.model_files:
        checks.append(("model-files", ["-c", "from iris_fast_asr import verify_model_files; verify_model_files(); print('PASS pinned model hashes; no ASR inference')"]))
    results = []
    for name, command in checks:
        try:
            result = subprocess.run([sys.executable, "-B", *command], cwd=APP, env=env,
                                    capture_output=True, text=True, encoding="utf-8", timeout=120)
            text = result.stdout + result.stderr
            code = result.returncode
        except subprocess.TimeoutExpired as exc:
            partial = [(value.decode("utf-8", errors="replace") if isinstance(value, bytes) else value) or ""
                       for value in [exc.stdout, exc.stderr]]
            text, code = "".join(partial) + "\nCheck timed out after 120 seconds", 124
        (folder / f"{name}.log").write_text(text, encoding="utf-8")
        results.append({"check": name, "exit": code})
        print(f"{'PASS' if code == 0 else 'FAIL'} {name}", flush=True)
        if code:
            print(text[-4000:])
            break
    (folder / "summary.json").write_text(json.dumps({"scope": "No new capture or Whisper/Parakeet inference",
        "checks": results, "integrity": integrity, "real_asr_test": "not part of this offline checker; run check_fast_runtime.py --run-model explicitly"}, indent=2), encoding="utf-8")
    print(f"Evidence: {folder}")
    return 0 if len(results) == len(checks) and all(r["exit"] == 0 for r in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
