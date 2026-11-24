'use strict';
/*
 * RetroSave - hardening and adversarial regression suite.
 * Run with the rest of the suite: node --test
 *
 * Covers atomic fail-closed RSAVE1 handling, bit-identical determinism,
 * sprite editor bounds, WCAG 2.1.4 single-key shortcut focus guards,
 * injection hygiene, and fine-grained simulation mechanics.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('./game.js');
const { createPage, auditPage } = require('./dom-harness.cjs');
const action = (page, name) => { const button = page.document.querySelector('[data-act="' + name + '"]'); assert.ok(button); button.click(); };

function record(payload, tag = 'RSAVE1') {
  const json = JSON.stringify(payload);
  return tag + '.' + C.base64Encode(json) + '.' + C.fnv1a(json);
}

function arena() {
  const width = 9, height = 5;
  const tiles = Array.from({ length: width * height }, (_, index) => {
    const x = index % width, y = Math.floor(index / width);
    return x === 0 || y === 0 || x === width - 1 || y === height - 1 ? C.TILE.WALL : C.TILE.FLOOR;
  });
  return { width, height, tiles, spawn: { x: 1, y: 1 }, exit: { x: 7, y: 3 }, enemies: [], pickups: [], boss: null };
}
function arenaSim() {
  const sim = C.makeSim('Physics'); sim.level = arena(); sim.player.x = 2.5; sim.player.y = 2.5; return sim;
}
function runFrames(seed, frames) {
  const sim = C.makeSim(seed);
  for (const mask of frames) { C.stepSim(sim, mask); sim.events.length = 0; }
  return sim;
}

/* ------------------------------------------------------------------ */
/* A. RSAVE1 fail-closed parsing                                        */
/* ------------------------------------------------------------------ */

test('replay parser is case sensitive on the tag and rejects lookalikes', () => {
  const good = C.serializeReplay({ seed: 'S', frames: [0, 1] });
  for (const tag of ['rsave1', 'RSAVE2', 'RSCORE1', 'RSAVE1 ', 'RSAVE11', 'RSAVE']) {
    assert.equal(C.parseReplay(good.replace('RSAVE1', tag)), null, 'accepted tag ' + JSON.stringify(tag));
  }
  assert.ok(C.parseReplay(good));
});

test('every single-character checksum tamper is rejected', () => {
  const good = C.serializeReplay({ seed: 'Tamper', frames: [0, 8, 8, 1] });
  const parts = good.split('.');
  for (const replacement of '0123456789abcdefgABCDEFG'.split('')) {
    const variant = parts[0] + '.' + parts[1] + '.' + replacement + parts[2].slice(1);
    if (replacement === parts[2][0]) continue;
    assert.equal(C.parseReplay(variant), null, 'accepted checksum ' + variant.split('.')[2]);
  }
  // Short and long checksums are rejected.
  assert.equal(C.parseReplay(parts[0] + '.' + parts[1] + '.' + parts[2].slice(0, 7)), null);
  assert.equal(C.parseReplay(parts[0] + '.' + parts[1] + '.' + parts[2] + '0'), null);
});

test('every single body corruption is rejected by the checksum', () => {
  const good = C.serializeReplay({ seed: 'Body', frames: [0, 4, 4, 0] });
  const parts = good.split('.');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (let i = 0; i < parts[1].length; i += 11) {
    const flip = alphabet[(alphabet.indexOf(parts[1][i]) + 1) % alphabet.length];
    const body = parts[1].slice(0, i) + flip + parts[1].slice(i + 1);
    assert.equal(C.parseReplay(parts[0] + '.' + body + '.' + parts[2]), null, 'accepted corruption at ' + i);
  }
});

test('tampered transition pairs with a valid signature still fail schema checks', () => {
  const base = { v: 1, seed: 'S', length: 4, meta: {}, changes: [[1, 8]] };
  const badChanges = [
    [[1, 8], [1, 4]],          // duplicate frame
    [[3, 8], [1, 4]],          // out of order
    [[4, 8]],                  // one past the last frame
    [[-1, 8]],                 // negative frame
    [[1, 128]],                // mask overflow
    [[1, '8']],                // coerced mask
    [[1]],                     // short pair
    [[1, 8, 0]],               // long pair
    [1, 8],                    // flat numbers
    [['1', 8]],                // coerced frame
    [[1.5, 8]],                // fractional frame
    null, {}, 'x',             // non array containers
  ];
  for (const changes of badChanges) {
    assert.equal(C.parseReplay(record({ ...base, changes })), null, 'accepted changes ' + JSON.stringify(changes));
  }
  // Missing changes field fails closed too.
  const missing = { v: 1, seed: 'S', length: 0, meta: {} };
  assert.equal(C.parseReplay(record(missing)), null);
});

test('tampered header fields with a valid signature fail closed', () => {
  const seeds = ['', ' ', '  ', 'x'.repeat(129), 'a\bb', 'tab\there', 7, null, undefined, {}, ['S']];
  for (const seed of seeds) {
    const payload = { v: 1, seed, length: 1, meta: {}, changes: [[0, 8]] };
    assert.equal(C.parseReplay(record(payload)), null, 'accepted seed ' + JSON.stringify(seed));
  }
  const metas = [[], 'x', 5, { engineVersion: 5 }, { stateDigest: '0x00' }, { score: -1 }, { score: 1.5 }, { level: -1 }, { level: 13 }];
  for (const meta of metas) {
    const payload = { v: 1, seed: 'S', length: 1, meta, changes: [[0, 8]] };
    assert.equal(C.parseReplay(record(payload)), null, 'accepted meta ' + JSON.stringify(meta));
  }
  // A meta object padded past 4096 characters fails closed.
  const payload = { v: 1, seed: 'S', length: 1, meta: { note: 'x'.repeat(4096) }, changes: [[0, 8]] };
  assert.equal(C.parseReplay(record(payload)), null);
});

test('replay length mismatches between header and transitions fail closed', () => {
  // A declared length smaller than the last change frame rejects.
  assert.equal(C.parseReplay(record({ v: 1, seed: 'S', length: 2, meta: {}, changes: [[2, 8]] })), null);
  // Fractional, negative, coerced, and overflowing lengths reject.
  for (const length of [-1, 1.5, '3', null, undefined, {}, 216001, 2 ** 33]) {
    assert.equal(C.parseReplay(record({ v: 1, seed: 'S', length, meta: {}, changes: [] })), null, 'accepted length ' + JSON.stringify(length));
  }
});

test('records reject appended garbage, missing segments, and extra segments', () => {
  const good = C.serializeReplay({ seed: 'S', frames: [0] });
  assert.equal(C.parseReplay(good + 'junk'), null);
  assert.equal(C.parseReplay(good + '.extra'), null);
  assert.equal(C.parseReplay(good.split('.').slice(0, 2).join('.')), null);
  assert.equal(C.parseReplay('.' + good), null);
  assert.equal(C.parseReplay(good + '.'), null);
  assert.equal(C.parseReplay('RSAVE1..00000000'), null);
  assert.equal(C.parseReplay('RSAVE1.-.00000000'), null);
  assert.equal(C.parseReplay(['RSAVE1', 'x', '00000000']), null);
  assert.equal(C.parseReplay(42), null);
  assert.equal(C.parseReplay({ toString: () => 'RSAVE1' }), null);
});

test('non canonical base64 bodies are rejected even with a matching checksum', () => {
  // Build a payload whose JSON decodes but whose body is re-encoded differently.
  const json = JSON.stringify({ v: 1, seed: 'S', length: 0, meta: {}, changes: [] });
  const canonical = C.base64Encode(json);
  // Insert whitespace inside the body; signature over the raw json still matches.
  const spaced = canonical.slice(0, 4) + ' ' + canonical.slice(4);
  const token = 'RSAVE1.' + spaced + '.' + C.fnv1a(json);
  assert.equal(C.parseReplay(token), null);
  // A lowercase checksum of a correct body is rejected (checksum must be lowercase hex).
  const good = C.serializeReplay({ seed: 'S', frames: [] });
  const parts = good.split('.');
  assert.equal(C.parseReplay(parts[0] + '.' + parts[1] + '.' + parts[2].toUpperCase()), null);
});

/* ------------------------------------------------------------------ */
/* B. Bit-identical determinism                                         */
/* ------------------------------------------------------------------ */

test('identical seeds and inputs produce bit-identical digests across runs', () => {
  const rng = new C.RNG('drive');
  for (const seed of ['RETROSAVE-1986', 'S', 'MiXeD café 水 🙂', 'a'.repeat(128)]) {
    const frames = Array.from({ length: 700 }, () => rng.int(0, 127));
    const a = runFrames(seed, frames);
    const b = runFrames(seed, frames);
    assert.equal(C.simulationDigest(a), C.simulationDigest(b), 'digest diverged for seed ' + JSON.stringify(seed));
    assert.equal(a.score, b.score);
    assert.equal(a.frame, b.frame);
    assert.equal(a.status, b.status);
  }
});

