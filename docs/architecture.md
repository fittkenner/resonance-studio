# Resonance Studio architecture (v0.9 alpha.5)

## Local-first design

The default Node.js server binds to loopback. The browser owns the editable note project, original recording, history, generated audio previews and export actions. Audio capture and fast monophonic DSP transcription can run in the browser without a model or account. Projects support independent tracks, General MIDI instruments, mixer controls, rule-based accompaniment and bounded MIDI/WAV export. Notes-only JSON, full sessions with the latest original recording, and explicitly enabled local IndexedDB recovery serve different retention needs. Recovery is not an audio backup.

The source editor keeps the original audio immutable and creates a separate in-memory waveform selection and edited WAV snapshot. A worker performs bounded trim/reverse/gain/fades and experimental WSOLA time-stretch/pitch-shift processing. The same snapshot can be used as a local ACE-Step input. WAV mix/stem exports use a separate worker for stereo-linked EQ/dynamics/space and sample-peak protection; effects are offline, not project automation or live effects. The note project and original session format are unchanged.

## Optional local engines

- Basic Pitch: bounded Linux subprocess, reused across sequential requests with idle shutdown; actual warm inference validation remains pending.
- FluidSynth: renders validated MIDI using a separately installed General MIDI SoundFont.
- Demucs: explicit model preparation followed by validated local checkpoint lookup and CPU separation. No automatic download in studio inference.
- ACE-Step: configured loopback HTTP adapter for text, cover and repaint jobs. Actual generation quality and compatibility with the chosen local runtime remain unverified.

Native endpoints validate bounded inputs and same-origin/loopback requests and limit concurrent operations. Protected cloud preview disables native processing. No paid API, hosted fallback, subscription, automatic provisioning or remote inference is required. Optional third-party model/sample assets are not distributed.

## Release gates

Local automated tests, full browser regression, actual model inference on supported hardware, human voice and reference-stem benchmarks, audio fidelity and performance, physical microphone and OS/browser compatibility, accessibility, security and dependency/model/sample licensing review. Public or multi-user deployment is out of scope until authentication, isolation and rate limits are independently validated; any hosting must be confirmed zero-cost. This is not a production release. See `docs/quality.md` for actual results.

## Expressive note transformations and processed audition (alpha.6)

`studio/performance.mjs` performs bounded pure note transformations with seedable randomness, chord-aligned timing and conservative consecutive retrigger constraints. No new project version or expressive MIDI channel data is introduced: note start, duration and velocity are the canonical persisted values. Polyphonic legato is deliberately rejected because independent voice assignment is not known. Soft quantization changes onsets only; all operations remain undoable. Continuous pitch curves, per-track live effects and control automation are not implemented.

`studio/mix-render.mjs` validates and snapshots the project/effects, enforces the audible timeline bound, calls either basic offline synthesis or optional local native FluidSynth rendering, and transfers an owned audio buffer to the mastering worker. It checks cancellation before/after both asynchronous stages. The same orchestrator serves full mix export, isolated stem export, and processed audition; a successful audition plays the same Blob offered for download. Direct preview remains unchanged. The offline basic rendering phase cannot be interrupted immediately but a canceled result is discarded. Browser playback permissions may require explicit user action. Rendered outputs are not project assets. No paid services or new dependencies.


## Track-wide expression and live preview (alpha.7)

Version 4 arrangement projects preserve bounded pitch, expression and pan lanes. The validator rejects unsupported versions, invalid points, unordered tick collisions, out-of-range values and pitch automation on percussion. The exact project data is shared by session/recovery, MIDI export and sampled rendering. Browser oscillators interpolate the pitch in cents on each active note, and track gain/panner interpolate expression and pan. MIDI export samples controller lanes at bounded tick intervals, preserves knots, explicitly configures a ±2 semitone channel bend range and emits control data before note-on. FluidSynth consumes that generated MIDI. This is ordinary channel-level automation, not MPE/per-note bends; import does not reconstruct automation. All prior project versions are still readable.

