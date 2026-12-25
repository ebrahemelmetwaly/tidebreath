# Tidebreath

**Steer a submarine with your breath.** Inhale to rise, exhale to sink.
No keyboard, no mouse, no controller — your chest is the joystick.

![A completed dive with live breathing, pulse, arterial trace and HRV](screenshots/live-all-signals-complete.png)

Tidebreath is a 90-second hands-free game built on the
[Presage SmartSpectra SDK](https://presagetech.com/docs/smartspectra-sdk).
It measures breathing from your webcam in real time: the chest breathing
trace steers the submarine, and your breathing rate decides how calm the
water is. Slow, steady breathing clears the current, earns bonus points,
and charges a sonar that fires itself — there is no button to press.
Fast breathing makes the water rough.

Pulse, the arterial pressure trace, and HRV join in live: a whale in
the background beats with your pulse, and the signal panel shows every
reading as it arrives. All four signals were verified live on the
development PC (pulse 83 bpm, HRV 33 ms, arterial trace live, in one
completed dive; pulse 71 bpm and HRV 59 ms in another). The game is
also fully playable on breathing alone if a machine cannot provision
the encrypted cardio model, by design (see *Troubleshooting*).

A 36-second demo clip is in [`demo/tidebreath-demo.mp4`](demo/tidebreath-demo.mp4).

## How to play

1. Sit back so your head, shoulders and chest are in view, with light in
   front of your face.
2. Tick the consent box, add your Presage API key (first run only), and
   press **Start with camera**.
3. Breathe normally during the 6-second calibration.
4. **Inhale** to rise, **exhale** to sink. Pass through glowing rings,
   collect pearls, avoid jellyfish. You have 90 seconds and 3 shields.
5. Keep your breathing slow (roughly 6–12 breaths/min) to charge the
   sonar; at 100% it fires automatically and clears jellyfish.

No camera or key handy? **Demo mode** simulates breathing: hold `Space`
(or press-and-hold the scene) to inhale, release to exhale. Demo mode is
clearly labelled and is not a live signal.

Accessibility options in the side panel: invert breath direction, high
contrast, and reduced motion. The whole game is playable hands-free,
which also makes it usable for players who cannot use a keyboard or mouse.

## Setup

Requirements: Node.js 20+, a webcam, and a free Presage API key from
[physiology.presagetech.com](https://physiology.presagetech.com/auth/login).

```bash
git clone https://github.com/ebrahemelmetwaly/tidebreath.git
cd tidebreath
npm install
npm start
```

On first run, click **API key**, paste your key, save, tick the consent
box, and press **Start with camera**. The key is stored only in the app's
local storage on your computer and can be replaced from the same button.

Run the game-logic tests (simulated breathing, no camera needed):

```bash
npm test
```

## How it works

- `main.js` — Electron main process: one context-isolated window, camera
  permission, the SDK's preload bridge
  (`@smartspectra/node-sdk/preload`), and `bindSmartSpectraIpc(window)`
  from `@smartspectra/node-sdk/main`.
- `src/sdk-entry.js` / `src/sdk.bundle.js` — the SDK renderer module
  (`@smartspectra/node-sdk/renderer`) pre-bundled for the isolated
  renderer, which cannot `require()` from `node_modules`. Regenerate
  after an SDK upgrade with:
  `npx esbuild src/sdk-entry.js --bundle --platform=browser --format=iife --outfile=src/sdk.bundle.js`
- `src/renderer.js` — UI, canvas scene, and signal wiring. It requests
  breathing + pulse + arterial trace + HRV, shapes the chest
  trace into a normalized lung level and inhale/exhale phase, and falls
  back to breathing-only if the richer bundle cannot start. If the live
  signal stalls mid-dive (error 14, low camera frame rate), a watchdog
  restarts the same bundle without ending the dive, and the breathing
  rate falls back to an estimate from the trace itself while the SDK
  rate is missing.
- `src/game-core.js` — pure game logic with no DOM or SDK imports:
  buoyancy physics, entities, scoring, shields, calm/sonar rules.
  `test/game-core.test.js` drives it with simulated breathing.
- `index.html` / `src/styles.css` — layout, consent, key entry, HUD,
  live signal panel with a breathing-trace sparkline.

Signal mapping, honestly stated:

| Live signal | In the game |
| --- | --- |
| Chest breathing trace (metric 0) | Lung level + inhale/exhale phase → submarine buoyancy |
| Breathing rate (metric 2) | Water calm/roughness, score bonus, sonar charging |
| Pulse rate (metric 15, when available) | Background whale heartbeat, live readout |
| Arterial pressure trace (metric 16, when available) | Live uncalibrated waveform in the signal panel |
| HRV RMSSD (metric 17, when available) | Live readout |

## Consent and data handling

- The camera starts only after you tick the consent box and press
  **Start with camera**, and it stops when the dive ends or you press Stop.
- Frames are measured **on this computer** by the SmartSpectra SDK.
  This app records nothing, uploads nothing, and has no backend.
- The SDK itself contacts Presage over HTTPS to validate your API key,
  count credits, and fetch its encrypted measurement model before a
  session. That is the SDK's documented behavior, not app telemetry.
- SDK telemetry is explicitly switched off (`enableTelemetry: false`).
- Stored locally, in the app's local storage only: your API key (so you
  don't paste it every run), your best score, and nothing else. No
  signals, video, or history are saved. Delete the app's user-data
  folder to remove all of it; the SDK may also keep its own device-key /
  model cache under the OS cache folder and technical logs in Temp.
- Readings are general-wellness estimates used to play a game. This is
  **not a medical device** and makes no diagnosis or treatment claims.

## Troubleshooting

- **Pulse/HRV stay `--` but breathing works.** On some Windows PCs the
  SDK's device-key pairing fails in the Windows crypto layer
  (`NCryptDecrypt failed: TPM 2.0 ...` in the SDK temp log), so its
  encrypted pulse/HRV model is never delivered and those bundles fail
  with error 8 before any reading. Breathing uses a locally-available
  model and still starts. Tidebreath detects this and continues on
  breathing alone instead of failing. Restarting the PC is worth one
  try. On the development PC the failure turned out to be per-profile:
  the original Windows user could never pair, but a fresh local Windows
  user on the same machine provisioned successfully and pulse, arterial
  trace, and HRV all measured live. Testing in a new local user (keep
  your original account) is a useful diagnostic. Do **not** clear your
  TPM for a game (it can break BitLocker and Windows Hello). If it
  persists in a fresh profile too, send the SDK temp log lines to
  Presage support.
- **Breathing rate looks wrong / validation hints.** Sit back so your
  chest and shoulders are visible, face the camera, and put a light in
  front of your face rather than behind you. The side panel shows the
  SDK's live framing hint.
- **Submarine moves the wrong way.** Tick **Invert breath** — trace
  direction can vary by camera and posture.
- **Frame rate low / signal restarts.** The SDK stops measuring when the
  camera frame rate stays too low (error 14); Tidebreath restarts the
  signal automatically, but brighter front light and closing heavy
  background apps help more.
- **SDK not found.** Run `npm install` first; Demo mode works without it.

## Credits

Built for the Presage SmartSpectra SDK Challenge: Round Two.
Signals by Presage SmartSpectra SDK 3.5.0. Everything else — game,
art, and code — was written for this entry. AI assistance was used
during development, as allowed by the challenge rules. The pre-bundled
module in `src/sdk.bundle.js` includes the SmartSpectra renderer SDK and
protobufjs, each under its own license.