test('the same run verifies identically every time', () => {
  const frames = Array.from({ length: 900 }, (_, i) => (i % 40 < 20 ? C.INPUT.RIGHT | C.INPUT.SHOOT : C.INPUT.DOWN));
  const sim = runFrames('Repeat', frames);
  const token = C.serializeReplay({ seed: 'Repeat', frames, meta: { engineVersion: C.ENGINE_VERSION, stateDigest: C.simulationDigest(sim), score: sim.score, level: sim.levelIndex + 1 } });
  const first = C.verifyReplay(token);
  const second = C.verifyReplay(token);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(first.stateMatches, true);
  assert.equal(first.scoreMatches, true);
  assert.equal(first.levelMatches, true);
});

test('simulation digests track every state field that affects play', () => {
  const base = C.makeSim('D');
  const digest = C.simulationDigest(base);
  for (const mutate of [
    s => { s.score += 1; }, s => { s.lives -= 1; }, s => { s.frame += 1; },
    s => { s.player.x += 0.01; }, s => { s.player.hp -= 1; }, s => { s.player.invuln = 3; },
    s => { s.player.facing = { x: 0, y: -1 }; }, s => { s.levelIndex += 1; },
    s => { s.bullets.push({ x: 1, y: 1, vx: 0, vy: 0, life: 9 }); },
    s => { s.level.tiles[0] = C.TILE.FLOOR; },
    s => { s.level.enemies.push({ x: 2, y: 2, hp: 1, kind: 'GRUNT' }); },
    s => { s.level.pickups.push({ x: 2, y: 2, kind: 'BONUS' }); },
    s => { s.status = 'win'; },
  ]) {
    const copy = C.makeSim('D');
    mutate(copy);
    assert.notEqual(C.simulationDigest(copy), digest, 'digest missed a state change');
  }
});

test('event queues never influence the digest or future frames', () => {
  const a = C.makeSim('E');
  const b = C.makeSim('E');
  C.stepSim(a, C.INPUT.SHOOT);
  C.stepSim(b, C.INPUT.SHOOT);
  b.events.length = 0;
  a.events.push({ type: 'noise' });
  assert.equal(C.simulationDigest(a), C.simulationDigest(b));
  C.stepSim(a, 0); C.stepSim(b, 0);
  assert.equal(C.simulationDigest(a), C.simulationDigest(b));
});

test('verifyReplay consumes frames only while playing and reports the tail', () => {
  // Seed 'V79' has a six tile route to an enemy; steering into it kills the run.
  const target = { x: 31, y: 16 };
  const sim = C.makeSim('V79');
  const frames = [];
  let guard = 0;
  while (sim.status === 'playing' && guard++ < 6000) {
    const dx = Math.sign(target.x + 0.5 - sim.player.x);
    const dy = Math.sign(target.y + 0.5 - sim.player.y);
    const mask = (dy < 0 ? 1 : dy > 0 ? 2 : 0) | (dx < 0 ? 4 : dx > 0 ? 8 : 0);
    frames.push(mask);
    C.stepSim(sim, mask);
    sim.events.length = 0;
  }
  assert.equal(sim.status, 'gameover');
  const deathFrame = frames.length;
  const token = C.serializeReplay({ seed: 'V79', frames: frames.concat([0, 0, 0, 0, 0]) });
  const report = C.verifyReplay(token);
  assert.equal(report.valid, true);
  assert.equal(report.executedFrames, deathFrame);
  assert.equal(report.trailingFrames, 5);
  assert.equal(report.final.status, 'gameover');
});

test('verifyReplay flags engine mismatches without declaring the token invalid', () => {
  const token = C.serializeReplay({ seed: 'S', frames: [0], meta: { engineVersion: '0.0.0' } });
  const report = C.verifyReplay(token);
  assert.equal(report.valid, true);
  assert.equal(report.engineCompatible, false);
  assert.match(report.error, /engine version/);
});

test('serializeReplay embeds only schema fields and rejects deep meta', () => {
  const token = C.serializeReplay({ seed: 'S', frames: [1], meta: { extra: 'kept', score: 5 } });
  const parsed = C.parseReplay(token);
  assert.deepEqual(parsed.meta, { extra: 'kept', score: 5 });
  assert.throws(() => C.serializeReplay({ seed: 'S', frames: [1], meta: { note: 'x'.repeat(5000) } }));
});

/* ------------------------------------------------------------------ */
/* C. Frame compression edges                                           */
/* ------------------------------------------------------------------ */

test('compressFrames handles boundary masks and single frames', () => {
  assert.deepEqual(C.compressFrames([127]), [[0, 127]]);
  assert.deepEqual(C.compressFrames([0, 127, 0]), [[1, 127], [2, 0]]);
  assert.deepEqual(C.compressFrames([]), []);
  assert.throws(() => C.compressFrames('x'), TypeError);
  assert.throws(() => C.compressFrames([0, null]), RangeError);
  assert.throws(() => C.compressFrames([0, 128]), RangeError);
});

test('expandFrames honours length limits and change ordering', () => {
  assert.deepEqual(C.expandFrames([[2, 9]], 3), [0, 0, 9]);
  assert.deepEqual(C.expandFrames([[0, 9], [2, 1]], 3), [9, 9, 1]);
  assert.deepEqual(C.expandFrames([], 0), []);
  assert.throws(() => C.expandFrames([[0, 1]], 0), TypeError);
  assert.throws(() => C.expandFrames([[0, 1], [0, 2]], 2), RangeError);
  assert.throws(() => C.expandFrames([[2, 1], [1, 2]], 4), RangeError);
  assert.throws(() => C.expandFrames(null, 1), TypeError);
  assert.throws(() => C.expandFrames([[0, 1, 2]], 4), TypeError);
});

test('compress and expand are inverse on dense adversarial streams', () => {
  for (const frames of [
    [127], [0], [1, 0, 1, 0, 1],
    Array.from({ length: 300 }, (_, i) => (i * 37) % 128),
    Array.from({ length: 300 }, () => 64),
  ]) {
    assert.deepEqual(C.expandFrames(C.compressFrames(frames), frames.length), frames);
  }
});

/* ------------------------------------------------------------------ */
/* D. RNG hardening                                                     */
/* ------------------------------------------------------------------ */

test('RNG state stays an unsigned 32-bit integer over long streams', () => {
  const r = new C.RNG('state');
  for (let i = 0; i < 5000; i += 1) {
    r.next();
    assert.equal(r.state >>> 0, r.state);
    assert.ok(Number.isInteger(r.state));
  }
});

test('RNG numeric seeds normalize to uint32 and match across constructions', () => {
  assert.equal(new C.RNG(-1).state, 0xffffffff);
  assert.equal(new C.RNG(2 ** 32 + 5).state, 5);
  assert.equal(new C.RNG(42).next(), new C.RNG(42).next());
});

test('RNG fork produces an independent child stream', () => {
  const parent = new C.RNG('p');
  parent.next();
  const before = parent.state;
  const child = parent.fork('c');
  child.next(); child.next();
  assert.equal(parent.state, before, 'fork must not disturb the parent');
  const a = parent.fork('c'); const b = parent.fork('c');
  assert.equal(a.next(), b.next(), 'same label and state fork identically');
});

test('RNG.int covers degenerate and wide ranges without overflow', () => {
  const r = new C.RNG('wide');
  assert.equal(r.int(0, 0), 0);
  assert.equal(r.int(-5, -5), -5);
  for (let i = 0; i < 2000; i += 1) {
    const v = r.int(-0x7fffffff, 0x7fffffff);
    assert.ok(v >= -0x7fffffff && v <= 0x7fffffff);
  }
  assert.throws(() => r.int(1, 0x7fffffff + 1), RangeError);
  assert.throws(() => r.int(-0x80000000, 0), RangeError);
});

test('RNG.float and chance reject inverted or non-finite ranges', () => {
  const r = new C.RNG('ranges');
  assert.throws(() => r.float(5, 1), RangeError);
  assert.throws(() => r.float(0, Infinity), TypeError);
  assert.throws(() => r.float(-Infinity, 1), TypeError);
  assert.throws(() => r.float(NaN, 1), TypeError);
  assert.throws(() => r.chance(-0.1), RangeError);
  assert.throws(() => r.chance(1.1), RangeError);
  assert.throws(() => r.chance('0.5'), TypeError);
});

/* ------------------------------------------------------------------ */
/* E. Base64 and checksum edges                                         */
/* ------------------------------------------------------------------ */

test('base64 round trips every ASCII byte', () => {
  let s = '';
  for (let i = 0; i < 128; i += 1) s += String.fromCharCode(i);
  assert.equal(C.base64Decode(C.base64Encode(s)), s);
  assert.equal(C.base64Encode(s).length % 4, 0);
});

test('base64Decode rejects wrong modulo lengths and stray padding', () => {
  for (const bad of ['A', 'AB===', 'AB=C', '=AAA', 'AAA', 'A A', 'A-A', 'A_A', 'ABCD=']) {
    assert.throws(() => C.base64Decode(bad), undefined, 'accepted ' + JSON.stringify(bad));
  }
});

