# Resonance Studio

Private development repository for a local-first AI music creator with an optional advanced MIDI workstation. Describe music, optionally add a reference recording, and generate audio using a separately installed local music model. Development builds are not production releases.

## Start here: simple music creator (v0.10 alpha.1)

The default page is now **Create**. Record or upload a 1-30 second reference, describe the music (for example, nostalgic solo grand piano with gentle rubato), and click **Create music**. The local ACE-Step model receives your description and the audio itself with balanced source influence. It does not receive a note-for-note MIDI transcription, forced BPM, key, instrument selection or fixed seed. Instrumental generation is the default, with a requested 30-second result; source-conditioned model behavior and output duration may vary. Polling is automatic. Listen and download the generated WAV. The previous successful result stays available in the current tab if a later generation fails. The original reference is not changed.

For natural-sounding music generation, first install and start a compatible **local ACE-Step 1.5** server with its free weights, then run `npm run create` from this folder and open http://127.0.0.1:8765. This command configures the local port 8001, or respects an existing explicit `RESONANCE_ACE_URL`; it never installs or downloads a model. The UI checks the local model list. A connected badge is not proof of successful generation. If unavailable, the button stays disabled and the setup panel explains why. There is no synthetic or MIDI fallback in Create. See [creator setup and acceptance](docs/creator-acceptance.md).

The old workspace is still available at http://127.0.0.1:8765/editor via **Advanced editor**. Its basic synth remains an approximate sketch tool, not a realistic instrument engine. Optional local SoundFont rendering is separate from generative audio. You do not need Basic Pitch, Demucs or a SoundFont to use Create.

Actual ACE-Step output quality, Mac hardware compatibility, and the new real browser workflow remain unverified. Do not interpret protocol fixtures as generated music.

## Zero-paid-resource policy

Resonance must remain usable without subscriptions, API credits, paid AI services, commercial sound packs, or rented compute. The default studio runs on your own device with Node.js and browser audio; no account, billing information, or remote inference service is required. Optional Basic Pitch, FluidSynth, Demucs and ACE-Step use locally installed software and model/sample files. Downloading dependencies and weights requires internet access and storage; inference uses your own hardware and electricity. Heavy models may be slow or unavailable on some machines. No hosted fallback, automatic paid provisioning, or paid API keys are implemented. A loopback ACE-Step server must itself be configured for local inference, not as a proxy to a metered service. Licenses for individual models, libraries and samples must be reviewed separately before redistribution; no commercial packs or weights are bundled.

Cloud preview is strictly optional and must only be deployed after confirming an actual zero-cost hosting allowance. The Docker/Railway configuration is not a deployment. Hosted GitHub Actions are now manual and require explicit confirmation that the selected run cannot incur charges; the app never depends on CI. Local validation is always available with `npm run qa`. On Linux, run `python3 test-support/pitch-worker-bridge.py` for the neural worker protocol (stub only), and use the real-model commands below when the free local model runtimes are installed. Do not interpret optional runtime skips as passing real inference tests.

## Run locally

Requires Node.js 20 or newer. The basic preview engine has no package dependencies.

```sh
npm run doctor
npm run qa
npm run start:local
```

The offline doctor checks the installed Node version, loopback binding, memory/CPU information, configured Python modules, local SoundFont and expected Demucs checkpoint filename. It does not download packages or weights, contact external services, expose tokens, or claim model inference works. Optional engine configuration is not proof of readiness; the runtime must perform its own checks.

Open `http://127.0.0.1:8765` for Create or `http://127.0.0.1:8765/editor` for the advanced editor. Microphone capture requires localhost or HTTPS. In the advanced editor, original audio can be downloaded separately. Note projects save JSON; MIDI export retains independent instrument programs. The simple creator sends reference audio to the local ACE-Step service only on generation.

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

