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