test('fnv1a is a pure function of the input string', () => {
  assert.equal(C.fnv1a('digest'), C.fnv1a('digest'));
  assert.notEqual(C.fnv1a('digest'), C.fnv1a('digesu'));
  assert.match(C.fnv1a('水🙂'), /^[0-9a-f]{8}$/);
});

/* ------------------------------------------------------------------ */
/* F. Sprite pipeline hardening                                         */
/* ------------------------------------------------------------------ */

test('sprite row parser accepts every byte boundary value', () => {
  assert.equal(C.parseSpriteMask(['0', '00', 'ff', 'FF', '11111111', '00000001', 'a', 'F']).hex, '00/00/ff/ff/ff/01/0a/0f');
  assert.equal(C.parseSpriteMask([0, 255, 128, 64, 32, 16, 8, 4]).hex, '00/ff/80/40/20/10/08/04');
});

test('sprite parser rejects non byte numbers and malformed tokens', () => {
  for (const bad of [[256], [255.5], ['0x1f'], [' f f'], ['123456789'], [null], [undefined], [{}], [[]], [NaN], [Infinity]]) {
    const rows = Array(8).fill('00'); rows[3] = bad[0];
    assert.throws(() => C.parseSpriteMask(rows), undefined, 'accepted ' + JSON.stringify(bad[0]));
  }
});

test('sprite mask sources reject non container inputs', () => {
  for (const bad of [7, null, undefined, {}, true, () => {}]) {
    assert.throws(() => C.parseSpriteMask(bad), /string or array/);
  }
});

test('sprite transforms reject short rows and ragged shapes', () => {
  const ragged = Array.from({ length: 8 }, () => Array(8).fill(0));
  ragged[4] = [0, 1];
  for (const op of [C.encodeSpriteMask, C.countBits, C.rotateSprite, p => C.flipSprite(p, 'x')]) {
    assert.throws(() => op(ragged), /8 cells/);
  }
  const short = Array.from({ length: 7 }, () => Array(8).fill(0));
  assert.throws(() => C.encodeSpriteMask(short), /8 rows/);
});

test('sprite sheet validator enforces every field bound', () => {
  const hex = C.DEFAULT_SPRITES.player;
  const base = { schema: 'retrosave/sprite', version: 1, name: 'N', width: 8, height: 8, rows: hex.split('/'), hex, palette: '#0a0b0c' };
  for (const bad of [
    { name: 'x'.repeat(25) }, { name: '  ' }, { name: 42 }, { name: 'bad\ttab' },
    { width: 7 }, { height: 9 }, { palette: '#12345' }, { palette: '#1234567' },
    { palette: '123456' }, { palette: '#GGGGGG' }, { rows: '3c' }, { rows: [] },
    { hex: '3c/7e/db/ff/ff/db/7e/3d' },
  ]) {
    assert.throws(() => C.validateSpriteSheet({ ...base, ...bad }), undefined, 'accepted ' + JSON.stringify(bad));
  }
  // Name is trimmed and palette is lowercased on success.
  const ok = C.validateSpriteSheet({ ...base, name: '  Pad  ', palette: '#AABBCC' });
  assert.equal(ok.name, 'Pad');
  assert.equal(ok.palette, '#aabbcc');
});

test('sprite import enforces the 8192 character cap and JSON type', () => {
  assert.throws(() => C.importSpriteSheet('x'.repeat(8193)));
  const sheet = C.exportSpriteSheet({ schema: 'retrosave/sprite', version: 1, name: 'N', width: 8, height: 8, rows: C.DEFAULT_SPRITES.wall.split('/'), hex: C.DEFAULT_SPRITES.wall, palette: '#101010' });
  assert.ok(sheet.length < 8192);
  assert.equal(C.importSpriteSheet(sheet).name, 'N');
  for (const bad of ['[]', '42', '"s"', 'null', '{']) assert.throws(() => C.importSpriteSheet(bad));
  assert.throws(() => C.importSpriteSheet(8192));
});

/* ------------------------------------------------------------------ */
/* G. Level, path, and collision edges                                  */
/* ------------------------------------------------------------------ */

test('level options reject non objects and wrong floor indexes', () => {
  assert.throws(() => C.generateLevel('S', 0, []), TypeError);
  assert.throws(() => C.generateLevel('S', 0, 'x'), TypeError);
  for (const idx of [-1, 12, 2.5, '0', null]) assert.throws(() => C.generateLevel('S', idx));
  for (const seed of ['', ' ', 'x'.repeat(129), 'a\nb', 9]) assert.throws(() => C.generateLevel(seed, 0));
});

test('every generated exit and spawn is reachable on all 12 floors', () => {
  for (const seed of ['ReachA', 'ReachB', '水-seed']) {
    for (let i = 0; i < 12; i += 1) {
      const lv = C.generateLevel(seed, i);
      const path = C.findPath(lv);
      assert.ok(path, 'no path on floor ' + i + ' of ' + seed);
      assert.deepEqual(path[0], lv.spawn);
      assert.deepEqual(path[path.length - 1], lv.exit);
      assert.ok(C.levelReachable(lv).connected);
    }
  }
});

test('findPath returns a one tile route for identical endpoints', () => {
  const lv = C.generateLevel('P', 0);
  assert.deepEqual(C.findPath(lv, lv.spawn, lv.spawn), [lv.spawn]);
  assert.equal(C.findPath(lv, { x: 0, y: 0 }, lv.exit), null);
  assert.equal(C.findPath(lv, lv.spawn, { x: -1, y: -1 }), null);
});

test('tileAt treats fractional and missing tiles as walls', () => {
  const lv = C.generateLevel('T', 0);
  assert.equal(C.tileAt(lv, 1.5, 2), C.TILE.WALL);
  assert.equal(C.tileAt(lv, 2, 1.5), C.TILE.WALL);
  lv.tiles[idx2(lv, 2, 2)] = undefined;
  assert.equal(C.tileAt(lv, 2, 2), C.TILE.WALL);
  function idx2(l, c, r) { return r * l.width + c; }
});

test('moveRect refuses oversize moves and non function blockers', () => {
  const r = { x: 0, y: 0, w: 1, h: 1 };
  assert.throws(() => C.moveRect(r, 1024.5, 0, () => false), RangeError);
  assert.throws(() => C.moveRect(r, 0, -2000, () => false), RangeError);
  assert.throws(() => C.moveRect(r, 1, 0, null), RangeError);
  assert.throws(() => C.moveRect(r, 1, 0, {}), RangeError);
  assert.throws(() => C.moveRect({ x: 0, y: 0, w: 0, h: 1 }, 1, 0, () => false), RangeError);
  assert.throws(() => C.moveRect({ x: NaN, y: 0, w: 1, h: 1 }, 1, 0, () => false), TypeError);
  assert.deepEqual(C.moveRect(r, 1024, 0, () => false).x, 1024);
});

test('moveRect cannot tunnel through thin walls on either axis', () => {
  const level = arena();
  level.tiles[2 * level.width + 4] = C.TILE.WALL; // vertical bar at (4,2)
  level.tiles[1 * level.width + 4] = C.TILE.WALL;
  level.tiles[3 * level.width + 4] = C.TILE.WALL;
  const blocked = rect => C.tileBlocked(level, rect);
  const r = { x: 2.1, y: 1.6, w: 0.5, h: 0.5 };
  const out = C.moveRect(r, 6, 0, blocked);
  assert.ok(out.x + out.w <= 4, 'tunneled the wall to ' + out.x);
  const out2 = C.moveRect(r, -4, 0, blocked);
  assert.ok(out2.x >= 1, 'tunneled backwards');
});

test('tileBlocked requires positive dimensions', () => {
  const lv = arena();
  assert.throws(() => C.tileBlocked(lv, { x: 1, y: 1, w: 0, h: 1 }), RangeError);
  assert.throws(() => C.tileBlocked(lv, { x: 1, y: 1, w: 1, h: -2 }), RangeError);
  assert.throws(() => C.tileBlocked(lv, { x: 1, y: 1, w: 'a', h: 1 }), TypeError);
});

/* ------------------------------------------------------------------ */
/* H. Simulation mechanics                                              */
/* ------------------------------------------------------------------ */

test('input masks outside 0-127 never reach the simulation', () => {
  const sim = C.makeSim('M');
  for (const bad of [-1, 128, 255, 1.5, '8', null, undefined, {}]) {
    assert.throws(() => C.stepSim(sim, bad), undefined, 'accepted mask ' + JSON.stringify(bad));
  }
  assert.equal(sim.frame, 0, 'rejected masks must not advance the frame');
});

test('movement is axis aligned, diagonal normalized, and wall clamped', () => {
  const sim = arenaSim();
  C.stepSim(sim, C.INPUT.RIGHT);
  const stepX = sim.player.x - 2.5;
  assert.ok(Math.abs(stepX - 4.2 / 60) < 1e-12);
  assert.equal(sim.player.y, 2.5);
  const diag = arenaSim();
  C.stepSim(diag, C.INPUT.RIGHT | C.INPUT.DOWN);
  const dist = Math.hypot(diag.player.x - 2.5, diag.player.y - 2.5);
  assert.ok(Math.abs(dist - 4.2 / 60) < 1e-12, 'diagonal speed changed');
  const wall = arenaSim(); wall.player.x = 6.9; wall.player.y = 2.5;
  for (let i = 0; i < 60; i += 1) C.stepSim(wall, C.INPUT.RIGHT);
  assert.ok(wall.player.x + wall.player.w / 2 <= 8, 'escaped the right wall');
});

