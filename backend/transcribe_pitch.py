"""Bounded local Basic Pitch worker. A warmed model handles sequential requests."""
import json
import sys
import os
import io
import wave
import struct

MAX_BYTES = 44 + 60 * 16000 * 2
FRAME_OVERHEAD = 7
# Experimental tuning presets, not measured accuracy claims. Balanced retains
# the upstream model's defaults; other values use documented predict kwargs.
PROFILES = ({},
            {'onset_threshold': .65, 'frame_threshold': .45, 'minimum_note_length': 160.},
            {'onset_threshold': .35, 'frame_threshold': .20, 'minimum_note_length': 75.})


def decode_frame(raw):
    if raw.startswith(b'RIFF'):
        return raw, {}
    if len(raw) <= FRAME_OVERHEAD or raw[:4] != b'RNP1':
        raise ValueError('Invalid neural frame')
    profile, minimum, maximum = raw[4:7]
    if profile >= len(PROFILES) or minimum > maximum or maximum > 127:
        raise ValueError('Invalid neural settings')
    options = dict(PROFILES[profile])
    # Half-semitone margins preserve the selected endpoint notes. The Node
    # adapter separately enforces the inclusive MIDI range on returned events.
    if minimum > 0:
        options['minimum_frequency'] = 440. * 2. ** ((minimum - 69.5) / 12.)
    if maximum < 127:
        options['maximum_frequency'] = 440. * 2. ** ((maximum - 68.5) / 12.)
    return raw[FRAME_OVERHEAD:], options


def events_from_audio(raw, model, predict):
    raw, options = decode_frame(raw)
    if len(raw) > MAX_BYTES or len(raw) <= 44:
        raise ValueError('Invalid input length')
    with wave.open(io.BytesIO(raw), 'rb') as stream:
        if (stream.getnchannels(), stream.getsampwidth(), stream.getframerate()) != (1, 2, 16000) or not 0 < stream.getnframes() <= 960000:
            raise ValueError('Invalid PCM format')
    fd = os.memfd_create('resonance-pitch', os.MFD_CLOEXEC)
    with os.fdopen(fd, 'w+b') as stream:
        stream.write(raw)
        stream.flush()
        stream.seek(0)
        _, _, events = predict(f'/proc/self/fd/{fd}', model, **options)
        return [[float(start), float(end), int(pitch), float(amplitude)]
                for start, end, pitch, amplitude, _ in events]


def main():
    if sys.argv[1:] != ['serve'] or not hasattr(os, 'memfd_create'):
        raise RuntimeError('Neural worker currently requires Linux')
    # Keep Python and native runtime diagnostic output away from the protocol.
    with os.fdopen(os.dup(1), 'w', encoding='utf-8', buffering=1) as protocol:
        os.dup2(2, 1)
        from basic_pitch import ICASSP_2022_MODEL_PATH
        from basic_pitch.inference import Model, predict
        model = Model(ICASSP_2022_MODEL_PATH)

        def send(value):
            protocol.write(json.dumps(value, allow_nan=False, separators=(',', ':')) + '\n')
            protocol.flush()

        send({'ready': True})
        while True:
            prefix = sys.stdin.buffer.read(4)
            if not prefix:
                return
            if len(prefix) != 4:
                raise ValueError('Truncated frame')
            length = struct.unpack('>I', prefix)[0]
            if not 44 < length <= MAX_BYTES + FRAME_OVERHEAD:
                raise ValueError('Invalid frame length')
            raw = sys.stdin.buffer.read(length)
            if len(raw) != length:
                raise ValueError('Truncated audio')
            send({'events': events_from_audio(raw, model, predict)})
            del raw


if __name__ == '__main__':
    main()
