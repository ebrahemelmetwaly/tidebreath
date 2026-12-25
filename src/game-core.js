'use strict';

// Tidebreath game core: pure logic, no DOM, no SDK.
// The renderer feeds it a breath input every frame:
//   phase: -1 (full exhale) .. +1 (full inhale), 0 = holding steady
//   level: 0 (lungs empty) .. 1 (lungs full)
//   rate:  breathing rate in breaths/minute, or 0 when unknown
// Everything else (entities, scoring, shields, sonar) lives here so it can
// be unit-tested with simulated breathing.

const WORLD = {
    width: 1280,
    height: 720,
    floorY: 648,
    ceilingY: 84,
    subX: 300,
    subRadius: 34,
    durationSeconds: 90,
};

function mulberry32(seed) {
    let a = seed >>> 0;
    return function next() {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

// How calm the current breathing is, 0..1. Slow, steady breathing around
// 6-12 breaths/min is calmest; fast breathing makes the current rough.
// Unknown rate (0) is neutral so the game never punishes a missing signal.
function calmFromRate(rate) {
    if (!rate || rate <= 0) return 0.5;
    if (rate <= 6) return 0.85;
    if (rate <= 12) return 1;
    if (rate >= 24) return 0;
    return clamp(1 - (rate - 12) / 12, 0, 1);
}

function createGame(options) {
    const opts = options || {};
    return {
        rng: mulberry32(opts.seed || 20261225),
        time: 0,
        timeLeft: WORLD.durationSeconds,
        over: false,
        endReason: null,
        sub: { y: WORLD.height / 2, vy: 0, tilt: 0 },
        entities: [], // {kind: 'ring'|'pearl'|'jelly', x, y, baseY, r, passed, taken, phase}
        spawnTimer: 1.2,
        score: 0,
        combo: 0,
        bestCombo: 0,
        ringsHit: 0,
        ringsMissed: 0,
        pearls: 0,
        shields: 3,
        invulnerableFor: 0,
        sonarCharge: 0, // 0..100, auto-fires at 100 (hands-free by design)
        sonarFires: 0,
        calm: 0.5,
        calmSum: 0,
        calmSamples: 0,
        rateSum: 0,
        rateSamples: 0,
        events: [], // drained by the renderer for popups/sound-free feedback
    };
}

function spawnPattern(game) {
    const roll = game.rng();
    const midY = WORLD.ceilingY + 90 + game.rng() * (WORLD.floorY - WORLD.ceilingY - 180);
    if (roll < 0.52) {
        game.entities.push({ kind: 'ring', x: WORLD.width + 90, y: midY, baseY: midY, r: 64, passed: false, phase: game.rng() * 6.28 });
    } else if (roll < 0.8) {
        // An arc of pearls that rewards a smooth breath curve.
        const amp = 40 + game.rng() * 70;
        for (let i = 0; i < 5; i += 1) {
            game.entities.push({
                kind: 'pearl',
                x: WORLD.width + 90 + i * 56,
                y: midY + Math.sin((i / 4) * Math.PI) * -amp,
                baseY: midY,
                r: 13,
                taken: false,
                phase: game.rng() * 6.28,
            });
        }
    } else {
        game.entities.push({ kind: 'jelly', x: WORLD.width + 90, y: midY, baseY: midY, r: 34, taken: false, phase: game.rng() * 6.28 });
    }
}

function update(game, dt, input) {
    if (game.over) return game;
    const step = clamp(dt, 0, 0.05);
    const phase = clamp(input.phase || 0, -1, 1);
    const level = clamp(input.level == null ? 0.5 : input.level, 0, 1);
    const rate = input.rate || 0;

    game.time += step;
    game.timeLeft = Math.max(0, game.timeLeft - step);
    game.calm = calmFromRate(rate);
    game.calmSum += game.calm * step;
    game.calmSamples += step;
    if (rate > 0) { game.rateSum += rate * step; game.rateSamples += step; }
    if (game.invulnerableFor > 0) game.invulnerableFor -= step;

    // Buoyancy: inhaling lifts, exhaling sinks. Lung level adds a gentle
    // pull toward the matching depth so holding a full breath keeps you up
    // and holding an empty breath keeps you down, like a real diver.
    const targetY = WORLD.floorY - 70 - level * (WORLD.floorY - WORLD.ceilingY - 140);
    const accel = -phase * 640 + (targetY - game.sub.y) * 0.35;
    game.sub.vy += accel * step;
    game.sub.vy *= Math.exp(-2.1 * step); // water drag
    game.sub.y += game.sub.vy * step;
    if (game.sub.y < WORLD.ceilingY) { game.sub.y = WORLD.ceilingY; game.sub.vy = Math.max(0, game.sub.vy); }
    if (game.sub.y > WORLD.floorY) { game.sub.y = WORLD.floorY; game.sub.vy = Math.min(0, game.sub.vy); }
    game.sub.tilt = clamp(game.sub.vy / 420, -0.45, 0.45);

    // World speed: calm breathing, faster clean current. Fast breathing
    // does not speed you up; it just makes the water rough (renderer shake).
    const speed = 150 + game.calm * 90;

    game.spawnTimer -= step;
    if (game.spawnTimer <= 0) {
        spawnPattern(game);
        game.spawnTimer = 1.9 + game.rng() * 0.9;
    }

    // Sonar charges only while breathing is calm, then fires by itself.
    // No button press: the whole game is playable hands-free.
    if (game.calm > 0.65) game.sonarCharge = Math.min(100, game.sonarCharge + step * 7 * game.calm);
    if (game.sonarCharge >= 100) {
        game.sonarCharge = 0;
        game.sonarFires += 1;
        let cleared = 0;
        game.entities.forEach((e) => {
            if (e.kind === 'jelly' && e.x > 0 && e.x < WORLD.width) { e.taken = true; cleared += 1; }
        });
        game.score += cleared * 50;
        game.events.push({ type: 'sonar', cleared });
    }

    const subX = WORLD.subX;
    game.entities.forEach((e) => {
        e.x -= speed * step;
        if (e.kind === 'jelly') e.y = e.baseY + Math.sin(game.time * 1.7 + e.phase) * 26;
        if (e.kind === 'ring' && !e.passed && e.x < subX) {
            e.passed = true;
            const dy = Math.abs(game.sub.y - e.y);
            if (dy <= e.r - 8) {
                game.combo += 1;
                game.bestCombo = Math.max(game.bestCombo, game.combo);
                const gained = 100 + (game.combo - 1) * 25 + Math.round(game.calm * 50);
                game.score += gained;
                game.ringsHit += 1;
                game.events.push({ type: 'ring', gained, x: subX, y: e.y, perfect: dy <= 20 });
            } else {
                game.combo = 0;
                game.ringsMissed += 1;
                game.events.push({ type: 'miss', x: subX, y: e.y });
            }
        }
        if (e.kind === 'pearl' && !e.taken) {
            const dx = e.x - subX;
            const dy = e.y - game.sub.y;
            if (dx * dx + dy * dy < (WORLD.subRadius + e.r) * (WORLD.subRadius + e.r)) {
                e.taken = true;
                game.pearls += 1;
                game.score += 30;
                game.events.push({ type: 'pearl', gained: 30, x: e.x, y: e.y });
            }
        }
        if (e.kind === 'jelly' && !e.taken && game.invulnerableFor <= 0) {
            const dx = e.x - subX;
            const dy = e.y - game.sub.y;
            const rr = WORLD.subRadius + e.r - 14;
            if (dx * dx + dy * dy < rr * rr) {
                e.taken = true;
                game.shields -= 1;
                game.combo = 0;
                game.invulnerableFor = 2;
                game.events.push({ type: 'sting', shieldsLeft: game.shields, x: e.x, y: e.y });
            }
        }
    });
    game.entities = game.entities.filter((e) => e.x > -140 && !e.taken);

    if (game.shields <= 0) {
        game.over = true;
        game.endReason = 'shields';
    } else if (game.timeLeft <= 0) {
        game.over = true;
        game.endReason = 'time';
    }
    return game;
}

function summary(game) {
    return {
        score: game.score,
        ringsHit: game.ringsHit,
        ringsMissed: game.ringsMissed,
        pearls: game.pearls,
        bestCombo: game.bestCombo,
        sonarFires: game.sonarFires,
        avgRate: game.rateSamples > 0 ? game.rateSum / game.rateSamples : 0,
        calmPercent: game.calmSamples > 0 ? Math.round((game.calmSum / game.calmSamples) * 100) : 0,
        endReason: game.endReason,
    };
}

const api = { WORLD, createGame, update, summary, calmFromRate, clamp };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.TidebreathCore = api;