test('facing tracks the last movement direction and survives idle frames', () => {
  const sim = arenaSim();
  C.stepSim(sim, C.INPUT.UP);
  assert.deepEqual(sim.player.facing, { x: 0, y: -1 });
  C.stepSim(sim, 0);
  assert.deepEqual(sim.player.facing, { x: 0, y: -1 });
  C.stepSim(sim, C.INPUT.SHOOT);
  const b = sim.bullets[0];
  assert.equal(b.vx, 0);
  assert.ok(b.vy < 0, 'bullet should travel the faced direction');
});

test('shoot cadence fires exactly every twelve frames while held', () => {
  const sim = arenaSim();
  sim.player.x = 2.5; sim.player.y = 2.5;
  for (let i = 0; i < 25; i += 1) C.stepSim(sim, C.INPUT.SHOOT);
  assert.equal(sim.bullets.length, 3, 'expected shots on frames 1, 13, and 25');
  assert.equal(sim.player.fireCooldown, 12);
});

test('dash triples the step, grants ten frames of invulnerability, and cools down', () => {
  const sim = arenaSim();
  const x0 = sim.player.x;
  C.stepSim(sim, C.INPUT.RIGHT | C.INPUT.DASH);
  assert.ok(Math.abs((sim.player.x - x0) - 4.2 * 3.2 / 60) < 1e-12);
  assert.equal(sim.player.dashCooldown, 60);
  // No second dash while cooling down.
  C.stepSim(sim, C.INPUT.RIGHT | C.INPUT.DASH);
  assert.equal(sim.player.dashCooldown, 59);
  const walked = sim.player.x - x0;
  for (let i = 0; i < 58; i += 1) C.stepSim(sim, C.INPUT.RIGHT | C.INPUT.DASH);
  assert.equal(sim.player.dashCooldown, 1);
  const walkedAfter = sim.player.x - x0;
  assert.ok(Math.abs(walkedAfter - walked - 58 * 4.2 / 60) < 1e-9, 'dashed again before cooldown');
  // Cooldown expires: the next held dash triples the step again.
  C.stepSim(sim, C.INPUT.RIGHT | C.INPUT.DASH);
  assert.equal(sim.player.dashCooldown, 60);
  assert.ok(Math.abs((sim.player.x - (x0 + walkedAfter)) - 4.2 * 3.2 / 60) < 1e-12, 'dash did not retriple');
});

test('dashing in place still burns the cooldown and grants invulnerability', () => {
  const sim = arenaSim();
  C.stepSim(sim, C.INPUT.DASH);
  assert.equal(sim.player.dashCooldown, 60);
  assert.equal(sim.player.invuln, 10);
  assert.equal(sim.player.x, 2.5);
});

test('contact invulnerability lasts exactly forty five frames', () => {
  const sim = arenaSim();
  sim.level.enemies = [{ x: 2, y: 2, hp: 9, kind: 'GRUNT' }];
  C.stepSim(sim, 0);
  assert.equal(sim.player.hp, 2);
  assert.equal(sim.player.invuln, 45);
  for (let i = 0; i < 44; i += 1) C.stepSim(sim, 0);
  assert.equal(sim.player.hp, 2, 'hurt during invulnerability');
  C.stepSim(sim, 0);
  assert.equal(sim.player.hp, 1, 'should be vulnerable after 45 frames');
});

test('health pickups cap at five hit points and score pickups pay out', () => {
  const sim = arenaSim();
  sim.player.hp = 5;
  sim.level.pickups = [
    { x: 2, y: 2, kind: 'HEALTH' },
    { x: 2, y: 2, kind: 'SCORE' },
    { x: 2, y: 2, kind: 'BONUS' },
  ];
  const s0 = sim.score;
  C.stepSim(sim, 0);
  assert.equal(sim.player.hp, 5, 'health pickup exceeded the cap');
  assert.equal(sim.score, s0 + 250 + 100 + 1);
  assert.ok(sim.level.pickups.every(p => p.taken));
});

test('kills, boss damage, and exit reveal pay the exact bounties', () => {
  const sim = arenaSim();
  sim.player.x = 1.5; sim.player.y = 1.5;
  sim.level.enemies = [{ x: 3, y: 1, hp: 1, kind: 'GRUNT' }];
  sim.level.boss = { x: 5, y: 3, hp: 2, kind: 'WARDEN' };
  sim.bullets = [
    { x: 3.5, y: 1.5, vx: 0, vy: 0, life: 4 },
    { x: 5.5, y: 3.5, vx: 0, vy: 0, life: 4 },
  ];
  const s0 = sim.score;
  C.stepSim(sim, 0);
  assert.equal(sim.level.enemies[0].dead, true);
  assert.equal(sim.level.boss.hp, 1, 'boss strike must survive');
  assert.equal(sim.score, s0 + 125 + 15 + 1);
  sim.bullets = [{ x: 5.5, y: 3.5, vx: 0, vy: 0, life: 4 }];
  C.stepSim(sim, 0);
  assert.equal(sim.level.boss.dead, true, 'second strike kills the boss');
  assert.equal(sim.score, s0 + 125 + 15 + 15 + 1500 + 2);
  assert.equal(sim.level.tiles[sim.level.exit.y * sim.level.width + sim.level.exit.x], C.TILE.EXIT);
});

test('bullets die on walls and when their lifetime expires', () => {
  const sim = arenaSim();
  sim.bullets = [
    { x: 7.9, y: 2.5, vx: 0.2, vy: 0, life: 50 },
    { x: 2.5, y: 2.5, vx: 0, vy: 0, life: 1 },
  ];
  C.stepSim(sim, 0);
  assert.equal(sim.bullets.length, 0);
});

test('death respawns on the same floor with cleared bullets and three hit points', () => {
  const sim = C.makeSim('Respawn');
  sim.lives = 2; sim.player.hp = 1;
  sim.level.enemies = [{ x: Math.floor(sim.player.x), y: Math.floor(sim.player.y), hp: 9, kind: 'GRUNT' }];
  sim.bullets = [{ x: 1, y: 1, vx: 0, vy: 0, life: 5 }];
  const lvl = sim.level;
  C.stepSim(sim, 0);
  assert.equal(sim.lives, 1);
  assert.equal(sim.status, 'playing');
  assert.equal(sim.level, lvl, 'respawn must stay on the same floor');
  assert.equal(sim.player.x, lvl.spawn.x + 0.5);
  assert.equal(sim.player.hp, 3);
  assert.equal(sim.player.invuln, 90);
  assert.equal(sim.bullets.length, 0);
});

test('exit transition pays the floor bonus and advances deterministically', () => {
  const sim = C.makeSim('Exit');
  const next = C.generateLevel(sim.seed, 1);
  sim.level.enemies = [];
  sim.player.x = sim.level.exit.x + 0.5;
  sim.player.y = sim.level.exit.y + 0.5;
  const s0 = sim.score;
  C.stepSim(sim, 0);
  assert.equal(sim.levelIndex, 1);
  assert.equal(sim.score, s0 + 500 + 1);
  assert.equal(sim.player.x, next.spawn.x + 0.5);
  assert.equal(sim.player.y, next.spawn.y + 0.5);
  assert.equal(sim.clearedFloors, 1);
});

test('terminal simulations ignore all further inputs', () => {
  for (const status of ['gameover', 'win']) {
    const sim = C.makeSim('T');
    sim.status = status;
    const frozen = C.simulationDigest(sim);
    C.stepSim(sim, C.INPUT.RIGHT | C.INPUT.SHOOT | C.INPUT.DASH);
    assert.equal(C.simulationDigest(sim), frozen, status + ' sim mutated');
  }
});

test('a replayed run matches a live run frame for frame', () => {
  const frames = Array.from({ length: 400 }, (_, i) => (i % 10 === 0 ? C.INPUT.DASH | C.INPUT.RIGHT : i % 3));
  const live = runFrames('Parity', frames);
  const replay = runFrames('Parity', frames);
  assert.equal(C.simulationDigest(live), C.simulationDigest(replay));
  const report = C.verifyReplay(C.serializeReplay({ seed: 'Parity', frames, meta: { stateDigest: C.simulationDigest(live) } }));
  assert.equal(report.stateMatches, true);
});

/* ------------------------------------------------------------------ */
/* I. Scores and formatting                                             */
/* ------------------------------------------------------------------ */

test('formatTime enforces integer frames and formats the one hour cap', () => {
  assert.equal(C.formatTime(C.MAX_REPLAY_FRAMES), '60:00.00');
  assert.throws(() => C.formatTime(-1), RangeError);
  assert.throws(() => C.formatTime(1.5), RangeError);
  assert.throws(() => C.formatTime('60'), RangeError);
  assert.throws(() => C.formatTime(NaN), RangeError);
  assert.equal(C.formatTime(3599), '00:59.98');
});

