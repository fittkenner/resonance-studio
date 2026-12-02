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
def predict(path, model, **options):
    assert path.startswith('/proc/self/fd/')
    with wave.open(path, 'rb') as stream:
        value = struct.unpack('<h', stream.readframes(1))[0]
        duration = min(.2, stream.getnframes() / stream.getframerate())
    model.calls += 1
    expected = [{}, {'onset_threshold': .65, 'frame_threshold': .45, 'minimum_note_length': 160.}, {'onset_threshold': .35, 'frame_threshold': .20, 'minimum_note_length': 75.}, {}, {}][model.calls - 1]
    if model.calls == 2:
        assert set(options) == set(expected) | {'minimum_frequency', 'maximum_frequency'}
        assert 62 < options.pop('minimum_frequency') < 66
        assert 1030 < options.pop('maximum_frequency') < 1100
    if model.calls == 5:
        assert set(options) == {'minimum_frequency', 'maximum_frequency'}
        assert 253 < options.pop('minimum_frequency') < 262
        assert 268 < options.pop('maximum_frequency') < 270
    assert options == expected, options
    print('model diagnostic')
    return None, None, [(0., duration, value, model.calls / 10., None)]
''')
        script = Path(__file__).resolve().parents[1] / 'backend' / 'transcribe_pitch.py'
        frames = [wav(60), b'RNP1' + bytes([1, 36, 84]) + wav(64), b'RNP1' + bytes([2, 0, 127]) + wav(67), wav(69)]
        payload = b''.join(struct.pack('>I', len(raw)) + raw for raw in frames)
        env = {**os.environ, 'PYTHONPATH': temp}
        result = subprocess.run([sys.executable, str(script), 'serve'], input=payload, capture_output=True, timeout=20, env=env, check=True)
        messages = [json.loads(line) for line in result.stdout.splitlines()]
        assert messages == [{'ready': True}, {'events': [[0., .01, 60, .1]]}, {'events': [[0., .01, 64, .2]]}, {'events': [[0., .01, 67, .3]]}, {'events': [[0., .01, 69, .4]]}], messages
        assert b'native load diagnostic' in result.stderr and b'model diagnostic' in result.stderr
        # A malformed frame must fail without returning a successful inference.
        bad = subprocess.run([sys.executable, str(script), 'serve'], input=struct.pack('>I', 99999999), capture_output=True, timeout=20, env=env)
        assert bad.returncode != 0 and json.loads(bad.stdout) == {'ready': True}
        for frame in [b'RNP1' + bytes([3, 0, 127]) + wav(60), b'RNP1' + bytes([0, 84, 36]) + wav(60), b'RNP1' + bytes([0, 0, 128]) + wav(60), b'BAD!' + wav(60)]:
            bad = subprocess.run([sys.executable, str(script), 'serve'], input=struct.pack('>I', len(frame)) + frame, capture_output=True, timeout=20, env=env)
            assert bad.returncode != 0 and json.loads(bad.stdout) == {'ready': True}
        bridge = script.parents[1] / 'test-support' / 'pitch-http-bridge.mjs'
        subprocess.run(['node', str(bridge)], env={**env, 'RESONANCE_BRIDGE_PYTHON': sys.executable}, check=True, timeout=30)
        print('PASS: Python worker reused the stub model, forwarded per-request options, isolated native logs and rejected malformed frames (protocol only)')


if __name__ == '__main__':
    main()
