'use strict';
// Run: node test/game-core.test.js
const assert = require('assert');
const { createGame, update, summary, calmFromRate, WORLD } = require('../src/game-core');

function run(game, seconds, inputFn) {
    const dt = 1 / 30;
    for (let t = 0; t < seconds; t += dt) update(game, dt, inputFn(t));
    return game;
}

// Inhaling lifts the submarine, exhaling sinks it.
let g = createGame({ seed: 1 });
const y0 = g.sub.y;
run(g, 2, () => ({ phase: 1, level: 1, rate: 8 }));
assert(g.sub.y < y0 - 60, 'inhale should lift, got ' + g.sub.y + ' from ' + y0);
g = createGame({ seed: 1 });
run(g, 2, () => ({ phase: -1, level: 0, rate: 8 }));
assert(g.sub.y > y0 + 60, 'exhale should sink, got ' + g.sub.y + ' from ' + y0);

// The submarine never leaves the water column.
g = createGame({ seed: 2 });
run(g, 20, (t) => ({ phase: Math.sin(t) > 0 ? 1 : -1, level: Math.sin(t) > 0 ? 1 : 0, rate: 30 }));
assert(g.sub.y >= WORLD.ceilingY && g.sub.y <= WORLD.floorY, 'sub stayed in bounds');

// Calm scoring: slow breathing is calm, fast breathing is not, unknown is neutral.
assert(calmFromRate(8) === 1);
assert(calmFromRate(24) === 0);
assert(calmFromRate(0) === 0.5);
assert(calmFromRate(18) > 0 && calmFromRate(18) < 1);

// A full calm dive ends on time, spawns entities, and can score.
g = createGame({ seed: 7 });
run(g, 95, (t) => {
    const cycle = (t % 7.5) / 7.5; // ~8 breaths/min
    const level = cycle < 0.4 ? cycle / 0.4 : 1 - (cycle - 0.4) / 0.6;
    return { phase: cycle < 0.4 ? 0.8 : -0.55, level, rate: 8 };
});
assert(g.over && (g.endReason === 'time' || g.endReason === 'shields'), 'game ends');
const s = summary(g);
assert(s.calmPercent > 80, 'calm dive reads calm: ' + s.calmPercent);
assert(Math.abs(s.avgRate - 8) < 0.01, 'avg rate tracked');
assert(g.sonarFires >= 1, 'sonar auto-fired during calm dive');

// Sonar clears jellyfish without any button press.
g = createGame({ seed: 3 });
g.entities.push({ kind: 'jelly', x: 700, y: 200, baseY: 200, r: 34, taken: false, phase: 0 });
g.sonarCharge = 99.9;
run(g, 1, () => ({ phase: 0, level: 0.5, rate: 8 }));
assert(g.sonarFires === 1 && g.entities.every((e) => e.kind !== 'jelly'), 'sonar cleared jellyfish');

// A sting costs a shield and grants brief invulnerability.
g = createGame({ seed: 4 });
g.entities.push({ kind: 'jelly', x: WORLD.subX, y: g.sub.y, baseY: g.sub.y, r: 34, taken: false, phase: 0 });
update(g, 1 / 30, { phase: 0, level: 0.5, rate: 10 });
assert(g.shields === 2 && g.invulnerableFor > 0, 'sting cost a shield');

console.log('game-core: all tests passed');
console.log('sample calm dive summary:', s);