test('score initials normalize case, spaces, digits, and truncation', () => {
  assert.equal(C.parseScore(C.serializeScore({ name: 'ab c' })).name, 'AB ');
  assert.equal(C.parseScore(C.serializeScore({ name: '9' })).name, '9');
  assert.equal(C.parseScore(C.serializeScore({ name: '     ' })).name, 'AAA');
  assert.equal(C.parseScore(C.serializeScore({ name: 'a1b2' })).name, 'A1B');
  assert.throws(() => C.serializeScore({ name: '<>' }));
  assert.throws(() => C.serializeScore({ name: 99 }));
});

test('score fields enforce their full numeric and text bounds', () => {
  assert.ok(C.parseScore(C.serializeScore({ score: 0x7fffffff })));
  assert.ok(C.parseScore(C.serializeScore({ level: 12 })));
  assert.throws(() => C.serializeScore({ level: 12.5 }));
  assert.throws(() => C.serializeScore({ score: 0x80000000 }));
  assert.throws(() => C.serializeScore({ timeFrames: 216001 }));
  // Empty seed and empty date are legal; wrong types are not.
  assert.equal(C.parseScore(C.serializeScore({ seed: '', date: '' })).seed, '');
  for (const bad of [{ seed: 5 }, { date: '2026-13-40' }, { date: 'nov 15' }, { date: '2026/11/15' }]) {
    assert.throws(() => C.serializeScore(bad));
  }
});

test('valid score dates accept leap days and reject impossible dates', () => {
  assert.equal(C.parseScore(C.serializeScore({ date: '2024-02-29' })).date, '2024-02-29');
  for (const d of ['2023-02-29', '2026-04-31', '2026-00-10', '2026-01-00', '15-11-2026']) {
    assert.throws(() => C.serializeScore({ date: d }), undefined, 'accepted date ' + d);
  }
});

/* ------------------------------------------------------------------ */
/* J. DOM: CSP, hygiene, and page audit                                 */
/* ------------------------------------------------------------------ */

test('the page ships a restrictive content security policy and local icon', () => {
  const page = createPage(__dirname);
  const meta = page.document.querySelector('meta[http-equiv="Content-Security-Policy"]');
  assert.ok(meta, 'missing CSP meta');
  const csp = meta.getAttribute('content');
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /style-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|\*/);
  const icon = page.document.querySelector('link[rel="icon"]');
  assert.ok(icon, 'missing favicon');
  assert.match(icon.getAttribute('href'), /^data:image\/svg\+xml,/);
  auditPage(page);
});

test('shipped files contain no smart dashes, smooth scroll, or tooling mentions', () => {
  const dash = new RegExp('[\\u2013\\u2014]');
  const tooling = new RegExp(['chat', 'gpt'].join('') + '|' + ['co', 'pilot'].join('') + '|' +
    ['clau', 'de'].join('') + '|' + ['anthro', 'pic'].join('') + '|' + ['open', 'ai'].join('') + '|' +
    ['de', 'vin'].join('') + '\\b|generated\\s+by|' + ['ai', 'assisted'].join('-'), 'i');
  for (const file of ['index.html', 'style.css', 'game.js', 'README.md']) {
    const text = fs.readFileSync(path.join(__dirname, file), 'utf8');
    assert.doesNotMatch(text, dash, file + ' has a smart dash');
    assert.doesNotMatch(text, new RegExp('scroll-' + 'behavior'), file + ' enables smooth scrolling');
    assert.doesNotMatch(text, tooling, file + ' mentions tooling');
  }
});

/* ------------------------------------------------------------------ */
/* K. DOM: WCAG 2.1.4 focus guards                                      */
/* ------------------------------------------------------------------ */

test('single character shortcuts stay inert while a button has focus', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  const btn = page.document.querySelector('[data-act="scores"]');
  btn.focus();
  assert.equal(page.document.activeElement, btn);
  const sim = game.sim;
  page.key('KeyE', 'keydown', btn);
  assert.equal(game.mode, 'play', 'E opened the editor from a focused button');
  page.key('KeyV', 'keydown', btn);
  assert.equal(game.mode, 'play', 'V opened the visualizer from a focused button');
  page.key('KeyP', 'keydown', btn);
  assert.equal(game.mode, 'play', 'P paused from a focused button');
  page.key('Period', 'keydown', btn);
  assert.equal(game.mode, 'play', '. stepped a frame from a focused button');
  assert.equal(game.sim, sim, 'sim was replaced');
  assert.equal(sim.frame, 0, 'frame advanced by a guarded key');
});

test('movement character keys do not record input while a button has focus', () => {
  const page = createPage(__dirname);
  page.flushFrame();
  const game = page.window.RetroSave.Game;
  const btn = page.document.querySelector('[data-act="scores"]');
  for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyJ', 'KeyZ', 'KeyK', 'KeyX', 'Space']) {
    page.key(code, 'keydown', btn);
    page.flushFrame();
    assert.equal(game.frames.at(-1), 0, code + ' recorded input while a button had focus');
    page.key(code, 'keyup', btn);
  }
});

test('non character keys still reach the game while a control has focus', () => {
  const page = createPage(__dirname);
  page.flushFrame();
  const game = page.window.RetroSave.Game;
  const btn = page.document.querySelector('[data-act="scores"]');
  page.key('ArrowRight', 'keydown', btn);
  page.flushFrame();
  assert.equal(game.frames.at(-1), C.INPUT.RIGHT, 'arrow key blocked by the guard');
  page.key('ArrowRight', 'keyup', btn);
  page.key('Escape', 'keydown', btn);
  assert.equal(game.mode, 'pause', 'Escape blocked by the guard');
});

test('Enter and Space on focused buttons never trigger game actions', () => {
  const page = createPage(__dirname);
  page.flushFrame();
  const game = page.window.RetroSave.Game;
  const btn = page.document.querySelector('[data-act="scores"]');
  page.key('Enter', 'keydown', btn);
  page.key('Space', 'keydown', btn);
  page.flushFrame();
  assert.equal(game.mode, 'play', 'Enter or Space activated a game shortcut');
  assert.equal(game.frames.at(-1), 0, 'Space fired the weapon');
});

test('keys aimed at a link do not trigger shortcuts', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  const link = page.document.querySelector('a.ds-link');
  link.focus();
  const sim = game.sim;
  page.key('Enter', 'keydown', link);
  page.key('KeyE', 'keydown', link);
  page.key('Space', 'keydown', link);
  assert.equal(game.sim, sim, 'Enter on a link restarted the run');
  assert.equal(game.mode, 'play');
});

test('nested content inside a control is still guarded', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  const btn = page.document.querySelector('[data-act="scores"]');
  const span = page.document.createElement('span');
  btn.appendChild(span);
  page.key('KeyE', 'keydown', span);
  assert.equal(game.mode, 'play', 'shortcut fired through a nested target');
});

test('mouse activation returns focus to the page; keyboard activation keeps it', () => {
  const page = createPage(__dirname);
  const btn = page.document.querySelector('[data-act="scores"]');
  btn.focus();
  assert.equal(page.document.activeElement, btn);
  page.fire(btn, 'click', { detail: 1 });
  assert.equal(page.document.activeElement, page.document.body, 'mouse click left focus on the button');
  const btn2 = page.document.querySelector('[data-act="editor"]');
  btn2.focus();
  page.fire(btn2, 'click', { detail: 0 });
  assert.equal(page.document.activeElement, btn2, 'keyboard activation must keep focus');
});

test('typing targets keep the full guard: every game key is swallowed', () => {
  const page = createPage(__dirname);
  page.flushFrame();
  const game = page.window.RetroSave.Game;
  const input = page.get('seedInput');
  for (const code of ['KeyE', 'KeyV', 'KeyM', 'KeyP', 'Period', 'Space', 'ArrowRight', 'ShiftLeft', 'Escape']) {
    page.key(code, 'keydown', input);
  }
  assert.equal(game.mode, 'play', 'a typing target leaked a game key');
  page.flushFrame();
  assert.equal(game.frames.at(-1), 0);
});

test('Enter inside the seed field starts the typed seed only', () => {
  const page = createPage(__dirname);
  const input = page.get('seedInput');
  input.value = 'Custom-Seed-9';
  page.key('Enter', 'keydown', input);
  assert.equal(page.window.RetroSave.Game.seed, 'Custom-Seed-9');
  page.get('seedInput').value = 'not\nok';
  page.key('Enter', 'keydown', input);
  assert.equal(page.window.RetroSave.Game.seed, 'Custom-Seed-9', 'invalid typed seed replaced the run');
});

/* ------------------------------------------------------------------ */
/* L. DOM: replay import atomicity                                      */
/* ------------------------------------------------------------------ */

