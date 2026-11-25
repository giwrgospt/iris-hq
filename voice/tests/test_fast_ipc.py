"""Actual owned subprocess/JSONL checks with a tiny stub, NOT an ASR model.
RAM is mocked only for the stub; production guards are never weakened.
"""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import numpy as np
import iris_fast_asr as fast

STUB = '''import base64,json,sys
print(json.dumps({"status":"ready"}),flush=True)
for line in sys.stdin:
 request=json.loads(line)
 data=base64.b64decode(request["audio"],validate=True)
 assert len(data)==512*4
 print(json.dumps({"id":request["id"],"text":"δοκιμή"},ensure_ascii=False),flush=True)
'''


class ProcessTests(unittest.TestCase):
    def run_stub(self, source, operation, memory=None):
        original = subprocess.Popen
        children = []
        with tempfile.TemporaryDirectory(dir=fast.APP / ".cache/tmp") as folder:
            script = Path(folder) / "stub.py"
            script.write_text(source, encoding="utf-8")
            def spawn(args, **kwargs):
                # Deliberately replace the worker program, never run model initialization.
                child = original([args[0], "-B", str(script)], **kwargs)
                children.append(child)
                return child
            with patch.object(fast.subprocess, "Popen", side_effect=spawn), \
                 patch.object(fast, "available_memory", side_effect=memory or (lambda: 4 * 2**30)):
                try:
                    operation()
                finally:
                    live = [child for child in children if child.poll() is None]
                    for child in live:  # Cleanup even when the assertion below detects a regression.
                        child.kill()
                        child.wait(timeout=3)
                    self.assertFalse(live, "Client left its worker alive")
        self.assertEqual(len(children), 1)
        self.assertTrue(all(c.stdin.closed and c.stdout.closed for c in children))

    def test_multiple_requests_and_close(self):
        def operation():
            client = fast.FastRecognizer()
            try:
                self.assertEqual(client.transcribe(np.zeros(512)), "δοκιμή")
                self.assertEqual(client.transcribe(np.zeros(512)), "δοκιμή")
            finally:
                client.close()
            client.close()  # Idempotent cleanup.
        self.run_stub(STUB, operation)

    def test_unexpected_eof_closes_owned_process(self):
        def operation():
            with self.assertRaises(RuntimeError):
                fast.FastRecognizer()
        self.run_stub("pass\n", operation)

    def test_low_memory_after_spawn_closes_owned_process(self):
        calls = [0]
        def memory():
            calls[0] += 1
            return (4 if calls[0] < 3 else .5) * 2**30
        def operation():
            with self.assertRaisesRegex(RuntimeError, "RAM"):
                fast.FastRecognizer()
        self.run_stub(STUB, operation, memory)

    def test_invalid_protocol_closes_owned_process(self):
        def operation():
            with self.assertRaisesRegex(RuntimeError, "protocol"):
                fast.FastRecognizer()
        self.run_stub("print('not json',flush=True)\n", operation)


if __name__ == "__main__":
    unittest.main()