Open the studio at `http://127.0.0.1:8765`. For humming and single-note melodies, use the default Fast melody option; for chords or polyphonic audio, wait for the neural engine and explicitly select Chords / polyphonic. The neural engine can add extra notes to monophonic recordings. It sends resampled mono PCM to the local server; the worker uses an anonymous Linux RAM file. Original recording is retained in the browser. The model is optional, and the fast engine remains available when it is unavailable. The worker keeps one loaded model in a separate process, reuses it for sequential requests and unloads after 60 seconds idle or server shutdown. Cancellation, timeout, invalid output or a crash terminates the process; the next request starts a fresh one. The updated protocol is locally tested; real warm inference timing is still to be measured. Do not expose this development server or enable this worker behind a public proxy. Real voice accuracy and model installation across systems require validation. Basic Pitch currently returns editable pitch/start/duration/velocity; expressive pitch bends are not retained by our editor.

### Composition workspace and full sessions (v0.6 alpha)

Version-3 note projects retain per-track volume, pan, mute and solo; v1/v2 projects migrate automatically. The arrangement overview selects tracks and the bar-shift buttons move a track by four beats without silently clipping notes. Chord, harmony, bass and seeded variation tools create independent tracks. Basic WAV export is now stereo with peak limiting; sampled WAV uses MIDI volume/pan controllers and native float rendering. Both exclude muted and zero-volume tracks and honor audible solo tracks. Basic and sampled sound and volume curves differ by engine.

Save full session (`.resonance`) to keep the most recent original recording alongside the arrangement in a bounded binary container with a CRC32 integrity check. CRC32 detects accidental corruption, not tampering; session files are not encrypted. Original audio is also separately downloadable. The undo/redo history is bounded by count and total distinct audio bytes. A session holds only the most recent recording, not a separate recording for every track. A notes-only JSON file clears the previous source on load; undo can restore it.

### One-click accompaniment and key suggestions (v0.9 alpha.4)

Select a melodic track containing notes. **Suggest key** proposes a major or natural minor key from duration-weighted pitch classes and simple tonic/cadence cues; ambiguous results are labeled and never change the melody. Choose a key and one of Cinematic, Pop, Ambient, House or Hip-hop, then click **Build accompaniment**. The deterministic local composer adds independent harmony, voice-led chord voicings, chord-root bass and style-dependent percussion. It does not require a model, a paid service or an internet connection. Existing notes, mixer settings and tracks remain unchanged. New tracks must fit the eight-track/4,000-note project limits; invalid or oversized requests fail atomically. An existing drum kit is retained. Solo settings may hide new tracks until disabled. Undo restores the previous arrangement. These are musical rules, not neural composition or unrestricted text-to-music generation.

### Opt-in local recovery

Enable **Automatically save editable notes** in Project / Local recovery. Each browser origin stores one atomic notes-only IndexedDB snapshot, coalescing writes while edits are made. It is off by default and requires explicit restore or deletion before a previous snapshot is replaced. **Restore notes and enable recovery** restores the project and re-enables recovery; Undo can restore the previous in-memory project. **Delete recovery snapshot** stops saving and removes the stored draft. Browser storage is not encrypted, may be evicted or disabled, and is intended for one tab in a private browser profile. A crash before an asynchronous write commits may lose the newest edits. Original audio, generated audio and separated stems are not included in recovery. Save full `.resonance` sessions and audio files separately for reliable portable backups.

### Standard MIDI import and editable drums (v0.7 alpha)

Import Standard MIDI format 0 or 1 with PPQ timing, a constant tempo of 40-240 BPM, and at most eight editable tracks and 4,000 notes. The importer supports running status, instrument programs, static volume/pan, sustain and standard GM percussion. It preserves track order, quantized MIDI timing, and note velocity; overlapping same-pitch notes may be merged by export. Unsupported expressive automation and non-4/4 meter produce warnings; variable tempo and SMPTE timing are rejected rather than silently changed. MIDI import replaces the current arrangement only after validation; save first or use Undo. It does not retain the source audio or all DAW-specific metadata.