test('a tampered token leaves every piece of live state untouched', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  page.window.RetroSave.step(0); page.window.RetroSave.step(C.INPUT.RIGHT);
  const sim = game.sim, seed = game.seed, frames = game.frames.length, mode = game.mode;
  const good = C.serializeReplay({ seed: 'Other', frames: [0, 0, 8] });
  const parts = good.split('.');
  for (const token of [
    parts[0] + '.' + parts[1] + '.deadbeef',
    'RSAVE2.' + parts[1] + '.' + parts[2],
    parts[0] + '.' + parts[1].slice(0, -2) + 'AA.' + parts[2],
    record({ v: 1, seed: 'Other', length: 3, meta: {}, changes: [[2, 8], [2, 9]] }),
    record({ v: 1, seed: 'Other', length: 3, meta: {}, changes: [[3, 8]] }),
    record({ v: 1, seed: '', length: 1, meta: {}, changes: [[0, 0]] }),
    'garbage', '', '   ',
  ]) {
    page.get('replayInput').value = token;
    action(page, 'import-replay');
    assert.equal(game.sim, sim, 'tampered token replaced the sim');
    assert.equal(game.seed, seed, 'tampered token replaced the seed');
    assert.equal(game.frames.length, frames, 'tampered token appended recorded input');
    assert.equal(game.mode, mode, 'tampered token changed the mode');
    assert.equal(game.isReplay, false);
    assert.match(page.get('replayReport').textContent, /rejected/i);
  }
});

test('a valid token atomically replaces the live run and restores metadata', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  page.window.RetroSave.step(0);
  const frames = [C.INPUT.RIGHT, C.INPUT.SHOOT, 0, 0];
  const ref = runFrames('Token', frames);
  const token = C.serializeReplay({ seed: 'Token', frames, meta: { engineVersion: C.ENGINE_VERSION, stateDigest: C.simulationDigest(ref), score: ref.score } });
  page.get('replayInput').value = token;
  action(page, 'import-replay');
  assert.equal(game.seed, 'Token');
  assert.equal(game.isReplay, true);
  assert.equal(game.replayFrames.length, 4);
  assert.equal(game.frames.length, 0, 'recording restarts for the replay');
  assert.equal(game.replayMeta.stateDigest, C.simulationDigest(ref));
  assert.equal(game.mode, 'play');
  assert.match(page.get('replayReport').textContent, /valid/i);
});

test('rejected starts never touch live state through the public handle', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  const sim = game.sim;
  for (const bad of ['', ' ', 'x'.repeat(129), 'ctl\nchar', 42]) {
    assert.equal(page.window.RetroSave.start(bad), false, 'accepted ' + JSON.stringify(bad));
    assert.equal(game.sim, sim);
  }
  // Bad replay arrays are rejected atomically too.
  for (const badFrames of [[128], ['x'], [0, null], {}, 'x']) {
    assert.equal(page.window.RetroSave.start('Good', badFrames), false);
    assert.equal(game.sim, sim);
  }
  assert.equal(page.window.RetroSave.start('Good', [0, 8]), true);
  assert.equal(game.isReplay, true);
});

test('inspect and copy reject bad tokens without touching the sim', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  const sim = game.sim;
  page.get('replayInput').value = 'RSAVE1.zzzz.zzzz';
  action(page, 'inspect-replay');
  assert.match(page.get('replayReport').textContent, /invalid/i);
  action(page, 'copy-replay');
  assert.match(page.get('replayReport').textContent, /rejected|invalid/i);
  assert.equal(game.sim, sim);
  assert.equal(game.mode, 'play');
});

test('finished replay playback reports digest agreement truthfully', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  const frames = [0, C.INPUT.RIGHT, 0];
  const ref = runFrames('Truth', frames);
  // Honest digest.
  page.get('replayInput').value = C.serializeReplay({ seed: 'Truth', frames, meta: { engineVersion: C.ENGINE_VERSION, stateDigest: C.simulationDigest(ref) } });
  action(page, 'import-replay');
  action(page, 'step-frame'); action(page, 'step-frame'); action(page, 'step-frame');
  assert.match(page.get('replayReport').textContent, /matches the reference/);
  // Dishonest digest.
  page.get('replayInput').value = C.serializeReplay({ seed: 'Truth', frames, meta: { engineVersion: C.ENGINE_VERSION, stateDigest: 'ffffffff' } });
  action(page, 'import-replay');
  action(page, 'step-frame'); action(page, 'step-frame'); action(page, 'step-frame');
  assert.match(page.get('replayReport').textContent, /does not match/);
});

/* ------------------------------------------------------------------ */
/* M. DOM: sprite editor bounds                                         */
/* ------------------------------------------------------------------ */

test('pixel painting rejects out of range, fractional, and NaN coordinates', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  action(page, 'editor');
  const before = C.encodeSpriteMask(game.editor.pixels);
  const grid = page.get('editorGrid');
  const realCell = grid.querySelector('.px');
  page.fire(realCell, 'pointerdown', { pointerId: 5 });
  // Drag onto a hostile element masquerading as a pixel cell.
  for (const coords of [['x', '0'], ['0', 'x'], ['9', '0'], ['0', '9'], ['-1', '0'], ['3.5', '0'], ['', '']]) {
    const fake = page.document.createElement('button');
    fake.setAttribute('class', 'px');
    fake.setAttribute('data-r', coords[0]);
    fake.setAttribute('data-c', coords[1]);
    page.document.pointElement = fake;
    assert.doesNotThrow(() => page.fire(grid, 'pointermove', { clientX: 1, clientY: 1 }), 'crashed on ' + JSON.stringify(coords));
  }
  page.window.dispatchEvent({ type: 'pointerup', pointerId: 5 });
  // The real pointerdown painted exactly one pixel; hostile drags painted none.
  const after = C.encodeSpriteMask(game.editor.pixels);
  assert.equal(C.countBits(game.editor.pixels), C.countBits(C.parseSpriteMask(before).pixels) + 1);
});

test('pointer drag paints across real cells and stops on pointerup', () => {
  const page = createPage(__dirname);
  action(page, 'editor');
  action(page, 'clear-editor');
  const grid = page.get('editorGrid');
  const cell = (r, c) => grid.querySelector('[data-r="' + r + '"][data-c="' + c + '"]');
  page.fire(cell(0, 0), 'pointerdown', { pointerId: 9 });
  assert.equal(page.window.RetroSave.Game.editor.pixels[0][0], 1);
  page.document.pointElement = cell(0, 3);
  page.fire(grid, 'pointermove', { clientX: 0, clientY: 0 });
  page.document.pointElement = cell(2, 3);
  page.fire(grid, 'pointermove', { clientX: 0, clientY: 0 });
  page.window.dispatchEvent({ type: 'pointerup', pointerId: 9 });
  page.document.pointElement = cell(5, 5);
  page.fire(grid, 'pointermove', { clientX: 0, clientY: 0 });
  const px = page.window.RetroSave.Game.editor.pixels;
  assert.equal(px[0][3], 1); assert.equal(px[2][3], 1); assert.equal(px[5][5], 0);
  assert.equal(C.encodeSpriteMask(px), page.get('editorHex').value);
});

test('keyboard activation toggles a pixel cell while mouse clicks do not double paint', () => {
  const page = createPage(__dirname);
  action(page, 'editor');
  action(page, 'clear-editor');
  const cell = page.get('editorGrid').querySelector('.px');
  page.fire(cell, 'click', { detail: 0 });
  assert.equal(page.window.RetroSave.Game.editor.pixels[0][0], 1, 'keyboard click did not paint');
  page.fire(cell, 'click', { detail: 1 });
  assert.equal(page.window.RetroSave.Game.editor.pixels[0][0], 1, 'mouse click double painted');
});

test('hex input rejects malformed masks without touching pixels', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  action(page, 'editor');
  const before = C.encodeSpriteMask(game.editor.pixels);
  for (const bad of ['zz/00/00/00/00/00/00/00', '3c/3c', '3c/3c/3c/3c/3c/3c/3c/3c/3c', '', 'not hex']) {
    page.get('editorHex').value = bad;
    action(page, 'load-hex');
    assert.equal(C.encodeSpriteMask(game.editor.pixels), before, 'bad hex mutated pixels');
  }
  page.get('editorHex').value = 'ff/81/81/81/81/81/81/ff';
  action(page, 'load-hex');
  assert.equal(C.encodeSpriteMask(game.editor.pixels), 'ff/81/81/81/81/81/81/ff');
});

test('sprite sheet import is atomic on conflict and applies clean sheets', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  action(page, 'editor');
  const beforePixels = C.encodeSpriteMask(game.editor.pixels);
  const conflict = { schema: 'retrosave/sprite', version: 1, name: 'Bad', width: 8, height: 8, rows: C.DEFAULT_SPRITES.boss.split('/'), hex: C.DEFAULT_SPRITES.player, palette: '#123123' };
  page.get('spriteJson').value = JSON.stringify(conflict);
  action(page, 'import-sprite');
  assert.equal(C.encodeSpriteMask(game.editor.pixels), beforePixels);
  const good = { schema: 'retrosave/sprite', version: 1, name: 'Clean', width: 8, height: 8, rows: C.DEFAULT_SPRITES.sentinel.split('/'), hex: C.DEFAULT_SPRITES.sentinel, palette: '#A0B1C2' };
  page.get('spriteJson').value = JSON.stringify(good);
  action(page, 'import-sprite');
  assert.equal(C.encodeSpriteMask(game.editor.pixels), C.DEFAULT_SPRITES.sentinel);
  assert.equal(game.editor.color, '#a0b1c2');
  assert.equal(page.get('editorName').value, 'Clean');
});

