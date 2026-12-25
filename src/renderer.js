'use strict';
/* Tidebreath renderer: UI, canvas scene, and SmartSpectra signal wiring.
   Game rules live in game-core.js. This file turns live breathing into the
   {phase, level, rate} input the core expects, and draws the result. */

const core = window.TidebreathCore;
const $ = (id) => document.getElementById(id);
const els = {
    stage: $('stage'), banner: $('banner'),
    panelHome: $('panelHome'), panelKey: $('panelKey'), panelHow: $('panelHow'), panelEnd: $('panelEnd'),
    consentBox: $('consentBox'), btnStart: $('btnStart'), btnDemo: $('btnDemo'),
    btnKey: $('btnKey'), btnHow: $('btnHow'), homeStatus: $('homeStatus'),
    keyInput: $('keyInput'), btnKeySave: $('btnKeySave'), btnKeyCancel: $('btnKeyCancel'),
    btnHowBack: $('btnHowBack'), btnAgain: $('btnAgain'), btnHome: $('btnHome'), btnStop: $('btnStop'),
    endTitle: $('endTitle'), endStats: $('endStats'),
    hudScore: $('hudScore'), hudTime: $('hudTime'), hudShields: $('hudShields'),
    hudCombo: $('hudCombo'), sonarFill: $('sonarFill'),
    preview: $('preview'), previewLabel: $('previewLabel'),
    sigRate: $('sigRate'), sigPhase: $('sigPhase'), sigPulse: $('sigPulse'), sigHrv: $('sigHrv'), sigArt: $('sigArt'), artTrace: $('artTrace'),
    trace: $('trace'), signalStatus: $('signalStatus'), bestScore: $('bestScore'),
    optInvert: $('optInvert'), optContrast: $('optContrast'), optMotion: $('optMotion'),
};
const ctx = els.stage.getContext('2d');
const traceCtx = els.trace.getContext('2d');
const artCtx = els.artTrace.getContext('2d');
const KEY_STORAGE = 'tidebreath_presage_key';
const BEST_STORAGE = 'tidebreath_best_score';

const app = {
    mode: 'home', // home | calibrating | countdown | playing | ended
    source: null, // camera | demo
    game: core.createGame({ seed: 42 }),
    modeTimer: 0,
    lastFrame: performance.now(),
    hudTimer: 0,
    popups: [],
    sonarFx: 0,
    stingFx: 0,
    demoHeld: false,
    demoLevel: 0.4,
    demoRate: 9,
    demoLastCycle: 0,
    demoWasHigh: false,
    sdk: null,
    stream: null,
    sdkPackets: 0,
    bundleIndex: 0,
    restarting: false,
    lastRestartAt: 0,
    apiKey: localStorage.getItem(KEY_STORAGE) || '',
};

const signal = {
    rate: 0, pulse: 0, hrv: 0,
    level: 0.5, phase: 0,
    traceMin: null, traceMax: null, prevLevel: 0.5, prevTraceAt: 0,
    hasTrace: false, hasPulse: false, hasHrv: false, hasArterial: false, arterial: [],
    estRate: 0, estArmed: true, estLastPeakAt: 0, estPhaseArmed: false, estLastOnsetAt: 0,
    validation: null, lastPacketAt: 0,
    history: [], // {t, level} for the sparkline
};

els.bestScore.textContent = localStorage.getItem(BEST_STORAGE) || '0';
els.optContrast.addEventListener('change', () => document.body.classList.toggle('contrast', els.optContrast.checked));

function setStatus(text) { els.signalStatus.textContent = text; }
function setHomeStatus(text) { els.homeStatus.textContent = text; }
function showPanel(panel) {
    [els.panelHome, els.panelKey, els.panelHow, els.panelEnd].forEach((p) => p.classList.toggle('hidden', p !== panel));
}
function banner(text) {
    if (!text) { els.banner.classList.add('hidden'); return; }
    els.banner.textContent = text;
    els.banner.classList.remove('hidden');
}

els.consentBox.addEventListener('change', () => { els.btnStart.disabled = !els.consentBox.checked; });
els.btnKey.addEventListener('click', () => { els.keyInput.value = ''; showPanel(els.panelKey); els.keyInput.focus(); });
els.btnKeyCancel.addEventListener('click', () => showPanel(els.panelHome));
els.btnKeySave.addEventListener('click', () => {
    const value = els.keyInput.value.trim();
    if (!value) { setHomeStatus('Paste a key first, or use Demo mode.'); return; }
    app.apiKey = value;
    localStorage.setItem(KEY_STORAGE, value);
    showPanel(els.panelHome);
    setHomeStatus('Key saved on this computer. Press Start with camera when ready.');
});
els.btnHow.addEventListener('click', () => showPanel(els.panelHow));
els.btnHowBack.addEventListener('click', () => showPanel(els.panelHome));
els.btnHome.addEventListener('click', () => { stopSession(); showPanel(els.panelHome); });
els.btnAgain.addEventListener('click', () => {
    if (app.source === 'demo') startDemo();
    else startCamera();
});
els.btnDemo.addEventListener('click', startDemo);
els.btnStart.addEventListener('click', startCamera);
els.btnStop.addEventListener('click', () => { stopSession(); showPanel(els.panelHome); banner(null); });