Add one editable standard GM kit (47 pitches, MIDI channel 10) with a pop/rock, house or hip-hop pattern. Basic drum sounds are approximate synthesized previews; optional FluidSynth renders sampled percussion using the configured font. Existing fonts must contain bank 128, preset 0 as well as all 128 melodic programs. Drum patterns are bounded by the editor timeline. Other limitations remain: 60-second audio input, 120-second WAV export, no full-song generative audio engine, no public deployment.

### WAV rendering and export effects

Choose optional peak normalization, sub-bass low-cut, and edge fades; click **Render mix WAV** (honors mute and solo), or **Render active track WAV** (isolates the active track regardless of mute and solo, retaining volume and pan). Click the resulting **Save rendered WAV** link to download; it remains available for retries until another successful render or the page closes. The link represents the rendered snapshot, not live edits. Effects are export-only; note projects and MIDI are unchanged. Peak normalization targets -1 dBFS with a capped gain, not LUFS or true-peak mastering. The track export is not AI separation of a mixed audio recording.

### Non-destructive audio editing and advanced export effects (v0.9 alpha.5)

Open **Edit original audio** after recording or importing a melody, then inspect the waveform. Drag a region or enter precise start/end times, reverse it, apply gain (-24 to +12 dB), and add independent fades. Experimental duration and pitch controls use local WSOLA overlap-add and band-limited resampling: 50-200% duration and -12 to +12 semitones, with internal stretch bounded to 0.5-2x, an 80 ms minimum for transformed selections, and a maximum output of 60 seconds. Moderate edits work best; complex transients or polyphony can produce audible artifacts. The original recording and editable notes are not replaced. Save the rendered copy separately, or select **Edited recording copy** as the local ACE-Step cover/repaint source. Edited copies are in memory only and are discarded when the original recording changes. Full sessions still preserve the original recording, not these derived WAVs.

The mix/track WAV export now offers independent three-band EQ (180 Hz low shelf, 1.2 kHz bell, 6.5 kHz high shelf; +/-12 dB), linked peak-envelope compression (fixed -18 dBFS threshold, 2:1/4:1/8:1 ratios), cross-channel stereo delay (100/250/500 ms) and a simple damped room reverb. Each effect defaults to bypass; they apply to exports, not live playback or MIDI, and can be reset. Delay/reverb tails stop at the existing render boundary; use an edge fade if needed. Peak safety is not a true-peak limiter or loudness normalization. Processing is in a dedicated browser worker with a timeout and termination on cancellation. Stop cancels sampled rendering and worker processing; offline browser synthesis may need to finish before its cancelled result is discarded. A failed/cancelled new WAV render leaves the previous successful file available. No network access or new package dependencies are required for these edits.

Run `npm run qa:audio` for maximum-duration synthetic stereo checks (121-second master including render tail, 60-second edited output). Timings are specific to your hardware. The stress check intentionally allocates large but bounded buffers. Browser workflow and subjective listening validation remain outstanding for this milestone.

### Optional local song generation and source separation (v0.9 alpha)