test('sprite export downloads sanitized names and round trips', async () => {
  const page = createPage(__dirname);
  action(page, 'editor');
  page.get('editorName').value = 'My Sprite';
  action(page, 'export-sprite');
  const download = page.document.downloads.at(-1);
  assert.equal(download.filename, 'retrosave-sprite-my-sprite.json');
  const sheet = C.importSpriteSheet(await page.blobs.get(download.href).text());
  assert.equal(sheet.hex, page.get('editorHex').value);
  assert.equal(sheet.name, 'My Sprite');
});

test('transform buttons preserve bit counts and editor state', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  action(page, 'editor');
  action(page, 'load-default');
  const bits = C.countBits(game.editor.pixels);
  action(page, 'rotate'); action(page, 'flip-x'); action(page, 'flip-y');
  assert.equal(C.countBits(game.editor.pixels), bits);
  action(page, 'clear-editor');
  assert.equal(C.countBits(game.editor.pixels), 0);
  assert.equal(page.get('editorHex').value, '00/00/00/00/00/00/00/00');
  action(page, 'fill-editor');
  assert.equal(page.get('editorHex').value, 'ff/ff/ff/ff/ff/ff/ff/ff');
});

test('the editor returns to the panel it was opened from', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  action(page, 'scores');
  assert.equal(game.mode, 'scores');
  action(page, 'editor');
  assert.equal(game.mode, 'editor');
  action(page, 'editor-back');
  assert.equal(game.mode, 'scores', 'editor-back forgot the origin panel');
  action(page, 'title');
  assert.equal(game.mode, 'play');
  page.key('KeyP', 'keydown', page.document.body);
  assert.equal(game.mode, 'pause');
  page.key('KeyE', 'keydown', page.document.body);
  assert.equal(game.mode, 'editor');
  page.key('KeyE', 'keydown', page.document.body);
  assert.equal(game.mode, 'pause', 'E shortcut forgot the origin panel');
});

test('score rows escape markup inside stored seeds', () => {
  const evil = C.serializeScore({ name: 'ABC', score: 10, level: 1, timeFrames: 60, seed: '<img src=x onerror=alert(1)>', date: '2026-11-15' });
  const page = createPage(__dirname, { storage: { 'retrosave.scores.v1': evil } });
  action(page, 'scores');
  const html = page.get('scoreList').innerHTML;
  assert.ok(!/<img/i.test(html), 'unescaped markup reached the score list');
  assert.match(html, /&lt;img/);
});

test('game completion with blocked storage does not crash or record', () => {
  const page = createPage(__dirname, { storageBlocked: true });
  const game = page.window.RetroSave.Game;
  game.sim.lives = 1; game.sim.player.hp = 1;
  game.sim.level.enemies = [{ x: Math.floor(game.sim.player.x), y: Math.floor(game.sim.player.y), hp: 3, kind: 'GRUNT' }];
  assert.doesNotThrow(() => page.window.RetroSave.step(0));
  assert.equal(game.sim.status, 'gameover');
  assert.equal(game.mode, 'gameover');
});

test('a recorded run exports, reimports, and verifies in the same page', () => {
  const page = createPage(__dirname);
  const RS = page.window.RetroSave;
  page.flushFrame();
  page.key('KeyD'); page.flushFrame(300); page.key('KeyD', 'keyup');
  const token = RS.exportReplay();
  const framesCount = RS.Game.frames.length;
  assert.equal(C.parseReplay(token).length, framesCount);
  assert.equal(C.verifyReplay(token).stateMatches, true);
  // Reimport the token: the same page replays it deterministically.
  page.get('replayInput').value = token;
  action(page, 'import-replay');
  assert.equal(RS.Game.isReplay, true);
  assert.equal(RS.Game.replayFrames.length, framesCount);
});

test('frame recording caps at one hour and pauses instead of overflowing', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  game.frames = new Array(C.MAX_REPLAY_FRAMES).fill(0);
  page.window.RetroSave.step(0);
  assert.equal(game.mode, 'pause', 'recording cap did not pause the game');
  assert.equal(game.frames.length, C.MAX_REPLAY_FRAMES);
  assert.match(page.get('workbenchStatus').textContent, /limit/i);
});

test('pause keeps pressed state and mode tabs expose the current view', () => {
  const page = createPage(__dirname);
  const pauseBtn = page.document.querySelector('[data-act="pause"]');
  page.key('KeyP', 'keydown', page.document.body);
  assert.equal(pauseBtn.getAttribute('aria-pressed'), 'true');
  page.key('KeyP', 'keydown', page.document.body);
  assert.equal(pauseBtn.getAttribute('aria-pressed'), 'false');
  action(page, 'editor');
  const editorTab = page.document.querySelector('.ds-tab[data-act="editor"]');
  assert.equal(editorTab.getAttribute('aria-current'), 'page');
  assert.equal(editorTab.getAttribute('aria-pressed'), null);
  assert.ok(editorTab.classList.contains('active'));
});

test('the step button advances exactly one frame from pause', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  page.key('KeyP', 'keydown', page.document.body);
  assert.equal(game.mode, 'pause');
  const f0 = game.sim.frame;
  action(page, 'step-frame');
  assert.equal(game.sim.frame, f0 + 1);
  assert.equal(game.frames.length, f0 + 1);
});

test('public step handle validates masks before recording', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  const frames = game.frames.length;
  for (const bad of [-1, 128, 'x', NaN, null]) {
    assert.throws(() => page.window.RetroSave.step(bad), undefined, 'accepted ' + JSON.stringify(bad));
  }
  assert.equal(game.frames.length, frames, 'bad masks were recorded');
});

/* ------------------------------------------------------------------ */
/* N. Extra coverage                                                    */
/* ------------------------------------------------------------------ */

test('decodeInput ignores bits above the defined flags', () => {
  const decoded = C.decodeInput(0xffffff88);
  assert.equal(decoded.RIGHT, true);
  assert.equal(decoded.UP, false);
  assert.equal(decoded.START, false);
  const all = C.decodeInput(0xffffffff);
  for (const k of Object.keys(C.INPUT)) assert.equal(all[k], true, k + ' should be set');
});

test('encodeInput accepts truthy flags and ignores unknown keys', () => {
  assert.equal(C.encodeInput({ UP: 1, BOGUS: 99 }), 1);
  assert.equal(C.encodeInput({ SHOOT: 'yes', DASH: 7 }), C.INPUT.SHOOT | C.INPUT.DASH);
});

test('two keys bound to one action release independently', () => {
  const page = createPage(__dirname);
  page.flushFrame();
  const game = page.window.RetroSave.Game;
  page.key('KeyW'); page.key('ArrowUp');
  page.key('KeyW', 'keyup');
  page.flushFrame();
  assert.equal(game.frames.at(-1) & C.INPUT.UP, C.INPUT.UP, 'ArrowUp release should still move');
  page.key('ArrowUp', 'keyup');
  page.flushFrame();
  assert.equal(game.frames.at(-1) & C.INPUT.UP, 0);
});