window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && app.source === 'demo') { app.demoHeld = true; e.preventDefault(); }
});
window.addEventListener('keyup', (e) => { if (e.code === 'Space') app.demoHeld = false; });
els.stage.addEventListener('pointerdown', () => { if (app.source === 'demo') app.demoHeld = true; });
window.addEventListener('pointerup', () => { app.demoHeld = false; });

// ---------- breath signal shaping ----------

function pushTraceValue(value, now) {
    if (signal.traceMin === null) { signal.traceMin = value; signal.traceMax = value; }
    // Rolling range with slow decay, so calibration keeps adapting.
    signal.traceMin = Math.min(signal.traceMin + Math.abs(value - signal.traceMin) * 0.002, value);
    signal.traceMax = Math.max(signal.traceMax - Math.abs(signal.traceMax - value) * 0.002, value);
    const span = Math.max(1e-6, signal.traceMax - signal.traceMin);
    let level = core.clamp((value - signal.traceMin) / span, 0, 1);
    if (els.optInvert.checked) level = 1 - level;
    const dt = signal.prevTraceAt ? Math.max(0.01, (now - signal.prevTraceAt) / 1000) : 0.033;
    const rawPhase = core.clamp((level - signal.prevLevel) / dt / 0.30, -1, 1);
    signal.phase += (rawPhase - signal.phase) * 0.35;
    signal.prevLevel = level;
    signal.level = level;
    // Fallback breathing-rate estimate from the trace itself: time between
    // lung-full crossings. Used only while the SDK rate is missing.
    if (level < 0.45) signal.estArmed = true;
    if (signal.estArmed && level > 0.58) {
        signal.estArmed = false;
        if (signal.estLastPeakAt) {
            const period = (now - signal.estLastPeakAt) / 1000;
            if (period > 2.5 && period < 15) {
                const instant = 60 / period;
                signal.estRate = signal.estRate ? signal.estRate * 0.6 + instant * 0.4 : instant;
            }
        }
        signal.estLastPeakAt = now;
    }
    // Second estimator: inhale onsets from the phase sign. Survives low
    // frame rates where the level range compresses and peaks flatten.
    if (signal.phase < -0.25) signal.estPhaseArmed = true;
    if (signal.estPhaseArmed && signal.phase > 0.25) {
        signal.estPhaseArmed = false;
        if (signal.estLastOnsetAt) {
            const period = (now - signal.estLastOnsetAt) / 1000;
            if (period > 2.5 && period < 15) {
                const instant = 60 / period;
                signal.estRate = signal.estRate ? signal.estRate * 0.6 + instant * 0.4 : instant;
            }
        }
        signal.estLastOnsetAt = now;
    }
    signal.prevTraceAt = now;
    signal.hasTrace = true;
}

function currentInput(now) {
    if (app.source === 'demo') {
        return { phase: app.demoPhase || 0, level: app.demoLevel, rate: app.demoRate };
    }
    if (signal.hasTrace) {
        const age = performance.now() - signal.prevTraceAt;
        const phase = age > 1500 ? 0 : signal.phase;
        return { phase, level: signal.level, rate: signal.rate || signal.estRate };
    }
    // Fallback: rate is live but no trace arrived. Synthesize phase from the
    // measured rate so the submarine still moves with your breathing pace.
    const rate = signal.rate || 10;
    const t = now / 1000;
    const wave = Math.sin(t * (rate / 60) * Math.PI * 2);
    return { phase: wave, level: (wave + 1) / 2, rate: signal.rate };
}

function updateDemo(dt, now) {
    const before = app.demoLevel;
    if (app.demoHeld) app.demoLevel = Math.min(1, app.demoLevel + dt * 0.30);
    else app.demoLevel = Math.max(0, app.demoLevel - dt * 0.20);
    app.demoPhase = core.clamp((app.demoLevel - before) / Math.max(dt, 0.001) / 0.30, -1, 1);
    const high = app.demoLevel > 0.75;
    if (high && !app.demoWasHigh) {
        if (app.demoLastCycle) {
            const period = (now - app.demoLastCycle) / 1000;
            if (period > 2 && period < 20) app.demoRate = Math.round(60 / period);
        }
        app.demoLastCycle = now;
    }
    app.demoWasHigh = high;
    signal.level = app.demoLevel;
    signal.phase = app.demoPhase;
    signal.rate = app.demoRate;
}

// ---------- SmartSpectra wiring ----------

function loadSdk() {
    // Context-isolated renderer: the SDK arrives as a prebuilt browser
    // bundle (src/sdk.bundle.js) talking to the preload bridge.
    if (window.TidebreathSdk) return window.TidebreathSdk;
    if (typeof require === 'undefined') return null;
    try {
        const renderer = require('@smartspectra/node-sdk/renderer');
        const messages = require('@smartspectra/node-sdk/messages');
        return { ...renderer, decodeMetrics: messages.decodeMetrics };
    } catch (error) {
        return null;
    }
}