Run your own compatible ACE-Step 1.5 server (see https://github.com/ace-step/ACE-Step-1.5/blob/main/docs/en/API.md) on a loopback port, then launch Resonance with `RESONANCE_ACE_URL=http://127.0.0.1:8001` and optionally `RESONANCE_ACE_TOKEN` (keep the token out of source control). Describe music, optionally provide lyrics, choose a 10/30/60-second duration, submit, and use Check generation to retrieve the result. The connector targets the documented `/release_task`, `/query_result` and `/v1/audio` endpoints. It supports one local job, and its current job can be recovered after a browser reload while the studio server remains running. It does not cancel upstream inference or guarantee tempo, key, or exact note preservation. The actual ACE-Step model has not been exercised in this environment. Protocol tests use an explicitly synthetic fixture. Generated WAVs are separate from note projects; save them or explicitly convert to active-track notes (Undo preserves the previous project). Polyphonic audio transcription is approximate.

The generation task menu also supports **Create from source melody** (ACE-Step cover) and **Regenerate a section** (repaint). Select an imported/recorded melody, a separate audio file, or the last generated result. Cover sources must be 1-30 seconds; repaint requires a 10-30 second source and a region of at least half a second within that source. Resonance converts audio in the browser to bounded stereo 44.1 kHz PCM16, then uploads it via the studio server to the configured loopback ACE-Step service as `src_audio` multipart data. The model can keep temporary files and outputs according to its own retention policy. Source influence, fixed seed, selected key, and optional neural planning are requests to the model; neural planning requires a configured compatible 5 Hz LM. Source-conditioned tasks do not use the LM planning toggle. Existing editable notes are not changed by generation itself. No native AI endpoints are exposed in cloud preview mode.

Run actual model acceptance tests after starting your trusted local ACE-Step runtime:

```sh
RESONANCE_TEST_ACE_URL=http://127.0.0.1:8001 node --test tests/generation.test.mjs
RESONANCE_TEST_ACE_URL=http://127.0.0.1:8001 RESONANCE_TEST_ACE_EDIT=1 node --test tests/generation-edit.test.mjs
```

Use the matching local API token via `RESONANCE_ACE_TOKEN` if required. These commands really submit model jobs, so use an idle, appropriately provisioned local server. The tests require valid, non-silent WAV output near the requested duration and report processing latency, peak, RMS and clipping; they do not establish musical quality, prompt adherence, source-note fidelity or exact repaint boundaries. Real Basic Pitch and Demucs CI tests report timing/quality diagnostics on labeled synthetic input. Human recordings and reference stems are still needed for perceptual and real-world benchmarks.


For four-way source separation, the initial Linux CPU runtime is Python 3.10 with matching torch/torchaudio 2.5.1 CPU wheels and `backend/requirements-separation.txt`. See https://github.com/facebookresearch/demucs/blob/main/README.md. Configure `RESONANCE_DEMUCS_PYTHON` with the executable path in that separate environment. The pinned official checkpoint is required. Prepare it explicitly with the configured local Python environment: `path/to/python backend/demucs_local.py prepare`. This free download requires internet and storage. The studio itself never calls the prepare command. Its probe checks the exact official checkpoint name and upstream SHA-256 prefix, then loads the single local model through Demucs `--repo`; separation also uses that local repository, not the remote model repository. A missing, ambiguous or corrupt checkpoint disables the engine. Restart the studio after preparing weights. Only use the trusted official checkpoint; the upstream short checksum prefix is an integrity check, not a complete supply-chain security audit. The browser resamples selected audio (up to 30 seconds) to stereo PCM16, sends it only to the local server, and previews four returned stems: vocals, drums, bass, other. The worker uses private temporary files and removes them in a finally block; a process or machine crash may leave temporary files. Stems are not exact isolated instruments and are not included automatically in saved note sessions. Convert individual melodic stems to active-track notes explicitly or download them. Previous Linux CI successfully ran the earlier model path and browser workflow. The new local-only lookup path has cache and protocol tests, but actual inference through it still needs a machine with the official weights. The current environment has no cached checkpoint. No model download was attempted in this cycle. Real-model checks remain available separately from protocol fixtures. Do not expose these local workers publicly.

### Protected browser-only preview

`RESONANCE_MODE=preview` requires `RESONANCE_PREVIEW_PASSWORD` (a random URL-safe secret of at least 32 characters) and `RESONANCE_PUBLIC_ORIGIN` (the exact public HTTPS origin, no trailing slash). Login is `studio` plus that password. Store the password only in the host's secret settings; terminate TLS at a trusted proxy, restrict network access and apply proxy-side rate limits. Dockerfile and railway.json are prepared, with `/healthz` for liveness; the preview deliberately disables all native processing endpoints and does not store user projects server-side. This is not multi-user production authentication or a deployed service. Local mode refuses non-loopback binds. Docker and Railway deployment have not been run. No actual cloud resources were created.

### Labeled AI transcription benchmarks

The benchmark suite compares the fast single-note DSP detector and the optional real Basic Pitch model using a deterministic vibrato/noise melody, polyphonic synthetic chord, and five labeled TimGM6mb SoundFont fixtures (piano, violin, flute, bass and a piano chord). It reports one-to-one pitch/onset precision, recall, F1, timing errors and elapsed processing time. Use the same hardware and fixture when comparing latency. The single-note engine is not a chord transcriber; use the neural mode for polyphonic input. No human voice recordings are included.

```sh
RESONANCE_TEST_ML_PYTHON=/path/to/pitch-env/bin/python RESONANCE_TEST_SOUNDFONT=/usr/share/sounds/sf2/TimGM6mb.sf2 node --test tests/model-benchmark.test.mjs
```

### Local verification commands

```sh
npm run doctor
npm run qa
python3 test-support/demucs-local-test.py
python3 test-support/pitch-worker-bridge.py
# If Playwright and a Chromium binary are already installed:
CHROMIUM_PATH=/path/to/chromium python3 tests/browser_smoke.py
```

The Python bridge and cache tests use explicit non-model fixtures. Local browser testing may be blocked by administrator policy. Hosted CI remains manual-only and must not be started if it can incur charges. See `docs/quality.md` for the current test counts and release gates.

### Expressive performance and processed audition (alpha.6)

Open **Performance tools** above the arrangement timeline. Choose an operation and apply it to the active track; Undo/Redo restores the preceding note data. Humanize applies bounded, seeded timing and velocity changes, preserving chord onsets and protecting consecutive same-pitch retriggers. Swing delays straight-grid eighth or sixteenth offbeats (dense/retrigger constraints can limit the requested amount). Soft quantize moves starts partially toward the current snap grid without changing lengths. Staccato shortens durations; legato fills short gaps (up to half a beat) only in a non-overlapping melodic track. Crescendo, decrescendo and beat accents shape velocities relative to the existing performance. All operations are ordinary editable notes and survive full-session save/reopen and standard MIDI export at MIDI tick/velocity precision. They are not continuous pitch-bend curves, automatic voice separation, or live control automation. They never edit the original recording. Settings are per-operation controls, not saved automation. Use a duplicate track for a non-destructive A/B comparison.

**Play** remains the direct basic or sampled preview without export effects. **Play processed mix** renders with the same shared mastering path as Render mix WAV, then tries to play the exact downloadable audio snapshot. If the browser disallows autoplay, use the visible rendered-audio player. Stop pauses the rendered mix and cancels pending processing. Settings are applied to a captured project snapshot; a changed composition/effect setting requires a new render. Rendered mix and stem length limits remain 120 seconds of notes plus the renderer's tail. Effects are not live, sample tails are not extended, and no cloud compute is required.


## v0.9.0-alpha.7: expressive curves, live audition and local launcher

Use **Track automation** to draw a lane with numeric points and its curve preview. Choose pitch (±2 semitones), expression (0–1, multiplied by static track volume), or absolute stereo pan (−1 to +1). Add/replace points, select and delete points, clear the lane, or insert a short pitch scoop at the selected note. The line interpolates between points and holds the last value. Points are limited to 128 per lane, stored at 480 ticks per beat. Pitch is channel-wide, so simultaneous notes bend together; drums support expression and pan only. Moving an entire track moves the curve; note-only edits leave its absolute timeline unchanged. Duplicate copies track mixer and automation. Undo/redo, JSON, full sessions and opted-in notes-only recovery retain the exact curves. Projects with curves use version 4; old versions 1–3 still load. Use the current build to open version 4. MIDI export encodes explicit bend range RPN, pitch-wheel, expression CC11 and pan CC10 messages, approximating continuous curves at 1/8 and 1/4 beat plus control points. MIDI re-import still warns about unsupported automation; keep the native project/session for editable round trips.

The **Expressive melody / humming (experimental)** transcription mode estimates fractional pitch from the same fast monophonic detector, preserves its exact discrete notes, and optionally creates a bounded pitch-bend lane. It is DSP, not a new trained model. It rejects unreliable or overly complex curves rather than fabricate them. New successful transcription replaces the active track's old pitch-bend lane (Undo restores it) but keeps its expression and pan. Use neural mode for chords. Real human voice and long expressive music are not yet quality-validated.

Enable **Apply live effects on Play** in the export effects panel before playback. The browser applies EQ, high-pass, dynamics compression, stereo delay and deterministic room convolution. Changing supported controls updates the active graph with short smoothing ramps. The graph disconnects on Stop and after a bounded release tail. Peak normalization and edge fades are offline only; the live graph has conservative input gain and a safety compressor, not a guaranteed hard limiter. The processed mix audition still uses the exact WAV export path, not the approximate live graph. Effects controls are session UI settings, not saved project presets.

The new offline launcher discovers only already-installed, known local components. It does not install packages, download weights, request accounts, call remote services or open a browser automatically. Existing explicit settings override discovery. The default is loopback-only. From the extracted source folder: 

```sh
npm run start:local
npm run start:local -- --diagnose
npm run start:local -- --port=8766 --no-auto-font
```

Optional flags `--soundfont=/path/to/file.sf2`, `--python=/path/to/python`, `--ml-python=/path/to/python`, `--demucs-python=/path/to/python` configure existing local files. Quote an entire flag if the path contains spaces. The launcher discovers the project's existing `.venv-pitch` (Linux) and `.venv-demucs` environments and common Linux SoundFont paths. It never treats a discovered runtime as verified inference. Native model setup, licensing, physical devices, Windows/macOS launch and actual ACE-Step generation remain release gates.

## v0.9.0-alpha.8: neural tuning and explicit local model acceptance

Select **Chords / polyphonic (local Basic Pitch)** to reveal neural transcription tuning. Balanced retains the upstream defaults. Cleaner uses a higher onset threshold (0.65), frame threshold (0.45) and minimum candidate duration (160 ms); Sensitive uses 0.35, 0.20 and 75 ms. These are experimental tuning presets, not validated accuracy improvements. Cleaner may omit quiet or short notes, while Sensitive may introduce extra notes. Set the inclusive lowest/highest MIDI note from 0 to 127 to constrain the candidate pitch range (60 is middle C). The decoder receives corresponding frequency bounds and the studio validates and filters the returned notes. The pitch range may be narrowed to a single note. The default unrestricted balanced request preserves the earlier decoder behavior.

Use **Re-transcribe original with current settings** to retry the retained recording on the active melodic track without re-uploading it or discarding its edited audio copy. A successful retry replaces editable notes and their pitch lane, and Undo restores the previous composition. Expression and pan remain. Cancel neural transcription while inference is pending; a shared model readiness check may finish in the background of the local server but the cancelled request does not keep its inference lock or send audio into prediction. New uploads retain the original even when transcription fails. The latest browser workflow is not yet validated.

The new strict local model-acceptance runner uses the launcher's discovery and existing configuration, never installs runtimes or downloads weights, and never starts hosted CI. Without a run flag it only reports configuration and blockers. A selected group passes only if **all** expected real tests execute successfully without skips; missing prerequisites are reported as blocked and yield a nonzero exit status on explicit runs. Groups execute sequentially. The complete neural benchmark also requires a configured GM SoundFont. The ACE-Step group requires an additional confirmation that the configured loopback server uses installed local models, not a paid or remote provider. This runner cannot independently certify the internals of an externally configured server. Prepare the required free runtimes/weights explicitly before executing the relevant tests.

```sh
npm run qa:models
npm run qa:models -- --run=sampled
npm run qa:models -- --run=neural
npm run qa:models -- --run=separation
npm run qa:models -- --run=generation --confirm-local-ace
npm run qa:models -- --run=all --confirm-local-ace
```

Real model acceptance tests use synthetic fixtures and sampled instruments; a pass is not proof of human-vocal accuracy or commercial music quality. To inspect detailed metrics, run the individual test files as described above. No new dependency, paid service, automatic model download or hosted workflow is required.


The strict generation acceptance group now includes four actual model tests (text, cover, repaint, and the simple creator reference workflow). Configure `RESONANCE_ACE_URL` explicitly before `npm run qa:models -- --run=generation --confirm-local-ace`; the separate `npm run create` command does not export its configuration to another shell.