Fractional autocorrelation pitch estimates use the same analyzed frames as fast note segmentation. The optional expressive mode keeps notes identical and maps usable deviations into a pitch curve, with resets at note boundaries. It greedily compresses to at most 128 points with an explicit error budget, or retains only notes if the curve cannot be represented. No new inference model, package or network service.

The optional browser live audition graph owns its Web Audio filter, compressor, delay/feedback, convolution and safety nodes. It smooths parameter changes, caps feedback below unity and releases the graph on stop or after a bounded tail. The offline master remains the reference export; live effects are not identical and peak protection is not an absolute guarantee. The local launcher binds only a validated loopback address, discovers existing known paths, and refuses protected preview mode. It downloads nothing. Native engine probes remain responsible for readiness.

## Neural tuning and explicit local acceptance (alpha.8)

The neural endpoint validates three fixed profile names and inclusive integer MIDI range bounds from request headers, before model readiness or prediction. Balanced/full-range requests retain the legacy WAV frame. Other requests use a bounded seven-byte `RNP1` metadata prefix followed by unchanged PCM. The warmed Python worker validates the profile and range on every frame, creates fresh decoder keyword arguments and supplies the Basic Pitch sensitivity/frequency controls without reloading weights. The adapter validates all model events before enforcing the exact requested note range. No request can inherit another request's profile. The default has not been changed. Cleaner/Sensitive are experimental; actual inference benchmarks are required before assigning quality claims.

The browser exposes neural tuning only in the neural mode; the retry path preserves the retained original and edited copy, checkpoints successful note replacements, and supports cancellation during the neural HTTP request. `waitForReady` decouples request cancellation from shared native readiness probes, allowing the per-engine request lock to be released before a probe settles. A shared probe can finish loading without audio. This does not make native initialization instantly interruptible. The updated UI requires browser regression.

`tools/model-qa.mjs` builds a sequential local acceptance plan from launcher/doctor configuration. It requires explicit execution, strips stale test-only environment overrides, requires confirmation of locally installed ACE-Step inference, and reports only counts/status (not environment values or tokens). It checks exact required test counts, zero skips/cancellations/failures, and process exit status. A configured engine is not a verified engine. The runner does not install anything, start an external service, download weights, or invoke hosted Actions. Real human-quality, hardware and security gates remain independent of this test runner.


## Creation-first interface (v0.10 alpha.1)

`/` now serves an independent creator UI; `/editor` serves the prior workstation with its original controls and project format. The simple creator has optional recorded/uploaded audio, a description, a create action and an output player/download. It performs bounded browser audio decoding, checks for silence, and prepares 44.1 kHz stereo PCM for the existing loopback adapter. A reference chooses `cover` and balanced `audio_cover_strength=0.5`; no reference chooses `text2music`. Both request instrumental music with `[Instrumental]`, one result, WAV, and 30 seconds. Tempo/key/seed/instruments are not forced. The model may produce different duration and interpretation; fidelity and sound realism require actual local inference/listening. No MIDI conversion or oscillator fallback is invoked in Create.

`/api/creation/engine` is a same-origin loopback-only read-only probe of the configured ACE-Step `/v1/models` endpoint with a bounded response, five-second timeout and coalesced requests. It distinguishes unconfigured, unreachable, connected without a listed default, and a listed model. It does not initialize/download models or certify actual inference. The existing advanced generation API remains compatible; BPM is optional when not provided, and invalid explicit values remain rejected. The adapter rejects malformed or silent generated WAV. The browser polls serially, recovers the current server job on reload, and retains prior downloaded audio in the current tab on failure. Upstream cancellation is not implemented. No new external dependency, paid resource or remote fallback. Cloud preview cannot probe or use native generation.

`npm run create` explicitly selects the local ACE-Step API endpoint, while `npm run start:local` retains prior local configuration behavior. The actual optional model acceptance test uses a synthetic voice-like reference and the same prompt-only creator request. See the separate subjective listening acceptance guide; protocol/PCM checks cannot establish professional music quality.