const VALIDATION_HINTS = {
    0: 'Signal looks good.',
    1: 'No face found — face the camera.',
    2: 'One person at a time, please.',
    3: 'Centre yourself in the frame.',
    5: 'Too dark — put a light in front of your face.',
    6: 'Too bright behind you — turn toward the light.',
    7: 'Move back so your chest and shoulders are visible.',
    11: 'Frame rate low — brighter light helps the camera.',
    12: 'Sit still for a moment.',
    13: 'Move back a little.',
    14: 'Move a little closer.',
    15: 'Face too high — lower the camera or sit up.',
    16: 'Face too low — raise the camera.',
    17: 'Look straight at the camera.',
};

function handleMetrics(sdkLib, buffer) {
    let metrics;
    try { metrics = sdkLib.decodeMetrics(buffer); } catch (error) { return; }
    if (!metrics) return;
    app.sdkPackets += 1;
    signal.lastPacketAt = performance.now();
    const breathing = metrics.breathing || {};
    const rate = breathing.rate && breathing.rate[breathing.rate.length - 1];
    if (rate && rate.value > 0 && rate.confidence > 0) signal.rate = rate.value;
    const trace = breathing.upperTrace && breathing.upperTrace[breathing.upperTrace.length - 1];
    if (trace && typeof trace.value === 'number') pushTraceValue(trace.value, performance.now());
    const cardio = metrics.cardio || {};
    const pulse = cardio.pulseRate && cardio.pulseRate[cardio.pulseRate.length - 1];
    if (pulse && pulse.value > 0) { signal.pulse = pulse.value; signal.hasPulse = true; }
    const hrv = cardio.hrv && cardio.hrv[cardio.hrv.length - 1];
    if (hrv && hrv.rmssd > 0) { signal.hrv = hrv.rmssd; signal.hasHrv = true; }
    const art = cardio.arterialPressureTrace;
    if (Array.isArray(art) && art.length) {
        for (const m of art) {
            if (m && typeof m.value === 'number') signal.arterial.push(m.value);
        }
        while (signal.arterial.length > 300) signal.arterial.shift();
        if (signal.arterial.length > 4) signal.hasArterial = true;
    }
}

async function teardownSdk() {
    const sdk = app.sdk;
    app.sdk = null;
    if (sdk) {
        try { await sdk.stop(); } catch (error) { /* already stopped */ }
        try { sdk.destroy(); } catch (error) { /* ignore */ }
    }
}

function stopCamera() {
    if (app.stream) app.stream.getTracks().forEach((t) => t.stop());
    app.stream = null;
    els.preview.srcObject = null;
    els.previewLabel.textContent = 'camera off';
}

async function stopSession() {
    app.mode = 'home';
    app.source = null;
    els.btnStop.disabled = true;
    await teardownSdk();
    stopCamera();
    setStatus('Stopped. Camera is off.');
}

// Try the richest bundle first (breathing + pulse + arterial trace + HRV),
// then breathing alone. On some Windows PCs the encrypted pulse/HRV model
// cannot be delivered (device-key pairing fails in NCrypt/TPM), and the SDK
// reports error 8 before any packet. Breathing is a locally-available model
// and still starts, so the game must degrade to it instead of dying.
async function startSdkAttempt(sdkLib, bundleIndex) {
    const bundles = [
        [...sdkLib.breathingMetrics, ...sdkLib.cardioMetrics],
        [...sdkLib.breathingMetrics],
    ];
    const metrics = bundles[bundleIndex];
    app.sdkPackets = 0;
    const sdk = new sdkLib.SmartSpectraSDK({
        apiKey: app.apiKey,
        enableTelemetry: false,
        logLevel: 1,
        requestedMetrics: metrics,
    });
    app.sdk = sdk;
    let settled = false;
    const firstResult = new Promise((resolve) => {
        sdk.on('metrics', (buffer) => {
            handleMetrics(sdkLib, buffer);
            if (!settled) { settled = true; resolve({ ok: true }); }
        });
        sdk.on('error', (code, message) => {
            if (!settled && app.sdkPackets === 0) {
                settled = true;
                resolve({ ok: false, code, message });
            } else {
                onSdkError(code, message);
            }
        });
        sdk.on('validationStatus', (code) => {
            signal.validation = code;
            if (app.mode === 'calibrating' || app.mode === 'playing') {
                const hint = VALIDATION_HINTS[code];
                if (hint) setStatus(hint);
            }
        });
        setTimeout(() => {
            if (!settled) { settled = true; resolve({ ok: app.sdkPackets > 0, code: 'timeout' }); }
        }, 15000);
    });
    if (!app.stream) {
        app.stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 30, max: 30 } },
        });
        els.preview.srcObject = app.stream;
        els.previewLabel.textContent = 'camera on — measured on this computer';
    }
    sdk.useMediaStream(app.stream);
    try {
        await sdk.start();
    } catch (error) {
        // Configuration failures (for example the encrypted pulse/HRV model
        // being undeliverable on this PC) reject start() instead of arriving
        // only as an error event. Report it as a failed attempt so the caller
        // can fall back to the breathing-only bundle.
        return { ok: false, code: (error && error.code) || 'start', message: error && error.message };
    }
    return firstResult;
}