test('gamepad buttons and axes feed the same input mask', () => {
  const page = createPage(__dirname);
  page.flushFrame();
  const pad = { axes: [0.9, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
  pad.buttons[0].pressed = true;
  page.navigator.getGamepads = () => [pad];
  page.flushFrame();
  assert.equal(page.window.RetroSave.Game.frames.at(-1), C.INPUT.RIGHT | C.INPUT.SHOOT);
  pad.buttons[0].pressed = false; pad.buttons[9].pressed = true;
  page.flushFrame();
  assert.equal(page.window.RetroSave.Game.frames.at(-1), C.INPUT.RIGHT | C.INPUT.START);
});

test('keyup without a matching keydown is harmless', () => {
  const page = createPage(__dirname);
  page.flushFrame();
  page.key('KeyD', 'keyup');
  page.flushFrame();
  assert.equal(page.window.RetroSave.Game.frames.at(-1), 0);
});

test('the editor grid renders sixty four labelled pixels', () => {
  const page = createPage(__dirname);
  action(page, 'editor');
  const cells = page.get('editorGrid').querySelectorAll('button.px');
  assert.equal(cells.length, 64);
  assert.equal(cells[0].getAttribute('aria-label'), 'Row 1, column 1');
  assert.equal(cells[63].getAttribute('aria-label'), 'Row 8, column 8');
});

test('the canvas runs at the fixed logical resolution', () => {
  const page = createPage(__dirname);
  assert.equal(page.get('screen').width, 960);
  assert.equal(page.get('screen').height, 600);
  page.flushFrame();
  assert.ok(page.get('screen').context.calls.length > 10, 'scene produced no draw calls');
});

test('the skip link resolves to the canvas', () => {
  const page = createPage(__dirname);
  const skip = page.document.querySelector('.skip-link');
  assert.equal(skip.getAttribute('href'), '#screen');
  assert.equal(page.get('screen').tagName, 'CANVAS');
});

test('hud line reports mode, audio state, and frame recording', () => {
  const page = createPage(__dirname);
  page.flushFrame();
  const hud = page.get('hud').textContent;
  assert.match(hud, /60 Hz/);
  assert.match(hud, /Mode play/);
  assert.match(hud, /muted/);
});

test('visualizer bars animate while the mode is open', () => {
  const page = createPage(__dirname);
  action(page, 'viz');
  for (let i = 0; i < 20; i += 1) page.flushFrame();
  const bars = page.window.RetroSave.Game.vizBars;
  assert.ok(bars.some(v => v > 0.01), 'bars never moved');
});

test('theme toggle alternates the data sheet attribute', () => {
  const page = createPage(__dirname);
  const el = page.document.documentElement;
  assert.equal(el.getAttribute('data-sheet'), 'parchment');
  page.get('sheetToggle').click();
  assert.equal(el.getAttribute('data-sheet'), 'charcoal');
  page.get('sheetToggle').click();
  assert.equal(el.getAttribute('data-sheet'), 'parchment');
});

test('window blur clears held keys and pauses a running game', () => {
  const page = createPage(__dirname);
  page.flushFrame();
  const game = page.window.RetroSave.Game;
  page.key('KeyD');
  page.window.dispatchEvent({ type: 'blur' });
  assert.equal(game.mode, 'pause');
  page.key('KeyP');
  assert.equal(game.mode, 'play');
  page.flushFrame();
  assert.equal(game.frames.at(-1), 0, 'a held key survived the blur');
});

test('daily seed uses the UTC calendar date', () => {
  const page = createPage(__dirname);
  action(page, 'daily');
  const expected = 'RETROSAVE-DAILY-2026-11-15';
  assert.equal(page.window.RetroSave.Game.seed, expected);
  assert.equal(page.get('seedInput').value, expected);
});

test('the seed field caps input at one hundred twenty eight characters', () => {
  const page = createPage(__dirname);
  assert.equal(page.get('seedInput').getAttribute('maxlength'), '128');
});

test('every tab and action button resolves to a wired mode change', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  const seen = [];
  for (const tab of page.document.querySelectorAll('.ds-tab')) {
    tab.click();
    seen.push(game.mode);
  }
  assert.deepEqual(seen, ['play', 'replay', 'editor', 'scores', 'visualizer', 'lab']);
});

test('returning to the dungeon from any panel lands on play', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  for (const panel of ['scores', 'replay', 'editor']) {
    action(page, panel);
    action(page, 'title');
    assert.equal(game.mode, 'play', 'title from ' + panel);
  }
});

test('simulation digests differ between seeds at frame zero', () => {
  assert.notEqual(C.simulationDigest(C.makeSim('A')), C.simulationDigest(C.makeSim('B')));
  assert.equal(C.simulationDigest(C.makeSim('A')), C.simulationDigest(C.makeSim('A')));
});

test('serializeReplay defaults missing frames and meta to empty', () => {
  const parsed = C.parseReplay(C.serializeReplay({ seed: 'Empty' }));
  assert.equal(parsed.length, 0);
  assert.deepEqual(parsed.frames, []);
  assert.deepEqual(parsed.meta, {});
  assert.throws(() => C.serializeReplay(null), TypeError);
  assert.throws(() => C.serializeReplay([]), TypeError);
});

test('a tampered stored score line never reaches the ledger', () => {
  const good = C.serializeScore({ name: 'AAA', score: 5, level: 1, timeFrames: 60, seed: 'S', date: '2026-11-15' });
  const parts = good.split('.');
  const ledger = [good, parts[0] + '.' + parts[1] + '.badbad', 'RSCORE1.', 'not-even-close', good].join('\n');
  const page = createPage(__dirname, { storage: { 'retrosave.scores.v1': ledger } });
  action(page, 'scores');
  assert.equal(page.get('scoreList').querySelectorAll('.score-row').length, 2);
});

/* ------------------------------------------------------------------ */
/* Adversarial Pass 2 regressions                                        */
/* ------------------------------------------------------------------ */

test('modifier combos never trigger game shortcuts', () => {
  const page = createPage(__dirname);
  page.flushFrame();
  const game = page.window.RetroSave.Game;
  for (const mods of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
    for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyJ', 'KeyZ', 'KeyK', 'KeyX', 'Space', 'KeyE', 'KeyV', 'KeyM', 'KeyP', 'Period', 'Enter']) {
      const down = { type: 'keydown', code: code, target: page.document.body, ctrlKey: !!mods.ctrlKey, metaKey: !!mods.metaKey, altKey: !!mods.altKey };
      page.window.dispatchEvent(down);
      assert.equal(down.defaultPrevented, undefined, code + ' ate a modified keystroke');
      page.key(code, 'keyup', page.document.body, mods);
    }
  }
  page.flushFrame();
  assert.equal(game.mode, 'play', 'a modified keystroke changed the mode');
  assert.equal(game.sim.frame, 1, 'a modified keystroke advanced the sim');
  assert.deepEqual(Array.from(game.frames), [0], 'a modified keystroke recorded input');
  // Shift stays a gameplay chord: Shift+KeyD still moves.
  page.key('ShiftLeft');
  page.key('KeyD', 'keydown', page.document.body, { shiftKey: true });
  page.flushFrame();
  assert.equal(game.frames.at(-1), C.INPUT.DASH | C.INPUT.RIGHT, 'Shift+direction chord stopped moving');
});

test('keyup on focused controls is not eaten so Space can activate them', () => {
  const page = createPage(__dirname);
  const btn = page.document.querySelector('[data-act="scores"]');
  page.key('Space', 'keydown', btn);
  const up = { type: 'keyup', code: 'Space', target: btn };
  page.window.dispatchEvent(up);
  assert.equal(up.defaultPrevented, undefined, 'Space keyup was prevented on a control');
  const up2 = { type: 'keyup', code: 'Space', target: page.document.body };
  page.window.dispatchEvent(up2);
  assert.equal(up2.defaultPrevented, true, 'gameplay Space keyup stopped being consumed');
  const up3 = { type: 'keyup', code: 'Space', target: page.get('seedInput') };
  page.window.dispatchEvent(up3);
  assert.equal(up3.defaultPrevented, undefined, 'Space keyup was prevented inside a typing field');
  const up4 = { type: 'keyup', code: 'KeyD', target: page.document.body, ctrlKey: true };
  page.window.dispatchEvent(up4);
  assert.equal(up4.defaultPrevented, undefined, 'modified keyup was prevented');
});

test('the step key and step button only advance in play or pause', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  const stepBtn = page.document.querySelector('[data-act="step-frame"]');
  for (const open of ['editor', 'scores', 'viz', 'replay']) {
    action(page, 'title');
    action(page, open);
    const mode = game.mode;
    assert.ok(mode !== 'play' && mode !== 'pause', open + ' did not open a non-play panel');
    const frame = game.sim.frame, framesLen = game.frames.length;
    page.key('Period', 'keydown', page.document.body);
    stepBtn.click();
    assert.equal(game.mode, mode, '. stepped out of ' + mode);
    assert.equal(game.sim.frame, frame, '. stepped the sim inside ' + mode);
    assert.equal(game.frames.length, framesLen, '. recorded a frame inside ' + mode);
  }
  action(page, 'title');
  assert.equal(game.mode, 'play');
  stepBtn.click();
  assert.equal(game.sim.frame, 1, 'step button stopped working in play');
});

test('Escape leaves the editor back on the panel it was opened from', () => {
  const page = createPage(__dirname);
  const game = page.window.RetroSave.Game;
  page.key('KeyP', 'keydown', page.document.body);
  assert.equal(game.mode, 'pause');
  action(page, 'editor');
  assert.equal(game.mode, 'editor');
  page.key('Escape', 'keydown', page.document.body);
  assert.equal(game.mode, 'pause', 'Escape forgot the editor origin panel');
  page.key('Escape', 'keydown', page.document.body);
  assert.equal(game.mode, 'play', 'Escape no longer toggles pause');
});

test('score records reject whitespace-only seeds like every other seed path', () => {
  assert.equal(C.parseScore(C.serializeScore({ seed: '' })).seed, '', 'empty seed lost');
  for (const seed of [' ', '   ', ' ', '  ', ' ']) {
    assert.throws(() => C.serializeScore({ seed: seed }), TypeError, 'serialized whitespace seed ' + JSON.stringify(seed));
    const json = JSON.stringify({ v: 1, name: 'AAA', score: 1, level: 1, timeFrames: 1, seed: seed, date: '2026-01-01' });
    assert.equal(C.parseScore('RSCORE1.' + C.base64Encode(json) + '.' + C.fnv1a(json)), null, 'parsed whitespace seed ' + JSON.stringify(seed));
  }
});

test('RNG rejects missing, malformed and non finite seeds instead of reading the clock', () => {
  for (const bad of [undefined, null, NaN, Infinity, -Infinity, {}, []]) {
    assert.throws(() => new C.RNG(bad), TypeError, String(bad));
  }
  assert.equal(new C.RNG(42).next(), new C.RNG(42).next(), 'valid numeric seeds stay deterministic');
});
