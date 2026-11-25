"""Local CPU inference with the same CTC decoder used in the Meta benchmark."""
from pathlib import Path
from itertools import groupby

REPO = 'csukuangfj/sherpa-onnx-omnilingual-asr-1600-languages-300M-ctc-int8-2025-11-12'
REVISION = '6abf1ece20cd2308bdb7d13cd78ec1c44fa4c094'


class MetaRecognizer:
    def __init__(self, threads):
        import onnxruntime as ort
        folder = Path(__file__).resolve().parent / 'models/meta-omni-300m-int8'
        self.tokens = {int(line.split()[-1]): line.rsplit(' ', 1)[0].strip() or ' '
                       for line in (folder / 'tokens.txt').read_text(encoding='utf-8').splitlines()}
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = threads
        opts.inter_op_num_threads = 1
        self.session = ort.InferenceSession(str(folder / 'model.int8.onnx'), opts, providers=['CPUExecutionProvider'])

    def transcribe(self, audio):
        import numpy as np
        x = np.asarray(audio, dtype=np.float32).reshape(-1)
        if not x.size:
            return ''
        if x.size > 40 * 16000:
            raise ValueError('Το Meta δέχεται έως 40 δευτερόλεπτα ανά φράση.')
        x = (x - x.mean()) / np.sqrt(x.var() + 1e-5)
        ids = self.session.run(['logits'], {'x': x[None]})[0][0].argmax(axis=-1)
        return ''.join(self.tokens[i] for i, _ in groupby(ids) if i).strip()

    def close(self):
        self.session = None