function onSdkError(code, message) {
    if (code === 14 && app.source === 'camera' &&
        (app.mode === 'playing' || app.mode === 'calibrating' || app.mode === 'countdown') &&
        !app.restarting && performance.now() - app.lastRestartAt > 8000) {
        // Sustained low frame rate: restart the same bundle once in a while
        // instead of ending the dive. Brighter light is the real fix.
        app.restarting = true;
        app.lastRestartAt = performance.now();
        setStatus('Frame rate dipped — restarting the signal. Brighter light helps.');
        const sdkLib = loadSdk();
        teardownSdk().then(() => startSdkAttempt(sdkLib, app.bundleIndex))
            .catch(() => {})
            .then(() => { app.restarting = false; });
        return;
    }
    setStatus('Signal note (' + code + '): ' + (message || 'see README troubleshooting'));
}

async function startCamera() {
    if (!els.consentBox.checked) { setHomeStatus('Tick the consent box first.'); return; }
    if (!app.apiKey) { showPanel(els.panelKey); setHomeStatus('Add your Presage API key, or use Demo mode.'); return; }
    const sdkLib = loadSdk();
    if (!sdkLib) {
        setHomeStatus('SmartSpectra SDK not found. Run npm install first (see README), or use Demo mode.');
        return;
    }
    showPanel(null);
    banner('Starting camera…');
    setStatus('Starting camera and SmartSpectra signal…');
    app.source = 'camera';
    els.btnStop.disabled = false;
    signal.hasPulse = false; signal.hasHrv = false; signal.hasTrace = false;
    signal.traceMin = null; signal.traceMax = null; signal.rate = 0;
    signal.estRate = 0; signal.estArmed = true; signal.estLastPeakAt = 0; signal.estPhaseArmed = false; signal.estLastOnsetAt = 0; signal.lastPacketAt = 0;
    signal.arterial = []; signal.hasArterial = false; signal.hasPulse = false; signal.hasHrv = false;
    try {
        let result = await startSdkAttempt(sdkLib, 0);
        app.bundleIndex = 0;
        if (!result.ok) {
            await teardownSdk();
            setStatus('Pulse/HRV model unavailable on this PC (error ' + result.code +
                '). Continuing on breathing alone — the full game still works.');
            result = await startSdkAttempt(sdkLib, 1);
            app.bundleIndex = 1;
        }
        if (!result.ok) throw new Error('signal did not start (error ' + result.code + (result.message ? ': ' + result.message : '') + ')');
        beginCalibration();
    } catch (error) {
        banner(null);
        showPanel(els.panelHome);
        setHomeStatus('Could not start: ' + (error && error.message ? error.message : error) +
            ' Check camera permission and your key, or use Demo mode.');
        await stopSession();
        showPanel(els.panelHome);
    }
}

function startDemo() {
    showPanel(null);
    app.source = 'demo';
    els.btnStop.disabled = false;
    els.previewLabel.textContent = 'demo mode — no camera';
    setStatus('Demo mode: hold Space (or press-and-hold the scene) to inhale, release to exhale. This is not a live signal.');
    beginCalibration();
}

function beginCalibration() {
    app.mode = 'calibrating';
    app.modeTimer = 6;
    app.game = core.createGame({ seed: (Date.now() % 100000) + 7 });
    app.popups = [];
    banner(app.source === 'demo'
        ? 'Demo calibration: hold Space to inhale, release to exhale'
        : 'Breathe normally… sit back, chest in view');
}

function beginCountdown() {
    app.mode = 'countdown';
    app.modeTimer = 3;
}

function beginPlay() {
    app.mode = 'playing';
    banner(null);
    setStatus(app.source === 'demo'
        ? 'Demo dive: hold Space to inhale, release to exhale.'
        : 'Diving on your live breath. Inhale to rise, exhale to sink.');
}

async function endDive() {
    app.mode = 'ended';
    banner(null);
    const s = core.summary(app.game);
    const best = Math.max(Number(localStorage.getItem(BEST_STORAGE) || 0), s.score);
    localStorage.setItem(BEST_STORAGE, String(best));
    els.bestScore.textContent = String(best);
    els.endTitle.textContent = s.endReason === 'shields' ? 'The jellyfish win this dive' : 'Dive complete';
    const rows = [
        ['Score', s.score],
        ['Best score', best],
        ['Rings', s.ringsHit + ' hit · ' + s.ringsMissed + ' missed'],
        ['Pearls', s.pearls],
        ['Best combo', '×' + Math.max(1, s.bestCombo)],
        ['Sonar fired', s.sonarFires + '×'],
        ['Average breathing', s.avgRate ? s.avgRate.toFixed(1) + ' /min' : '—'],
        ['Calm water', s.calmPercent + '% of the dive'],
        ['Signal', app.source === 'demo' ? 'Demo (keyboard)' :
            'Live breathing' + (signal.hasPulse ? ' + pulse' : '') + (signal.hasArterial ? ' + arterial trace' : '') + (signal.hasHrv ? ' + HRV' : '')],
    ];
    els.endStats.innerHTML = rows.map((r) => '<div><span>' + r[0] + '</span><strong>' + r[1] + '</strong></div>').join('');
    showPanel(els.panelEnd);
    els.btnStop.disabled = true;
    await teardownSdk();
    stopCamera();
    setStatus('Dive over. Camera is off. Nothing was recorded.');
}

