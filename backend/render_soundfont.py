"""Isolated local FluidSynth renderer. Input is server-generated MIDI, never uploaded audio."""
import array
import ctypes as C
import ctypes.util
import io
import math
import os
import sys
import wave

RATE = 44100
MAX_SECONDS = 121


def bind(lib, name, result, *args):
    fn = getattr(lib, name)
    fn.restype = result
    fn.argtypes = list(args)
    return fn


def synthesize(font, midi=None, seconds=0):
    path = os.environ.get('RESONANCE_FLUIDSYNTH_LIBRARY') or ctypes.util.find_library('fluidsynth')
    if not path:
        raise RuntimeError('FluidSynth library not installed')
    lib = C.CDLL(path)
    ptr, i, s, d = C.c_void_p, C.c_int, C.c_char_p, C.c_double
    new_settings = bind(lib, 'new_fluid_settings', ptr)
    delete_settings = bind(lib, 'delete_fluid_settings', None, ptr)
    setnum = bind(lib, 'fluid_settings_setnum', i, ptr, s, d)
    setint = bind(lib, 'fluid_settings_setint', i, ptr, s, i)
    setstr = bind(lib, 'fluid_settings_setstr', i, ptr, s, s)
    new_synth = bind(lib, 'new_fluid_synth', ptr, ptr)
    delete_synth = bind(lib, 'delete_fluid_synth', None, ptr)
    load = bind(lib, 'fluid_synth_sfload', i, ptr, s, i)
    select = bind(lib, 'fluid_synth_program_select', i, ptr, i, i, i, i)
    new_player = bind(lib, 'new_fluid_player', ptr, ptr)
    delete_player = bind(lib, 'delete_fluid_player', None, ptr)
    add = bind(lib, 'fluid_player_add_mem', i, ptr, ptr, C.c_size_t)
    play = bind(lib, 'fluid_player_play', i, ptr)
    stop = bind(lib, 'fluid_player_stop', i, ptr)
    write = bind(lib, 'fluid_synth_write_float', i, ptr, i, ptr, i, i, ptr, i, i)
    settings = new_settings()
    if not settings:
        raise RuntimeError('FluidSynth settings allocation failed')
    synth = player = None
    try:
        setnum(settings, b'synth.sample-rate', RATE)
        setnum(settings, b'synth.gain', .45)
        setint(settings, b'synth.polyphony', 256)
        setint(settings, b'synth.cpu-cores', 1)
        setstr(settings, b'player.timing-source', b'sample')
        synth = new_synth(settings)
        if not synth:
            raise RuntimeError('FluidSynth allocation failed')
        font_id = load(synth, os.fsencode(font), 1)
        if font_id < 0:
            raise RuntimeError('SoundFont could not be loaded')
        # Require a complete bank 0 to avoid silent or incorrect program substitutions.
        for program in range(128):
            if select(synth, 0, font_id, 0, program) != 0:
                raise RuntimeError('SoundFont must contain all 128 GM melodic programs')
        if select(synth, 9, font_id, 128, 0) != 0:
            raise RuntimeError('SoundFont must contain a GM standard percussion kit')
        if midi is None:
            return b''
        if not (0 < seconds <= MAX_SECONDS) or not midi.startswith(b'MThd') or len(midi) > 262144:
            raise ValueError('Invalid rendering input')
        player = new_player(synth)
        if not player:
            raise RuntimeError('MIDI player allocation failed')
        buf = C.create_string_buffer(midi)
        if add(player, buf, len(midi)) != 0 or play(player) != 0:
            raise RuntimeError('MIDI player could not start')
        # Render float PCM before reducing to int16, so dense chords cannot clip
        # at the synthesizer's 16-bit conversion stage. Only attenuate when needed.
        pcm = array.array('f')
        remaining = round(seconds * RATE)
        peak = 0.0
        while remaining:
            frames = min(4096, remaining)
            samples = (C.c_float * (2 * frames))()
            if write(synth, frames, samples, 0, 2, samples, 1, 2) != 0:
                raise RuntimeError('FluidSynth render failed')
            block = array.array('f')
            block.frombytes(bytes(samples))
            peak = max(peak, max(block), -min(block))
            pcm.extend(block)
            remaining -= frames
        if not math.isfinite(peak):
            raise RuntimeError('Non-finite synthesizer output')
        # Short fade at the fixed render boundary prevents abrupt tail clicks.
        fade_frames = min(round(.025 * RATE), len(pcm) // 2)
        for i in range(fade_frames):
            at = len(pcm) - 2 * fade_frames + 2 * i
            factor = (fade_frames - i - 1) / fade_frames
            pcm[at] *= factor
            pcm[at + 1] *= factor
        scale = 32767 * min(1, .95 / peak) if peak else 32767
        out = io.BytesIO()
        with wave.open(out, 'wb') as wav:
            wav.setparams((2, 2, RATE, 0, 'NONE', 'not compressed'))
            for offset in range(0, len(pcm), 8192):
                block = array.array('h', (round(x * scale) for x in pcm[offset:offset + 8192]))
                if sys.byteorder != 'little':
                    block.byteswap()
                wav.writeframesraw(block.tobytes())
        return out.getvalue()
    finally:
        if player:
            stop(player)
            delete_player(player)
        if synth:
            delete_synth(synth)
        delete_settings(settings)


if __name__ == '__main__':
    try:
        if len(sys.argv) == 3 and sys.argv[1] == 'probe':
            synthesize(sys.argv[2])
        elif len(sys.argv) == 4 and sys.argv[1] == 'render':
            sys.stdout.buffer.write(synthesize(sys.argv[2], sys.stdin.buffer.read(262145), float(sys.argv[3])))
        else:
            raise ValueError('Invalid renderer command')
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
