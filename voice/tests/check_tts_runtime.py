"""Optional real local Piper check, with decoding but NO sound or microphone."""
import argparse
from pathlib import Path
import sys
import time
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run-piper', action='store_true')
    args = parser.parse_args()
    if not args.run_piper:
        parser.error('Explicit --run-piper required; this starts the local synthesis model')
    import numpy as np
    import iris_voice_toggle as iris
    from faster_whisper.audio import decode_audio
    cfg = iris.load_config()
    decoded = []

    def inspect_audio(path):
        samples = decode_audio(str(path), sampling_rate=24000)
        assert len(samples) > 2400 and np.isfinite(samples).all()
        assert float(np.max(np.abs(samples))) > 0
        decoded.append(samples.copy())

    iris._TTS_STOP.clear()
    iris._PIPER_AUDIO_CACHE.clear()
    actual_run = iris.subprocess.run
    try:
        with patch.object(iris, '_play_media_file_sync', side_effect=inspect_audio), patch.object(iris.subprocess, 'run', wraps=actual_run) as process:
            durations = []
            for _ in range(2):
                started = time.perf_counter()
                iris._speak_piper_sync('Καλημέρα, είμαι η Ίριδα. Είμαι εδώ για να βοηθήσω.', cfg)
                durations.append(time.perf_counter() - started)
        assert process.call_count == 1, 'Repeated reply must not spawn a second Piper process'
        assert np.array_equal(decoded[0], decoded[1]), 'Cached audio must be identical'
        assert iris._PIPER_AUDIO_CACHE.retained_bytes <= iris._PIPER_AUDIO_CACHE.max_bytes
        print(f'PASS real Piper: first synthesis+decode {durations[0]:.3f}s; cached materialization+decode {durations[1]:.3f}s.')
        print(f'PASS identical decoded samples; one subprocess; retained {iris._PIPER_AUDIO_CACHE.retained_bytes} bytes.')
        print('No microphone, no playback, no Whisper/Parakeet inference, no cloud. One phrase only; not a live conversation benchmark.')
    finally:
        iris._PIPER_AUDIO_CACHE.clear()


if __name__ == '__main__':
    main()