// ---------- drawing ----------

function pseudoRandom(n) {
    const x = Math.sin(n * 127.1) * 43758.5453;
    return x - Math.floor(x);
}

function drawScene(now, dt) {
    const W = core.WORLD.width;
    const H = core.WORLD.height;
    const game = app.game;
    const calm = game.calm;
    const rough = !els.optMotion.checked && signal.rate > 18 && app.mode === 'playing';
    ctx.save();
    if (rough) ctx.translate((Math.random() - 0.5) * 5, (Math.random() - 0.5) * 5);
    if (app.stingFx > 0) { ctx.translate((Math.random() - 0.5) * 8, 0); app.stingFx -= dt; }

    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, calm > 0.6 ? '#0d5a7d' : '#0a4266');
    grad.addColorStop(0.55, '#07304d');
    grad.addColorStop(1, '#03182b');
    ctx.fillStyle = grad;
    ctx.fillRect(-10, -10, W + 20, H + 20);

    // Light rays from the surface.
    if (!els.optMotion.checked) {
        ctx.save();
        ctx.globalAlpha = 0.06 + calm * 0.05;
        ctx.fillStyle = '#bfeaff';
        for (let i = 0; i < 5; i += 1) {
            const x = ((i * 310 + now / 90) % (W + 300)) - 150;
            ctx.beginPath();
            ctx.moveTo(x, 0); ctx.lineTo(x + 70, 0); ctx.lineTo(x + 190, H); ctx.lineTo(x + 40, H);
            ctx.closePath(); ctx.fill();
        }
        ctx.restore();
    }

    drawWhale(now);
    drawParallax(now, 0.25, '#0a3d5c', 120);
    drawEntities(game, now);
    drawParallax(now, 0.6, '#062a42', 70);
    drawSubmarine(game, now);
    drawBubbles(now);
    drawPopups(dt);
    if (app.sonarFx > 0) {
        app.sonarFx -= dt;
        const p = 1 - Math.max(0, app.sonarFx) / 0.9;
        ctx.save();
        ctx.globalAlpha = 0.55 * (1 - p);
        ctx.strokeStyle = '#7bf1c8';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.arc(core.WORLD.subX, game.sub.y, 60 + p * 620, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
    }
    ctx.restore();
}

