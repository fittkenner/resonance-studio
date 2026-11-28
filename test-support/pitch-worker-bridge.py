"""Exercise the real Python protocol with a stub model, not neural inference."""
import io
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import wave


def wav(value):
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(16000)
        out.writeframes(struct.pack('<h', value) * 160)
    return buf.getvalue()


def main():
    if not hasattr(os, 'memfd_create'):
        raise RuntimeError('Run this bridge check on Linux')
    with tempfile.TemporaryDirectory() as temp:
        stub = Path(temp) / 'basic_pitch'
        stub.mkdir()
        (stub / '__init__.py').write_text('ICASSP_2022_MODEL_PATH = "stub"\n')
        (stub / 'inference.py').write_text('''import os, struct, wave
class Model:
    def __init__(self, path):
        self.calls = 0
        os.write(1, b"native load diagnostic\\n")
def predict(path, model):
    assert path.startswith('/proc/self/fd/')
    with wave.open(path, 'rb') as stream:
        value = struct.unpack('<h', stream.readframes(1))[0]
    model.calls += 1
    print('model diagnostic')
    return None, None, [(0., .01, value, model.calls / 10., None)]
''')
        script = Path(__file__).resolve().parents[1] / 'backend' / 'transcribe_pitch.py'
        frames = [wav(60), wav(64)]
        payload = b''.join(struct.pack('>I', len(raw)) + raw for raw in frames)
        env = {**os.environ, 'PYTHONPATH': temp}
        result = subprocess.run([sys.executable, str(script), 'serve'], input=payload, capture_output=True, timeout=20, env=env, check=True)
        messages = [json.loads(line) for line in result.stdout.splitlines()]
        assert messages == [{'ready': True}, {'events': [[0., .01, 60, .1]]}, {'events': [[0., .01, 64, .2]]}], messages
        assert b'native load diagnostic' in result.stderr and b'model diagnostic' in result.stderr
        # A malformed frame must fail without returning a successful inference.
        bad = subprocess.run([sys.executable, str(script), 'serve'], input=struct.pack('>I', 99999999), capture_output=True, timeout=20, env=env)
        assert bad.returncode != 0 and json.loads(bad.stdout) == {'ready': True}
        print('PASS: Python worker reused the stub model, isolated native logs and rejected malformed frames (protocol only)')


if __name__ == '__main__':
    main()
