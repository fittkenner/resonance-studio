"""Optional, bounded local Basic Pitch worker. PCM input is never logged."""
import contextlib
import json
import sys
import os
import io
import wave

MAX_BYTES = 44 + 60 * 16000 * 2


def main():
    mode = sys.argv[1] if len(sys.argv) == 2 else None
    if mode not in ('probe', 'predict'):
        raise ValueError('Invalid operation')
    # Keep model/library progress messages out of the JSON protocol.
    with contextlib.redirect_stdout(sys.stderr):
        if not hasattr(os, 'memfd_create'):
            raise RuntimeError('Neural worker currently requires Linux')
        from basic_pitch import ICASSP_2022_MODEL_PATH
        from basic_pitch.inference import Model, predict
        model = Model(ICASSP_2022_MODEL_PATH)
        if mode == 'probe':
            result = {'ready': True}
        else:
            raw = sys.stdin.buffer.read(MAX_BYTES + 1)
            if len(raw) > MAX_BYTES or len(raw) <= 44:
                raise ValueError('Invalid input length')
            with wave.open(io.BytesIO(raw), 'rb') as stream:
                if (stream.getnchannels(), stream.getsampwidth(), stream.getframerate()) != (1, 2, 16000) or not 0 < stream.getnframes() <= 960000:
                    raise ValueError('Invalid PCM format')
            # Anonymous RAM file disappears even if the process is killed.
            fd = os.memfd_create('resonance-pitch', os.MFD_CLOEXEC)
            with os.fdopen(fd, 'w+b') as stream:
                stream.write(raw)
                stream.flush()
                stream.seek(0)
                _, _, events = predict(f'/proc/self/fd/{fd}', model)
                result = [[float(start), float(end), int(pitch), float(amplitude)]
                          for start, end, pitch, amplitude, _ in events]
    print(json.dumps(result, allow_nan=False, separators=(',', ':')))


if __name__ == '__main__':
    main()