function drawWhale(now) {
    if (!signal.hasPulse && app.mode === 'playing') return;
    const W = core.WORLD.width;
    const t = now / 1000;
    const x = W - ((t * 26) % (W + 700)) + 250;
    const y = 150 + Math.sin(t * 0.35) * 26;
    const beat = signal.hasPulse ? 1 + 0.03 * Math.max(0, Math.sin(t * (signal.pulse / 60) * Math.PI * 2)) : 1;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(-beat, beat);
    ctx.globalAlpha = 0.20;
    ctx.fillStyle = '#9fd8f2';
    ctx.beginPath();
    ctx.ellipse(0, 0, 190, 46, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath(); // tail
    ctx.moveTo(175, 0); ctx.lineTo(245, -52); ctx.lineTo(238, 6); ctx.lineTo(245, 52);
    ctx.closePath(); ctx.fill();
    ctx.beginPath(); // fin
    ctx.moveTo(-30, 34); ctx.lineTo(28, 86); ctx.lineTo(52, 30);
    ctx.closePath(); ctx.fill();
    ctx.restore();
}

function drawParallax(now, factor, color, baseHeight) {
    const W = core.WORLD.width;
    const H = core.WORLD.height;
    const offset = app.mode === 'playing' ? (now / 1000) * 60 * factor : (now / 1000) * 14 * factor;
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 40) {
        const seg = Math.floor((x + offset) / 40);
        const h = baseHeight * (0.45 + pseudoRandom(seg) * 0.9);
        ctx.lineTo(x, H - h);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();
    // Kelp strands.
    ctx.strokeStyle = color;
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    for (let i = 0; i < 14; i += 1) {
        const seg = Math.floor(offset / 180) + i;
        const x = i * 180 - (offset % 180) + pseudoRandom(seg * 3) * 70;
        const h = 90 + pseudoRandom(seg * 7) * 150;
        const sway = els.optMotion.checked ? 0 : Math.sin(now / 900 + seg) * 16;
        ctx.beginPath();
        ctx.moveTo(x, H);
        ctx.quadraticCurveTo(x + sway, H - h * 0.6, x + sway * 1.6, H - h);
        ctx.stroke();
    }
    ctx.restore();
}

function drawEntities(game, now) {
    game.entities.forEach((e) => {
        if (e.kind === 'ring') {
            const pulse = 1 + Math.sin(now / 260 + e.phase) * 0.045;
            ctx.save();
            ctx.translate(e.x, e.y);
            ctx.scale(pulse, pulse);
            ctx.strokeStyle = e.passed ? 'rgba(150,180,200,0.35)' : '#ffd166';
            ctx.lineWidth = 9;
            ctx.shadowColor = '#ffd166';
            ctx.shadowBlur = e.passed ? 0 : 22;
            ctx.beginPath(); ctx.arc(0, 0, e.r, 0, Math.PI * 2); ctx.stroke();
            ctx.shadowBlur = 0;
            ctx.strokeStyle = 'rgba(255,255,255,0.85)';
            ctx.lineWidth = 2.5;
            ctx.beginPath(); ctx.arc(0, 0, e.r - 9, 0, Math.PI * 2); ctx.stroke();
            ctx.restore();
        } else if (e.kind === 'pearl') {
            ctx.save();
            ctx.translate(e.x, e.y + Math.sin(now / 420 + e.phase) * 4);
            const g = ctx.createRadialGradient(-4, -5, 2, 0, 0, e.r);
            g.addColorStop(0, '#ffffff');
            g.addColorStop(0.55, '#cfeeff');
            g.addColorStop(1, '#6fb7d9');
            ctx.fillStyle = g;
            ctx.shadowColor = '#bfeaff';
            ctx.shadowBlur = 14;
            ctx.beginPath(); ctx.arc(0, 0, e.r, 0, Math.PI * 2); ctx.fill();
            ctx.restore();
        } else if (e.kind === 'jelly') {
            ctx.save();
            ctx.translate(e.x, e.y);
            const squeeze = 1 + Math.sin(now / 300 + e.phase) * 0.10;
            ctx.scale(squeeze, 2 - squeeze > 1.12 ? 1.12 : 2 - squeeze);
            ctx.fillStyle = 'rgba(255, 120, 180, 0.82)';
            ctx.shadowColor = '#ff78b4';
            ctx.shadowBlur = 20;
            ctx.beginPath();
            ctx.arc(0, 0, e.r, Math.PI, 0);
            ctx.quadraticCurveTo(e.r * 0.6, e.r * 0.55, 0, e.r * 0.4);
            ctx.quadraticCurveTo(-e.r * 0.6, e.r * 0.55, -e.r, 0);
            ctx.fill();
            ctx.shadowBlur = 0;
            ctx.strokeStyle = 'rgba(255, 160, 205, 0.9)';
            ctx.lineWidth = 4;
            ctx.lineCap = 'round';
            for (let i = -2; i <= 2; i += 1) {
                const sway = Math.sin(now / 240 + e.phase + i) * 8;
                ctx.beginPath();
                ctx.moveTo(i * 11, e.r * 0.38);
                ctx.quadraticCurveTo(i * 11 + sway, e.r * 0.95, i * 11 - sway, e.r * 1.5);
                ctx.stroke();
            }
            ctx.fillStyle = '#43102a';
            ctx.beginPath(); ctx.arc(-10, -8, 3.4, 0, Math.PI * 2); ctx.fill();
            ctx.beginPath(); ctx.arc(10, -8, 3.4, 0, Math.PI * 2); ctx.fill();
            ctx.restore();
        }
    });
}

function drawSubmarine(game, now) {
    const x = core.WORLD.subX;
    const y = game.sub.y;
    const blink = game.invulnerableFor > 0 && Math.floor(now / 130) % 2 === 0;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(game.sub.tilt);
    if (blink) ctx.globalAlpha = 0.35;

    // Headlight cone.
    const cone = ctx.createLinearGradient(70, 0, 430, 0);
    cone.addColorStop(0, 'rgba(255, 236, 170, 0.30)');
    cone.addColorStop(1, 'rgba(255, 236, 170, 0)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(72, 0); ctx.lineTo(430, -105); ctx.lineTo(430, 105);
    ctx.closePath(); ctx.fill();

    // Tail fin + propeller.
    ctx.fillStyle = '#e4572e';
    ctx.beginPath();
    ctx.moveTo(-78, 0); ctx.lineTo(-118, -40); ctx.lineTo(-112, 0); ctx.lineTo(-118, 40);
    ctx.closePath(); ctx.fill();
    ctx.save();
    ctx.translate(-122, 0);
    ctx.rotate(els.optMotion.checked ? 0.6 : now / 28);
    ctx.fillStyle = '#cfd8dc';
    [-1, 1].forEach((s) => {
        ctx.beginPath();
        ctx.ellipse(0, s * 20, 7, 22, 0, 0, Math.PI * 2);
        ctx.fill();
    });
    ctx.restore();

    // Hull.
    const hull = ctx.createLinearGradient(0, -42, 0, 42);
    hull.addColorStop(0, '#ffd166');
    hull.addColorStop(0.55, '#f4a259');
    hull.addColorStop(1, '#bc4b26');
    ctx.fillStyle = hull;
    ctx.beginPath();
    ctx.ellipse(0, 0, 92, 42, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.20)';
    ctx.beginPath();
    ctx.ellipse(-6, -20, 66, 16, 0, 0, Math.PI * 2);
    ctx.fill();

    // Conning tower + periscope.
    ctx.fillStyle = '#e4572e';
    ctx.beginPath();
    ctx.roundRect(-34, -68, 58, 34, 12);
    ctx.fill();
    ctx.strokeStyle = '#8d2f16';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-8, -66); ctx.lineTo(-8, -88); ctx.lineTo(12, -88);
    ctx.stroke();

    // Portholes.
    [-42, -6, 30].forEach((px) => {
        ctx.fillStyle = '#07304d';
        ctx.beginPath(); ctx.arc(px, 2, 13, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#fff3d6';
        ctx.lineWidth = 3.5;
        ctx.stroke();
        ctx.fillStyle = 'rgba(190,235,255,0.9)';
        ctx.beginPath(); ctx.arc(px - 4, -3, 4, 0, Math.PI * 2); ctx.fill();
    });
    // Nose light.
    ctx.fillStyle = '#fff6c9';
    ctx.shadowColor = '#ffe98a';
    ctx.shadowBlur = 26;
    ctx.beginPath(); ctx.arc(84, 0, 9, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    // Breath level gauge beside the submarine: full = high in the water.
    const level = app.source === 'demo' ? app.demoLevel : signal.level;
    ctx.save();
    ctx.translate(x - 128, y - 52);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath(); ctx.roundRect(0, 0, 12, 104, 6); ctx.fill();
    ctx.fillStyle = '#7bf1c8';
    const filled = Math.max(4, level * 100);
    ctx.beginPath(); ctx.roundRect(2, 102 - filled, 8, filled, 4); ctx.fill();
    ctx.restore();
}

function drawBubbles(now) {
    if (els.optMotion.checked) return;
    const W = core.WORLD.width;
    const H = core.WORLD.height;
    ctx.save();
    ctx.strokeStyle = 'rgba(200, 240, 255, 0.55)';
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 42; i += 1) {
        const speed = 22 + pseudoRandom(i * 11) * 46;
        const x = pseudoRandom(i * 17) * W + Math.sin(now / 700 + i) * 9;
        const y = H - ((now / 1000 * speed + pseudoRandom(i * 23) * H) % (H + 40)) + 20;
        const r = 2 + pseudoRandom(i * 29) * 5;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
}

function drawPopups(dt) {
    app.popups = app.popups.filter((p) => (p.life -= dt) > 0);
    ctx.save();
    ctx.font = '700 26px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    app.popups.forEach((p) => {
        ctx.globalAlpha = Math.min(1, p.life);
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, p.x, p.y - (1.1 - p.life) * 44);
    });
    ctx.restore();
}

