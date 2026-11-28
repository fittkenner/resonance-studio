# Resonance Studio

Private development repository for a local-first, MIDI-centric music workstation. Record or import a melody, transcribe it into editable notes, arrange instruments, and export music. Development builds are not production releases.

## Run locally

Requires Node.js 20 or newer. The basic preview engine has no package dependencies.

```sh
npm run check
npm test
npm start
```

Open `http://127.0.0.1:8765`. Microphone capture requires localhost or HTTPS. The original recording stays in the browser and can be downloaded separately. Note projects save JSON; MIDI export retains independent instrument programs.

## Optional sampled instruments

The current build exposes all 128 General MIDI melodic programs. Basic synth previews approximate instrument families; sampled playback and stereo WAV export require Python 3 plus FluidSynth 2.x and a complete General MIDI SoundFont installed on the studio server. No SoundFont files are bundled in the repository.

On Ubuntu 24.04, for example:

```sh
sudo apt-get install libfluidsynth3 timgm6mb-soundfont
export RESONANCE_SOUNDFONT=/usr/share/sounds/sf2/TimGM6mb.sf2
npm start
```

Select **Sampled SoundFont** in the sound-engine menu after the ready message appears. On macOS, FluidSynth can be installed separately; use the path to a compatible GM SoundFont and, if needed, set `RESONANCE_FLUIDSYNTH_LIBRARY` to the installed dynamic library. The native renderer accepts only server-generated MIDI and uses the configured font. An unavailable or invalid font leaves basic preview operational. Restart the server after changing its native-library or SoundFont configuration. Rendering is limited to 120 seconds of notes, one concurrent render per server, and a 1-second tail; this is not yet low-latency live sampled playback.

Linux has been tested; native setup on macOS/Windows remains unverified. Use legally obtained, appropriately licensed SoundFonts. The CI fixture TimGM6mb is installed by the OS package manager (GPL-2 under Debian's package copyright notice); no sample assets are redistributed by this project. Further license review is required before packaging or commercial distribution.

Sampled rendering sends the current note-project data (not the original recording) to the studio server. Keep the development server bound to localhost; public hosting requires authentication, rate limits, resource isolation and further security testing.

## Test sampled rendering

```sh
RESONANCE_TEST_SOUNDFONT=/usr/share/sounds/sf2/TimGM6mb.sf2 npm test
python -m py_compile backend/render_soundfont.py tests/browser.py
```

The native tests skip explicitly if the test SoundFont is not configured. GitHub Actions runs native tests with an installed SoundFont and runs browser regressions in both sound-engine modes. See `docs/quality.md` for limitations and release gates.

### Optional neural transcription (Linux development mode)

The default fast transcription engine runs entirely in the browser. To enable the optional Basic Pitch neural engine, create a separate CPython 3.10 environment on Linux:

```sh
python3.10 -m venv .venv-pitch
.venv-pitch/bin/pip install -r backend/requirements-pitch.txt
RESONANCE_ML_PYTHON="$PWD/.venv-pitch/bin/python" npm start
```

Open the studio at `http://127.0.0.1:8765`, wait for the neural engine to be ready, and explicitly select Neural before importing/recording. It sends resampled mono PCM to the local server; the worker uses an anonymous Linux RAM file. Original recording is retained in the browser. The model is optional, and the fast engine remains available when it is unavailable. Do not expose this development server or enable this worker behind a public proxy. Real voice accuracy and model installation across systems require validation. Basic Pitch currently returns editable pitch/start/duration/velocity; expressive pitch bends are not retained by our editor.
