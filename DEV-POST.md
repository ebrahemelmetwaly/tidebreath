*This is a submission for the [Presage SmartSpectra SDK Challenge: Round Two](https://dev.to/challenges/presage-2026-12-09)*

## What I Built

**Tidebreath** is a 90-second hands-free game where your chest is the
joystick. A little submarine dives through glowing rings, collects
pearls, and dodges jellyfish — and the only control is your real
breathing, measured live from your webcam by the SmartSpectra SDK.

- **Inhale** and the submarine rises. **Exhale** and it sinks.
- Breathe slowly and steadily (about 6–12 breaths/min) and the water
  clears, your score multiplier grows, and a sonar charges up and fires
  itself to clear jellyfish. There is no button to press, ever.
- Breathe fast and the current turns rough and the screen starts to shake.
- Your pulse drives a whale heartbeat in the background, and the side
  panel shows pulse, HRV, and the live arterial pressure trace while
  you play. All four signals — breathing, pulse, arterial trace, HRV —
  were verified live in completed dives on my PC.

It is designed to be playable by anyone who can breathe in front of a
camera, including players who cannot use a keyboard or mouse, and slow,
steady breathing is the whole skill of the game. No medical claims
anywhere: it is a game, and the readings are used to steer a submarine.

![Tidebreath home screen](https://raw.githubusercontent.com/ebrahemelmetwaly/tidebreath/main/screenshots/home.png)

## Demo

**36-second demo video (live signals, no cuts to fake data):**
https://github.com/ebrahemelmetwaly/tidebreath/blob/main/demo/tidebreath-demo.mp4

It was recorded in one sitting on my PC with the camera on: you can see
the webcam preview, the live breathing rate and inhale/exhale phase, the
pulse and HRV readouts, the arterial trace waveform, and the submarine
rising and sinking as the breath trace moves. The end screen names
exactly which live signals drove that dive.

![A completed dive with breathing, pulse, arterial trace and HRV live](https://raw.githubusercontent.com/ebrahemelmetwaly/tidebreath/main/screenshots/live-all-signals-complete.png)

## Code

**Repository:** https://github.com/ebrahemelmetwaly/tidebreath

Setup (Node 20+, a webcam, and a free Presage API key):

```bash
git clone https://github.com/ebrahemelmetwaly/tidebreath.git
cd tidebreath
npm install
npm start
```

Paste your API key once with the **API key** button, tick the consent
box, press **Start with camera**, sit back so your chest is in view, and
breathe. Game-logic tests run with `npm test` (simulated breathing, no
camera needed).

**For judges:** there is no account or login in the app. Use your own
free Presage API key from [physiology.presagetech.com](https://physiology.presagetech.com/auth/register),
or press **Demo mode** to try the game with no key and no camera — Demo
mode is clearly labelled and never presented as a live signal.

## How It Responds to Human Signals

Everything on screen is driven by live SmartSpectra signals:

| Signal | What it does in the game |
| --- | --- |
| Chest breathing trace | Normalized into lung level + inhale/exhale phase; that is the submarine's buoyancy |
| Breathing rate | Water calm vs. roughness, score bonus, sonar charging |
| Pulse rate (when available) | Background whale heartbeat + live readout |
| Arterial pressure trace (when available) | Live uncalibrated waveform in the signal panel |
| HRV RMSSD (when available) | Live readout |

Verified on my own PC: one full live dive scored 2,235 with 10 rings
hit, sonar fired 6 times, average breathing 9.8/min and calm water for
100% of the dive. Completed dives with every signal live scored 1,660
(pulse 83 bpm, HRV 33 ms, arterial trace live) and 941 (pulse 71 bpm,
HRV 59 ms). The end screen names exactly which live signals drove
each dive, so nothing is ever dressed up as measured when it was not.

The side panel shows the live breathing rate, phase, pulse, HRV, and a
breathing-trace sparkline while you play, so you can see the signal
driving the submarine in real time. A 6-second calibration learns your
trace range before each dive, and an "Invert breath" toggle covers
cameras and postures where the trace direction flips.

There is also a clearly-labelled **Demo mode** (hold Space to inhale)
so anyone can try the game without a camera or API key.

## Prize Categories

- Best Game or Interactive Experience
- Best Accessibility or Wellbeing Use

## Consent and Data Handling

- The camera starts only after an explicit consent checkbox and a
  **Start with camera** click, and it stops when the dive ends.
- Frames are measured **on-device** by the SmartSpectra SDK. The app
  records nothing, uploads nothing, and has no backend or accounts.
- The SDK contacts Presage over HTTPS to validate the API key, count
  credits, and fetch its encrypted measurement model. SDK telemetry is
  explicitly off (`enableTelemetry: false`).
- Stored locally only: the player's API key (replaceable in-app), best
  score, and settings. No signals, video, or history are saved. The SDK
  may keep its own device-key/model cache and technical logs in OS
  folders, as documented in the README.
- Readings are general-wellness estimates for gameplay — not diagnosis,
  treatment, or medical decision-making. Tidebreath is not a medical
  device.

## Tech and the Hard Part

Electron + `@smartspectra/node-sdk` 3.5.0, vanilla JS and Canvas, no
game engine. Game rules live in a pure, DOM-free core module with tests
that drive it using simulated breathing (`npm test`).

The hard part was not the game — it was a real SDK failure mode. On my
Windows PC, every bundle containing pulse/HRV died with error 8 before
a single reading, while breathing worked. The SDK's temp log finally
said why:

```
Device key provisioning did not complete; continuing with locally-available models.
Remote EMD model delivery is unavailable this session:
NCryptDecrypt failed: TPM 2.0: Value is out of range or is not correct
for the context. (-2144862076)
```

The encrypted pulse/HRV model is delivered only after device pairing,
and pairing failed in the Windows NCrypt/TPM layer for my original
Windows user profile. Breathing uses a locally-available model, so it
started. Admin launch and a clean restart changed nothing. The fix that
finally proved the diagnosis: a fresh local Windows user on the same PC
provisioned a new device key without trouble, and pulse, arterial trace,
and HRV all measured live there. The corruption was per-profile, not
per-device — and no, I did not clear the TPM.

Tidebreath is built around that reality: it tries breathing + pulse +
arterial trace + HRV first, and if that bundle cannot start, it
degrades to breathing alone and tells the player exactly that — the
full game still works. Cardio signals are enhancements, never a single
point of failure. I would rather ship a game that always dives than one
that only works on lucky hardware.

Two more field repairs from real play: the SDK renderer needs its
preload bridge inside a context-isolated Electron window (so the
renderer module ships pre-bundled), and when a low camera frame rate
stops the SDK mid-dive (error 14), a watchdog restarts the signal
without ending the dive.

## What's Next

- A second depth zone unlocked by sustained calm breathing
- Optional face-expression bonus (smile to release a bubble shield)
- A daily "one calm dive" streak

Thanks to Presage for the SDK and the challenge. Slow breath in… and
dive.