function handleEvents() {
    app.game.events.splice(0).forEach((e) => {
        if (e.type === 'ring') {
            app.popups.push({ text: (e.perfect ? 'Perfect +' : '+') + e.gained, x: e.x + 70, y: e.y - 56, life: 1.1, color: '#ffd166' });
        } else if (e.type === 'pearl') {
            app.popups.push({ text: '+30', x: e.x, y: e.y - 24, life: 0.8, color: '#cfeeff' });
        } else if (e.type === 'miss') {
            app.popups.push({ text: 'missed', x: e.x + 70, y: e.y - 56, life: 0.9, color: '#9fc3d8' });
        } else if (e.type === 'sting') {
            app.stingFx = 0.45;
            app.popups.push({ text: 'Stung! Shields ' + e.shieldsLeft, x: core.WORLD.subX + 60, y: app.game.sub.y - 70, life: 1.2, color: '#ff9ec4' });
        } else if (e.type === 'sonar') {
            app.sonarFx = 0.9;
            app.popups.push({ text: e.cleared ? 'Sonar! +' + e.cleared * 50 : 'Sonar!', x: core.WORLD.subX + 90, y: app.game.sub.y - 80, life: 1.1, color: '#7bf1c8' });
        }
    });
}

// ---------- HUD + trace ----------

