# Simple creator: local setup and musical acceptance

The first goal is the simplest real test: a short hummed idea becomes a natural, expressive instrumental interpretation of your prompt. This is not voice-to-MIDI or a sampled ringtone preview. Keep the advanced editor out of this test. The local creator requires Node.js and a compatible local ACE-Step API server. No other AI engine, SoundFont, paid account, API credits, or hosted compute is required.

## One-time model setup on Apple Silicon

Before installing, check the Mac's chip, unified memory, macOS version and free disk space (no serial number needed):

```sh
sysctl -n machdep.cpu.brand_string hw.memsize
sw_vers -productVersion
df -h "$HOME"
```

Use the official ACE-Step 1.5 [repository](https://github.com/ace-step/ACE-Step-1.5) and [installation guide](https://github.com/ace-step/ACE-Step-1.5/blob/main/docs/en/INSTALL.md). It provides a macOS Apple Silicon API launcher with MLX support, `start_api_server_macos.sh`, and the normal local API on port 8001. Choose the standard small/turbo model and memory-appropriate settings rather than a large XL model. Optional LM planning is not needed for the simple creator's cover task. Actual support and speed depend on OS, hardware, free memory and the upstream version; we have not tested this Mac. Review the upstream install script and model/dependency licenses before running or redistributing. Install only official free packages and weights; initial model downloads may be large and require user consent. Do not enable public sharing, hosted inference, or a paid proxy. No automatic installation script is bundled.

After the separately installed ACE-Step local API has started, open a terminal in the extracted Resonance folder and run:

```sh
npm run create
```

Open http://127.0.0.1:8765. The top of the output pane should say `Local model connected` if the API lists a default model. This checks connectivity, not inference. If it reports a missing model, finish local ACE-Step setup and click Check local model. If you used a different port, set `RESONANCE_ACE_URL` to its numeric loopback HTTP address. A local API token, if configured, must be passed privately through the environment; never paste it in an issue or screenshot. The launcher does not download anything.

## First listening test

1. Record or upload 5-15 seconds of your own clear humming, with no background music. The supported reference range is 1-30 seconds.
2. Enter: `Nostalgic solo acoustic grand piano, gentle rubato, delicate dynamics, warm intimate room ambience, a tender melodic arc`.
3. Click Create music. The app polls automatically. Depending on local hardware, this may take a while. Listen and download the actual result. Do not assess the old basic synth or MIDI preview.
4. Keep the same reference and try a second prompt: `Warm cinematic acoustic strings with soft piano, a nostalgic melody, expressive phrasing, natural room sound`. Then try the piano prompt without a reference as a comparison.

## Release acceptance criteria (not yet passed)

- The reference has a recognizable musical influence but need not be copied exactly; the output should creatively reinterpret the phrase. The desired instrumental timbre and mood should be recognizably different when the prompt changes.
- The piano output should sound acoustic rather than like a bare synthesized tone. Listen for natural dynamics, phrasing, decays, convincing timbre, and any unexpected vocals or ringing artifacts.
- Listen on headphones for noise, clipping, distortion, abrupt transitions, or unnatural stereo balance. The generated mix is the model's output, not a guaranteed professional mastering result. Preserve the exact returned WAV for comparison.
- Check the original reference still plays; verify the download opens in a normal audio player and matches what is heard in Create. Repeat with text-only generation, another reference, and a failed/unavailable model.
- Rate each run from 1-5 on reference influence, prompt adherence, instrument realism, musical expression and overall mix. Record the model version, device, generation time and any failure. Require actual listening; a successful API response or nonzero waveform does not prove sound quality.

Use only your own or licensed reference recordings. Results are local audio files; save them before closing the tab. Generation does not preserve an exact note sequence or guarantee professional quality. A new successful generation replaces the in-tab result; only the current server job is recoverable after reload. Upstream inference cannot yet be cancelled by the app. The model server may retain temporary/output files, according to its own settings.

## Developer validation (optional)

With the local model running, from Resonance's folder:

```sh
RESONANCE_ACE_URL=http://127.0.0.1:8001 npm run qa:models -- --run=generation --confirm-local-ace
```

This runs four required actual model tests in sequence, including the simple creator's reference request. It does not install or download weights. The synthetic fixtures and objective audio checks are not the subjective musical acceptance above. The tests are currently skipped without a configured model. For the browser workflow, `python tests/creator_browser.py` uses an explicitly synthetic protocol fixture, not the real model. Hosted CI remains manual/no-charge-gated.