function updateHud(now) {
    const game = app.game;
    els.hudScore.textContent = String(game.score);
    els.hudTime.textContent = String(Math.ceil(game.timeLeft));
    els.hudShields.textContent = '●'.repeat(Math.max(0, game.shields)) + '○'.repeat(Math.max(0, 3 - game.shields));
    els.hudCombo.textContent = '×' + Math.max(1, game.combo);
    els.sonarFill.style.width = game.sonarCharge + '%';

    const input = currentInput(now);
    const shownRate = signal.rate || signal.estRate;
    els.sigRate.textContent = shownRate ? shownRate.toFixed(1) : '--';
    els.sigPhase.textContent = app.mode === 'playing' || app.mode === 'calibrating'
        ? (input.phase > 0.22 ? '▲ inhale' : input.phase < -0.22 ? '▼ exhale' : '— hold')
        : '—';
    els.sigPulse.textContent = signal.hasPulse ? String(Math.round(signal.pulse)) : '--';
    els.sigHrv.textContent = signal.hasHrv ? String(Math.round(signal.hrv)) : '--';
    els.sigArt.textContent = signal.hasArterial ? 'live' : '--';
    // Arterial pressure waveform (uncalibrated, unitless): rolling min/max.
    {
        const aw = els.artTrace.width;
        const ah = els.artTrace.height;
        artCtx.clearRect(0, 0, aw, ah);
        const vals = signal.arterial;
        if (vals.length > 4) {
            let mn = Infinity; let mx = -Infinity;
            for (const v of vals) { if (v < mn) mn = v; if (v > mx) mx = v; }
            const span = Math.max(1e-6, mx - mn);
            artCtx.strokeStyle = '#ffb86b';
            artCtx.lineWidth = 2;
            artCtx.beginPath();
            vals.forEach((v, i) => {
                const x = i / (vals.length - 1) * aw;
                const y = ah - 4 - (v - mn) / span * (ah - 8);
                if (i === 0) artCtx.moveTo(x, y); else artCtx.lineTo(x, y);
            });
            artCtx.stroke();
        }
    }

    signal.history.push({ t: now, level: input.level });
    while (signal.history.length && now - signal.history[0].t > 12000) signal.history.shift();
    const w = els.trace.width;
    const h = els.trace.height;
    traceCtx.clearRect(0, 0, w, h);
    traceCtx.strokeStyle = 'rgba(159,195,216,0.4)';
    traceCtx.beginPath(); traceCtx.moveTo(0, h / 2); traceCtx.lineTo(w, h / 2); traceCtx.stroke();
    if (signal.history.length > 1) {
        traceCtx.strokeStyle = '#7bf1c8';
        traceCtx.lineWidth = 2.4;
        traceCtx.beginPath();
        signal.history.forEach((p, i) => {
            const x = w - (now - p.t) / 12000 * w;
            const y = h - 6 - p.level * (h - 12);
            if (i === 0) traceCtx.moveTo(x, y); else traceCtx.lineTo(x, y);
        });
        traceCtx.stroke();
    }
}

// ---------- main loop ----------

function frame(now) {
    const dt = Math.min(0.05, (now - app.lastFrame) / 1000);
    app.lastFrame = now;

    if (app.source === 'demo' && (app.mode === 'calibrating' || app.mode === 'countdown' || app.mode === 'playing')) {
        updateDemo(dt, now);
    }

    // Watchdog: if live packets stop for 6s mid-dive (low camera frame rate
    // can stop the SDK silently), restart the same bundle and keep playing.
    if (app.source === 'camera' && !app.restarting && signal.lastPacketAt &&
        (app.mode === 'playing' || app.mode === 'calibrating' || app.mode === 'countdown') &&
        now - signal.lastPacketAt > 6000 && now - app.lastRestartAt > 10000) {
        app.restarting = true;
        app.lastRestartAt = now;
        signal.lastPacketAt = now;
        setStatus('Signal stalled — restarting it. Brighter light in front of your face helps the camera most.');
        const sdkLib = loadSdk();
        teardownSdk().then(() => startSdkAttempt(sdkLib, app.bundleIndex))
            .catch(() => {})
            .then(() => { app.restarting = false; });
    }

    if (app.mode === 'calibrating') {
        app.modeTimer -= dt;
        const left = Math.ceil(app.modeTimer);
        banner((app.source === 'demo' ? 'Demo calibration — hold Space to inhale' :
            'Breathe normally… chest in view') + ' · ' + Math.max(0, left));
        // Gentle idle bob so the scene feels alive before the dive.
        app.game.sub.y = core.WORLD.height / 2 + Math.sin(now / 700) * 26;
        if (app.modeTimer <= 0) beginCountdown();
    } else if (app.mode === 'countdown') {
        app.modeTimer -= dt;
        banner('Diving in ' + Math.max(1, Math.ceil(app.modeTimer)) + '… slow breath in');
        app.game.sub.y = core.WORLD.height / 2 + Math.sin(now / 700) * 18;
        if (app.modeTimer <= 0) beginPlay();
    } else if (app.mode === 'playing') {
        core.update(app.game, dt, currentInput(now));
        handleEvents();
        if (app.game.over) endDive();
    } else {
        // Attract mode behind the home panel.
        const t = now / 1000;
        app.game.sub.y = core.WORLD.height / 2 + Math.sin(t * 0.55) * 90;
        app.game.sub.tilt = Math.cos(t * 0.55) * 0.16;
        app.game.calm = 0.8;
    }

    drawScene(now, dt);
    app.hudTimer -= dt;
    if (app.hudTimer <= 0) { app.hudTimer = 0.12; updateHud(now); }
    requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
