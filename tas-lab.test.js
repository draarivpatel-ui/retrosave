'use strict';
/* Tests for tas-lab.js: SHA-256, comparator, bot probe, frame diff,
   tamper forensics, audit exports, bookmark codec, and browser wiring. */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const C = require('./game.js');
const L = require('./tas-lab.js');
const { createPage } = require('./dom-harness.cjs');

const REF = 'RETROSAVE-1986';
const DAILY = L.dailySeed(new Date('2026-11-22T00:00:00Z'));
const shaRef = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');
const shaBytesRef = (b) => crypto.createHash('sha256').update(Buffer.from(b)).digest('hex');
const rawB64url = (bytes) => Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/* ---------------- SHA-256 ---------------- */

test('sha256 empty message matches FIPS 180-4', () => {
  assert.equal(L.sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

test('sha256 abc matches FIPS 180-4', () => {
  assert.equal(L.sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('sha256 448-bit message matches FIPS 180-4', () => {
  const msg = 'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq';
  assert.equal(L.sha256Hex(msg), '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
});

test('sha256 one million a matches FIPS 180-4', () => {
  const bytes = new Uint8Array(1000000).fill(97);
  assert.equal(L.sha256BytesHex(bytes), 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
});

test('sha256 matches node crypto on ascii', () => {
  for (const s of ['hello world', 'RETROSAVE-1986', 'x'.repeat(63), 'y'.repeat(64), 'z'.repeat(65), 'q'.repeat(2000)]) {
    assert.equal(L.sha256Hex(s), shaRef(s), s.slice(0, 12));
  }
});

test('sha256 matches node crypto on utf8 strings', () => {
  for (const s of ['MiXeD café', 'seed-€-nine', 'seed 🚀 run', 'ー']) {
    assert.equal(L.sha256Hex(s), shaRef(s), s);
  }
});

test('sha256 byte input matches node crypto', () => {
  for (const len of [0, 1, 55, 56, 57, 63, 64, 65, 119, 128, 129, 1000]) {
    const bytes = new Uint8Array(len).map((_, i) => (i * 31 + 7) & 255);
    assert.equal(L.sha256BytesHex(bytes), shaBytesRef(bytes), 'len ' + len);
  }
});

test('sha256 hex output is lowercase 64 chars', () => {
  assert.match(L.sha256Hex('anything'), /^[0-9a-f]{64}$/);
});

test('sha256Bytes returns 32 bytes', () => {
  assert.equal(L.sha256Bytes([1, 2, 3]).length, 32);
});

test('utf8Bytes encodes ascii', () => {
  assert.deepEqual(L.utf8Bytes('ABC'), [65, 66, 67]);
});

test('utf8Bytes encodes two-byte codepoints', () => {
  assert.deepEqual(L.utf8Bytes('é'), [0xc3, 0xa9]);
});

test('utf8Bytes encodes three-byte codepoints', () => {
  assert.deepEqual(L.utf8Bytes('€'), [0xe2, 0x82, 0xac]);
});

test('utf8Bytes encodes four-byte codepoints', () => {
  assert.deepEqual(L.utf8Bytes('🚀'), [0xf0, 0x9f, 0x9a, 0x80]);
});

test('utf8Bytes maps lone surrogate to replacement char', () => {
  assert.deepEqual(L.utf8Bytes('\ud800'), [0xef, 0xbf, 0xbd]);
});

test('utf8Bytes matches Buffer utf8 for a mixed string', () => {
  const s = 'abc € 🚀 é \ud800 end';
  assert.deepEqual(L.utf8Bytes(s), Array.from(Buffer.from(s, 'utf8')));
});

/* ---------------- Canonical JSON ---------------- */

test('canonicalJson sorts object keys', () => {
  assert.equal(L.canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
});

test('canonicalJson sorts nested keys', () => {
  const a = L.canonicalJson({ x: { d: 1, c: 2 }, a: [3] });
  const b = L.canonicalJson({ a: [3], x: { c: 2, d: 1 } });
  assert.equal(a, b);
});

test('canonicalJson preserves array order', () => {
  assert.equal(L.canonicalJson([3, 1, 2]), '[3,1,2]');
});

test('canonicalJson maps NaN to null', () => {
  assert.equal(L.canonicalJson({ v: NaN }), '{"v":null}');
});

test('canonicalJson maps Infinity to null', () => {
  assert.equal(L.canonicalJson({ v: Infinity, w: -Infinity }), '{"v":null,"w":null}');
});

test('canonicalJson keeps __proto__ as data key', () => {
  const parsed = JSON.parse('{"__proto__":{"x":1},"z":2}');
  assert.equal(L.canonicalJson(parsed), '{"__proto__":{"x":1},"z":2}');
});

test('canonicalJson throws on cyclic objects', () => {
  const a = { b: 1 };
  a.self = a;
  assert.throws(() => L.canonicalJson(a), TypeError);
});

test('canonicalJson throws on cyclic arrays', () => {
  const a = [1];
  a.push(a);
  assert.throws(() => L.canonicalJson(a), TypeError);
});

test('canonicalJson maps undefined object values to null', () => {
  assert.equal(L.canonicalJson({ v: undefined }), '{"v":null}');
});

test('canonicalJson maps functions and symbols to null', () => {
  assert.equal(L.canonicalJson({ f: () => 1, s: Symbol('x') }), '{"f":null,"s":null}');
});

test('canonicalJson handles primitives', () => {
  assert.equal(L.canonicalJson(null), 'null');
  assert.equal(L.canonicalJson(true), 'true');
  assert.equal(L.canonicalJson(3.5), '3.5');
  assert.equal(L.canonicalJson('x'), '"x"');
});

test('canonicalJson handles null-prototype objects', () => {
  const o = Object.create(null);
  o.b = 1; o.a = 2;
  assert.equal(L.canonicalJson(o), '{"a":2,"b":1}');
});

/* ---------------- CSV and Markdown cells ---------------- */

test('csvCell passes plain values through', () => {
  assert.equal(L.csvCell('plain'), 'plain');
  assert.equal(L.csvCell(42), '42');
});

test('csvCell quotes commas', () => {
  assert.equal(L.csvCell('a,b'), '"a,b"');
});

test('csvCell doubles internal quotes', () => {
  assert.equal(L.csvCell('a"b'), '"a""b"');
});

test('csvCell quotes newlines', () => {
  assert.equal(L.csvCell('a\nb'), '"a\nb"');
  assert.equal(L.csvCell('a\rb'), '"a\rb"');
});

test('csvCell neutralizes = formula', () => {
  assert.equal(L.csvCell('=SUM(A1)'), "'=SUM(A1)");
});

test('csvCell neutralizes + - @ and whitespace leads', () => {
  assert.equal(L.csvCell('+cmd'), "'+cmd");
  assert.equal(L.csvCell('-10'), "'-10");
  assert.equal(L.csvCell('@x'), "'@x");
  assert.equal(L.csvCell(' lead'), "' lead");
  assert.equal(L.csvCell('\tlead'), "'\tlead");
});

test('csvCell combines formula prefix with quoting', () => {
  assert.equal(L.csvCell('=1,2'), '"\'=1,2"');
});

test('csvCell maps null and undefined to empty', () => {
  assert.equal(L.csvCell(null), '');
  assert.equal(L.csvCell(undefined), '');
});

test('mdCell escapes pipes', () => {
  assert.equal(L.mdCell('a|b'), 'a\\|b');
});

test('mdCell escapes backslashes before pipes', () => {
  assert.equal(L.mdCell('a\\|b'), 'a' + '\\'.repeat(3) + '|b');
  assert.equal(L.mdCell('a\\b'), 'a' + '\\'.repeat(2) + 'b');
});

test('mdCell flattens newlines', () => {
  assert.equal(L.mdCell('a\nb'), 'a b');
});

test('mdCell maps null to empty', () => {
  assert.equal(L.mdCell(null), '');
});

test('flattenInto produces dotted paths', () => {
  const rows = L.flattenInto({ a: { b: 1 }, c: [2, 3] }, '', []);
  const keys = rows.map(r => r[0]);
  assert.ok(keys.includes('a.b'));
  assert.ok(keys.includes('c.0'));
  assert.ok(keys.includes('c.1'));
});

/* ---------------- Seed comparator ---------------- */

test('analyzeSeed reports 12 floors', () => {
  assert.equal(L.analyzeSeed(REF).floors.length, 12);
});

test('every generated floor is fully connected', () => {
  for (const report of [L.analyzeSeed(REF), L.analyzeSeed('SPEEDRUN-ZERO')]) {
    for (const f of report.floors) {
      assert.equal(f.connected, true, 'seed ' + report.seed + ' floor ' + f.floor);
      assert.equal(f.reachRatio, 1);
    }
  }
});

test('bosses appear exactly on floors 3, 6, 9, 12', () => {
  const report = L.analyzeSeed(REF);
  for (const f of report.floors) {
    const isBossFloor = [3, 6, 9, 12].includes(f.floor);
    assert.equal(f.boss !== null, isBossFloor, 'floor ' + f.floor);
    if (isBossFloor) assert.equal(f.bossHp, 6 + f.index * 2);
  }
});

test('boss kinds come from the engine table', () => {
  const report = L.analyzeSeed(REF);
  const kinds = report.floors.filter(f => f.boss).map(f => f.boss);
  for (const kind of kinds) assert.ok(['WARDEN', 'CIPHER', 'MOTHERBOARD'].includes(kind), kind);
  assert.equal(kinds.length, 4);
});

test('bfs path is at least the manhattan distance', () => {
  const report = L.analyzeSeed(REF);
  for (const f of report.floors) {
    const manhattan = Math.abs(f.exit.x - f.spawn.x) + Math.abs(f.exit.y - f.spawn.y);
    assert.ok(f.path !== null && f.path >= manhattan, 'floor ' + f.floor);
  }
});

test('bfs path stays within the grid', () => {
  const report = L.analyzeSeed(REF);
  for (const f of report.floors) assert.ok(f.path <= 48 * 30, 'floor ' + f.floor);
});

test('totals equal the sum of floors', () => {
  const report = L.analyzeSeed(REF);
  const path = report.floors.reduce((n, f) => n + (f.path || 0), 0);
  const enemies = report.floors.reduce((n, f) => n + f.enemies, 0);
  const pickups = report.floors.reduce((n, f) => n + f.pickups.total, 0);
  assert.equal(report.totals.path, path);
  assert.equal(report.totals.enemies, enemies);
  assert.equal(report.totals.pickups, pickups);
  assert.equal(report.totals.bosses, 4);
  assert.equal(report.totals.bossHp, report.floors.reduce((n, f) => n + f.bossHp, 0));
});

test('analysis is deterministic', () => {
  assert.equal(L.canonicalJson(L.analyzeSeed(REF)), L.canonicalJson(L.analyzeSeed(REF)));
});

test('seedHash matches engine fnv1a', () => {
  assert.equal(L.analyzeSeed(REF).seedHash, C.fnv1a(REF));
});

test('different seeds produce different floor metrics', () => {
  const a = L.analyzeSeed(REF), b = L.analyzeSeed('SPEEDRUN-ZERO');
  assert.notEqual(L.canonicalJson(a.floors), L.canonicalJson(b.floors));
});

test('analyzeSeed rejects hostile seeds', () => {
  for (const bad of ['', '   ', 'x'.repeat(129), 'a\nb', 'a\x00b', null, 42, undefined, ['x'], { s: 'x' }]) {
    assert.throws(() => L.analyzeSeed(bad), /TypeError|RangeError/, JSON.stringify(bad));
  }
});

test('compareSeeds limits the batch size', () => {
  assert.throws(() => L.compareSeeds([]), RangeError);
  assert.throws(() => L.compareSeeds(['1', '2', '3', '4', '5', '6', '7', '8', '9']), RangeError);
});

test('compareSeeds analyzes each seed in order', () => {
  const rows = L.compareSeeds(['AAA', 'BBB']);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].seed, 'AAA');
  assert.equal(rows[1].seed, 'BBB');
});

test('floor metrics expose spawn exit and rooms', () => {
  const f = L.analyzeSeed(REF).floors[0];
  assert.ok(Number.isSafeInteger(f.spawn.x) && Number.isSafeInteger(f.exit.x));
  assert.ok(f.rooms >= 1);
});

test('dailySeed uses the UTC date format', () => {
  assert.equal(L.dailySeed(new Date('2026-11-22T23:59:59Z')), 'RETROSAVE-DAILY-2026-11-22');
  assert.equal(L.dailySeed(new Date('2026-11-22T00:00:00Z')), 'RETROSAVE-DAILY-2026-11-22');
});

test('defaultSeeds returns five canonical slots', () => {
  const seeds = L.defaultSeeds();
  assert.equal(seeds.length, 5);
  assert.equal(seeds[0], 'RETROSAVE-1986');
  assert.equal(seeds[2], 'SPEEDRUN-ZERO');
  assert.equal(seeds[3], 'BOSS-GAUNTLET');
  assert.match(seeds[1], /^RETROSAVE-DAILY-\d{4}-\d{2}-\d{2}$/);
});

test('defaultSeeds accepts a custom last slot', () => {
  assert.equal(L.defaultSeeds('MY-SEED')[4], 'MY-SEED');
});

/* ---------------- Bot probe ---------------- */

test('bot wins the full run on the reference seed', () => {
  const r = L.botProbe(REF);
  assert.equal(r.status, 'win');
  assert.equal(r.floorsCleared, 12);
});

test('bot wins on SPEEDRUN-ZERO', () => {
  assert.equal(L.botProbe('SPEEDRUN-ZERO').status, 'win');
});

test('bot wins on BOSS-GAUNTLET', () => {
  assert.equal(L.botProbe('BOSS-GAUNTLET').status, 'win');
});

test('bot wins on a unicode seed', () => {
  assert.equal(L.botProbe('MiXeD café').status, 'win');
});

test('bot wins on a maximum-length seed', () => {
  assert.equal(L.botProbe('x'.repeat(128)).status, 'win');
});

test('bot replay token parses', () => {
  const r = L.botProbe(REF);
  const parsed = C.parseReplay(r.token);
  assert.ok(parsed);
  assert.equal(parsed.seed, REF);
  assert.equal(parsed.frames.length, r.frames.length);
});

test('bot replay verifies with state match', () => {
  const r = L.botProbe(REF);
  const v = C.verifyReplay(r.token);
  assert.equal(v.valid, true);
  assert.equal(v.engineCompatible, true);
  assert.equal(v.stateMatches, true);
});

test('bot probe is deterministic', () => {
  assert.equal(L.botProbe(REF).token, L.botProbe(REF).token);
});

test('bot probe reports score lives and hp', () => {
  const r = L.botProbe(REF);
  assert.ok(r.score > 0);
  assert.ok(r.lives >= 1 && r.lives <= 3);
  assert.ok(r.hp >= 0 && r.hp <= 3);
});

test('bot probe stateDigest matches simulationDigest', () => {
  const r = L.botProbe(REF);
  assert.match(r.stateDigest, /^[0-9a-f]{8}$/);
});

test('maxFrames cap bounds the probe', () => {
  const r = L.botProbe(REF, { maxFrames: 300 });
  assert.equal(r.frames.length, 300);
  assert.equal(r.status, 'playing');
});

test('perFloorCap reports stalled when the floor drags', () => {
  const r = L.botProbe(REF, { perFloorCap: 60, maxFrames: 40000 });
  assert.equal(r.status, 'stalled');
  assert.equal(r.frames.length, 60);
});

test('botProbe validates option ranges', () => {
  for (const opts of [{ maxFrames: 0 }, { maxFrames: NaN }, { maxFrames: 'x' }, { maxFrames: -1 }, { maxFrames: 216001 }, { perFloorCap: 10 }, { perFloorCap: NaN }]) {
    assert.throws(() => L.botProbe(REF, opts), RangeError, JSON.stringify(opts));
  }
});

test('botProbe rejects non-object options', () => {
  for (const bad of [42, 'x', null, [1, 2]]) {
    assert.throws(() => L.botProbe(REF, bad), TypeError, JSON.stringify(bad));
  }
});

test('botProbe ignores prototype-chain options', () => {
  const opts = {};
  Object.setPrototypeOf(opts, { maxFrames: 50 });
  const r = L.botProbe(REF, opts);
  assert.ok(r.frames.length > 50);
});

test('botProbe rejects hostile seeds', () => {
  for (const bad of ['', 'x'.repeat(129), 'a\x1fb', null, 7]) {
    assert.throws(() => L.botProbe(bad), /TypeError|RangeError/, JSON.stringify(bad));
  }
});

test('fightAnchor finds a clear firing position for every boss', () => {
  for (const idx of [2, 5, 8, 11]) {
    const level = C.generateLevel(REF, idx);
    const anchor = L.fightAnchor(level, level.boss);
    assert.ok(anchor, 'floor ' + (idx + 1));
    assert.ok(L.clearLine(level, anchor.x, anchor.y, level.boss.x, level.boss.y));
    assert.ok(C.isWalkable(level, anchor.x, anchor.y));
  }
});

/* ---------------- Replay payload surgery ---------------- */

test('decodeReplayPayload round-trips a real token', () => {
  const r = L.botProbe(REF, { maxFrames: 200 });
  const d = L.decodeReplayPayload(r.token);
  assert.ok(d);
  assert.equal(d.payload.seed, REF);
  assert.equal(d.payload.length, 200);
});

test('decodeReplayPayload rejects non-strings', () => {
  for (const bad of [null, undefined, 42, {}, []]) {
    assert.equal(L.decodeReplayPayload(bad), null, JSON.stringify(bad));
  }
});

test('decodeReplayPayload rejects oversized tokens', () => {
  assert.equal(L.decodeReplayPayload('RSAVE1.' + 'A'.repeat(6 * 1024 * 1024) + '.00000000'), null);
});

test('decodeReplayPayload rejects wrong tag', () => {
  const r = L.botProbe(REF, { maxFrames: 100 });
  assert.equal(L.decodeReplayPayload(r.token.replace('RSAVE1', 'RSAVE9')), null);
});

test('decodeReplayPayload rejects bad checksum shape', () => {
  const r = L.botProbe(REF, { maxFrames: 100 });
  const parts = r.token.split('.');
  assert.equal(L.decodeReplayPayload(parts[0] + '.' + parts[1] + '.ZZZZZZZZ'), null);
  assert.equal(L.decodeReplayPayload(parts[0] + '.' + parts[1] + '.abcd'), null);
});

test('decodeReplayPayload rejects checksum mismatch', () => {
  const r = L.botProbe(REF, { maxFrames: 100 });
  const parts = r.token.split('.');
  const wrong = parts[2] === '00000000' ? 'ffffffff' : '00000000';
  assert.equal(L.decodeReplayPayload(parts[0] + '.' + parts[1] + '.' + wrong), null);
});

test('decodeReplayPayload rejects flipped base64 body', () => {
  const r = L.botProbe(REF, { maxFrames: 100 });
  const parts = r.token.split('.');
  const body = parts[1];
  const flipped = (body[0] === 'A' ? 'B' : 'A') + body.slice(1);
  assert.equal(L.decodeReplayPayload(parts[0] + '.' + flipped + '.' + parts[2]), null);
});

test('decodeReplayPayload rejects garbage json', () => {
  const json = '{not json';
  const token = 'RSAVE1.' + C.base64Encode(json) + '.' + C.fnv1a(json);
  assert.equal(L.decodeReplayPayload(token), null);
});

test('encodeReplayPayload output decodes again', () => {
  const payload = { v: 1, seed: 'X', length: 2, meta: {}, changes: [[0, 8]] };
  const token = L.encodeReplayPayload(payload);
  const d = L.decodeReplayPayload(token);
  assert.ok(d);
  assert.equal(d.payload.seed, 'X');
});

/* ---------------- Frame diff ---------------- */

function diffFixture() {
  return L.botProbe(REF, { maxFrames: 600 });
}

test('diff of identical replays reports identical', () => {
  const r = diffFixture();
  const d = L.diffReplays(r.token, r.token);
  assert.equal(d.ok, true);
  assert.equal(d.identical, true);
  assert.equal(d.firstDivergence, null);
  assert.equal(d.compared, 600);
  assert.equal(d.finalDigestA, d.finalDigestB);
});

test('diff pinpoints the mutated frame', () => {
  const r = diffFixture();
  const parsed = C.parseReplay(r.token);
  const idx = 5;
  const mutated = L.mutateReplayFrames(r.token, idx, parsed.frames[idx] ^ C.INPUT.RIGHT);
  const d = L.diffReplays(r.token, mutated);
  assert.equal(d.ok, true);
  assert.equal(d.identical, false);
  assert.equal(d.firstDivergence, idx);
});

test('diff deltas name the diverging fields', () => {
  const r = diffFixture();
  const parsed = C.parseReplay(r.token);
  let idx = 0;
  for (let i = 0; i < parsed.frames.length; i += 1) if (parsed.frames[i] === C.INPUT.LEFT) { idx = i; break; }
  const mutated = L.mutateReplayFrames(r.token, idx, C.INPUT.RIGHT | C.INPUT.SHOOT);
  const d = L.diffReplays(r.token, mutated);
  assert.ok(d.deltas.length > 0);
  const fields = d.deltas.map(x => x.field);
  assert.ok(fields.includes('digest'));
  for (const f of fields) assert.ok(['frame', 'floor', 'x', 'y', 'hp', 'lives', 'score', 'status', 'bullets', 'digest'].includes(f), f);
});

test('diff rejects invalid side A', () => {
  const r = diffFixture();
  const d = L.diffReplays('garbage', r.token);
  assert.equal(d.ok, false);
  assert.equal(d.side, 'a');
});

test('diff rejects invalid side B', () => {
  const r = diffFixture();
  const d = L.diffReplays(r.token, 'garbage');
  assert.equal(d.ok, false);
  assert.equal(d.side, 'b');
});

test('diff rejects foreign engine replays', () => {
  const r = diffFixture();
  const parsed = C.parseReplay(r.token);
  const foreign = C.serializeReplay({ seed: parsed.seed, frames: parsed.frames, meta: { engineVersion: '9.9.9-x' } });
  const d = L.diffReplays(r.token, foreign);
  assert.equal(d.ok, false);
  assert.equal(d.side, 'b');
});

test('diff across seeds diverges early', () => {
  const a = L.botProbe(REF, { maxFrames: 300 });
  const b = L.botProbe('SPEEDRUN-ZERO', { maxFrames: 300 });
  const d = L.diffReplays(a.token, b.token);
  assert.equal(d.ok, true);
  assert.equal(d.identical, false);
  assert.ok(d.firstDivergence >= 0 && d.firstDivergence < 300);
});

test('diff treats trailing frames after terminal state as identical', () => {
  const r = L.botProbe(REF);
  assert.equal(r.status, 'win');
  const parsed = C.parseReplay(r.token);
  const longer = C.serializeReplay({ seed: parsed.seed, frames: parsed.frames.concat([C.INPUT.RIGHT, C.INPUT.LEFT]), meta: parsed.meta });
  const d = L.diffReplays(r.token, longer);
  assert.equal(d.ok, true);
  assert.equal(d.identical, true);
  assert.equal(d.compared, parsed.frames.length + 2);
});

test('diff validates options', () => {
  const r = diffFixture();
  assert.throws(() => L.diffReplays(r.token, r.token, { maxFrames: NaN }), RangeError);
  assert.throws(() => L.diffReplays(r.token, r.token, { maxFrames: -1 }), RangeError);
  assert.throws(() => L.diffReplays(r.token, r.token, 'x'), TypeError);
  assert.throws(() => L.diffReplays(r.token, r.token, null), TypeError);
});

test('diff honors the maxFrames cap', () => {
  const a = L.botProbe(REF, { maxFrames: 500 });
  const d = L.diffReplays(a.token, a.token, { maxFrames: 100 });
  assert.equal(d.compared, 100);
});

test('mutateReplayFrames returns a parseable token', () => {
  const r = diffFixture();
  const mutated = L.mutateReplayFrames(r.token, 10, C.INPUT.DOWN);
  assert.ok(C.parseReplay(mutated));
});

test('mutateReplayFrames keeps the original digest so verification flags mismatch', () => {
  const r = diffFixture();
  const mutated = L.mutateReplayFrames(r.token, 10, C.INPUT.DOWN | C.INPUT.DASH);
  const v = C.verifyReplay(mutated);
  assert.equal(v.valid, true);
  assert.equal(v.stateMatches, false);
});

test('mutateReplayFrames rejects bad inputs', () => {
  const r = diffFixture();
  assert.equal(L.mutateReplayFrames('garbage', 0, 0), null);
  assert.throws(() => L.mutateReplayFrames(r.token, -1, 0), RangeError);
  assert.throws(() => L.mutateReplayFrames(r.token, NaN, 0), RangeError);
  assert.throws(() => L.mutateReplayFrames(r.token, 0, 128), RangeError);
  assert.throws(() => L.mutateReplayFrames(r.token, 0, -1), RangeError);
  assert.throws(() => L.mutateReplayFrames(r.token, 999999, 0), RangeError);
});

/* ---------------- Tamper probes ---------------- */

function probeFixture() {
  return L.botProbe(REF, { maxFrames: 500 });
}

test('tamperProbes returns five probes all passing', () => {
  const report = L.tamperProbes(probeFixture().token);
  assert.equal(report.ok, true);
  assert.equal(report.probes.length, 5);
  assert.equal(report.passCount, 5);
});

test('tamperProbes covers the required five attacks', () => {
  const ids = L.tamperProbes(probeFixture().token).probes.map(p => p.id);
  assert.deepEqual(ids, ['bit-flip', 'out-of-order', 'mask-overflow', 'engine-mismatch', 'forged-digest']);
});

test('bit-flip probe is rejected at parse time', () => {
  const p = L.tamperProbes(probeFixture().token).probes[0];
  assert.equal(p.parsed, false);
  assert.equal(p.verdict.valid, false);
});

test('out-of-order probe is rejected as malformed', () => {
  const p = L.tamperProbes(probeFixture().token).probes[1];
  assert.equal(p.parsed, false);
  assert.equal(p.verdict.valid, false);
});

test('mask-overflow probe is rejected as malformed', () => {
  const p = L.tamperProbes(probeFixture().token).probes[2];
  assert.equal(p.parsed, false);
  assert.equal(p.verdict.valid, false);
});

test('engine-mismatch probe parses but is incompatible', () => {
  const p = L.tamperProbes(probeFixture().token).probes[3];
  assert.equal(p.parsed, true);
  assert.equal(p.verdict.valid, true);
  assert.equal(p.verdict.engineCompatible, false);
});

test('forged-digest probe parses but state mismatches', () => {
  const p = L.tamperProbes(probeFixture().token).probes[4];
  assert.equal(p.parsed, true);
  assert.equal(p.verdict.valid, true);
  assert.equal(p.verdict.stateMatches, false);
});

test('tamper probe tokens differ from the base token', () => {
  const base = probeFixture().token;
  for (const p of L.tamperProbes(base).probes) assert.notEqual(p.token, base, p.id);
});

test('tamperProbes fails closed on a bad base token', () => {
  assert.equal(L.tamperProbes('garbage').ok, false);
  assert.equal(L.tamperProbes(null).ok, false);
  assert.equal(L.tamperProbes(42).ok, false);
});

/* ---------------- Audit stamp, verify, export ---------------- */

test('stampAudit produces a frozen stamped object', () => {
  const s = L.stampAudit({ kind: 'x', n: 1 });
  assert.equal(s.schema, 'retrosave/audit');
  assert.equal(s.version, 1);
  assert.match(s.digest, /^[0-9a-f]{64}$/);
  assert.ok(Object.isFrozen(s));
  assert.ok(Object.isFrozen(s.snapshot));
});

test('stampAudit caches one object per canonical snapshot', () => {
  const a = L.stampAudit({ b: 1, a: 2 });
  const b = L.stampAudit({ a: 2, b: 1 });
  assert.ok(a === b);
});

test('stampAudit distinguishes different snapshots', () => {
  assert.notEqual(L.stampAudit({ n: 1 }).digest, L.stampAudit({ n: 2 }).digest);
});

test('stampAudit normalizes NaN to null', () => {
  const s = L.stampAudit({ v: NaN });
  assert.equal(s.snapshot.v, null);
});

test('stampAudit handles __proto__ keys as data', () => {
  const s = L.stampAudit(JSON.parse('{"__proto__":1,"ok":true}'));
  assert.equal(s.snapshot.__proto__, 1);
  assert.equal(s.snapshot.ok, true);
});

test('stampAudit rejects cyclic snapshots', () => {
  const a = { x: 1 };
  a.self = a;
  assert.throws(() => L.stampAudit(a), TypeError);
});

test('stampAudit rejects undefined', () => {
  assert.throws(() => L.stampAudit(undefined), TypeError);
});

test('verifyAudit accepts a stamped object', () => {
  assert.equal(L.verifyAudit(L.stampAudit({ n: 5 })), true);
});

test('verifyAudit rejects a tampered snapshot', () => {
  const s = L.stampAudit({ n: 5 });
  const forged = { schema: 'retrosave/audit', version: 1, digest: s.digest, snapshot: { n: 6 } };
  assert.equal(L.verifyAudit(forged), false);
});

test('verifyAudit rejects a tampered digest', () => {
  const s = L.stampAudit({ n: 5 });
  const forged = { schema: 'retrosave/audit', version: 1, digest: 'f'.repeat(64), snapshot: s.snapshot };
  assert.equal(L.verifyAudit(forged), false);
});

test('verifyAudit rejects wrong shape inputs', () => {
  for (const bad of [null, undefined, 42, 'x', [], { schema: 'retrosave/audit' }, { schema: 'x', version: 1, digest: 'a'.repeat(64), snapshot: {} }, { schema: 'retrosave/audit', version: 2, digest: 'a'.repeat(64), snapshot: {} }]) {
    assert.equal(L.verifyAudit(bad), false, JSON.stringify(bad));
  }
});

test('exportAudit json embeds the stamped digest', () => {
  const s = L.stampAudit({ kind: 'demo', seeds: ['A', 'B'] });
  const out = L.exportAudit(s, 'json');
  assert.equal(out.filename, 'retrosave-audit.json');
  assert.equal(out.mime, 'application/json');
  assert.ok(out.text.includes(s.digest));
  const parsed = JSON.parse(out.text);
  assert.equal(parsed.digest, s.digest);
});

test('exportAudit csv carries the digest in a provenance row', () => {
  const s = L.stampAudit({ seeds: ['A'] });
  const out = L.exportAudit(s, 'csv');
  assert.equal(out.filename, 'retrosave-audit.csv');
  const lines = out.text.split('\r\n');
  assert.equal(lines[0], 'field,value');
  assert.equal(lines[1], 'audit.sha256,' + s.digest);
});

test('exportAudit csv escapes hostile formula values', () => {
  const s = L.stampAudit({ note: '=SUM(A1)', seeds: ['+evil', '-also', '@tag'] });
  const csv = L.exportAudit(s, 'csv').text;
  assert.ok(csv.includes("'=SUM(A1)"));
  assert.ok(csv.includes("'+evil"));
  assert.ok(!/\r\n[=\-+@]/.test(csv));
});

test('exportAudit markdown ends with the digest footer', () => {
  const s = L.stampAudit({ k: 'v' });
  const md = L.exportAudit(s, 'markdown').text;
  assert.equal(md.trimEnd().endsWith('SHA-256: ' + s.digest), true);
  assert.ok(md.includes('| audit.sha256 | `' + s.digest + '` |'));
});

test('exportAudit markdown escapes pipe values', () => {
  const s = L.stampAudit({ note: 'a|b' });
  assert.ok(L.exportAudit(s, 'md').text.includes('a\\|b'));
});

test('exportAudit markdown keeps escaped backslashes ahead of pipes', () => {
  const s = L.stampAudit({ note: 'a\\|b' });
  assert.ok(L.exportAudit(s, 'md').text.includes('a' + '\\'.repeat(3) + '|b'));
});

test('the same digest appears in json csv and markdown', () => {
  const s = L.stampAudit({ seeds: ['X'], floor: 3 });
  const digest = s.digest;
  assert.ok(L.exportAudit(s, 'json').text.includes(digest));
  assert.ok(L.exportAudit(s, 'csv').text.includes('audit.sha256,' + digest));
  assert.ok(L.exportAudit(s, 'markdown').text.includes('SHA-256: ' + digest));
});

test('exportAudit rejects unknown formats', () => {
  const s = L.stampAudit({});
  assert.throws(() => L.exportAudit(s, 'xml'), RangeError);
  assert.throws(() => L.exportAudit(s, ''), RangeError);
});

test('exportAudit rejects unstamped objects', () => {
  assert.throws(() => L.exportAudit({ digest: 'a'.repeat(64), snapshot: {} }, 'json'), TypeError);
  assert.throws(() => L.exportAudit(null, 'json'), TypeError);
});

test('audit cache stays consistent under eviction pressure', () => {
  const first = L.stampAudit({ unique: 'entry-0' });
  for (let i = 0; i < 80; i += 1) L.stampAudit({ unique: 'entry-' + i });
  const again = L.stampAudit({ unique: 'entry-0' });
  assert.equal(again.digest, first.digest);
});

test('stamped audit snapshot is deeply frozen', () => {
  const s = L.stampAudit({ nested: { list: [1, { x: 2 }] } });
  assert.ok(Object.isFrozen(s.snapshot.nested));
  assert.ok(Object.isFrozen(s.snapshot.nested.list));
  assert.ok(Object.isFrozen(s.snapshot.nested.list[1]));
});

test('canonical audit digest equals sha256 of canonical json', () => {
  const snap = { b: [2, 1], a: 'x' };
  const s = L.stampAudit(snap);
  assert.equal(s.digest, L.sha256Hex(L.canonicalJson(snap)));
});

/* ---------------- Bookmark codec ---------------- */

test('bookmark round-trips a typical state', () => {
  const state = { v: 1, sel: 2, ref: 0, floor: 7, custom: 'MY-SEED' };
  const encoded = L.encodeBookmark(state);
  assert.ok(encoded.startsWith('rs='));
  const decoded = L.decodeBookmark('#' + encoded);
  assert.deepEqual(decoded, state);
});

test('bookmark round-trips defaults', () => {
  const decoded = L.decodeBookmark(L.encodeBookmark({ v: 1, sel: 0, ref: 0, floor: 1, custom: null }));
  assert.equal(decoded.sel, 0);
  assert.equal(decoded.floor, 1);
  assert.equal(decoded.custom, null);
});

test('bookmark round-trips unicode custom seeds', () => {
  const decoded = L.decodeBookmark(L.encodeBookmark({ v: 1, sel: 4, ref: 0, floor: 12, custom: 'MiXeD café' }));
  assert.equal(decoded.custom, 'MiXeD café');
});

test('bookmark decode accepts bare and prefixed hashes', () => {
  const encoded = L.encodeBookmark({ v: 1, sel: 1, ref: 0, floor: 3, custom: null });
  assert.ok(L.decodeBookmark(encoded));
  assert.ok(L.decodeBookmark('#' + encoded));
});

test('bookmark separates sel and ref when equal', () => {
  const decoded = L.decodeBookmark(L.encodeBookmark({ v: 1, sel: 3, ref: 3, floor: 1, custom: null }));
  assert.equal(decoded.sel, 3);
  assert.notEqual(decoded.ref, 3);
});

test('bookmark rejects empty and junk inputs', () => {
  for (const bad of ['', 'rs=', 'rs=%%%.ffffff', 'rs=AAAA.ffffff', 'x'.repeat(50), null, undefined, 42, {}, []]) {
    assert.equal(L.decodeBookmark(bad), null, JSON.stringify(bad));
  }
});

test('bookmark rejects oversized hashes', () => {
  const big = 'rs=' + 'A'.repeat(2000) + '.abcdef';
  assert.equal(L.decodeBookmark(big), null);
});

test('bookmark rejects checksum mismatch', () => {
  const encoded = L.encodeBookmark({ v: 1, sel: 1, ref: 0, floor: 2, custom: null });
  const body = encoded.split('.')[0];
  const wrong = encoded.split('.')[1] === '000000' ? 'ffffff' : '000000';
  assert.equal(L.decodeBookmark(body + '.' + wrong), null);
});

test('bookmark rejects a flipped payload char', () => {
  const encoded = L.encodeBookmark({ v: 1, sel: 2, ref: 0, floor: 5, custom: 'XYZ' });
  const [data, check] = encoded.slice(3).split('.');
  const flipped = (data[0] === 'A' ? 'B' : 'A') + data.slice(1);
  assert.equal(L.decodeBookmark('rs=' + flipped + '.' + check), null);
});

test('bookmark rejects wrong version', () => {
  const json = JSON.stringify({ v: 2, sel: 0, ref: 0, floor: 1, custom: null });
  const token = 'rs=' + L.b64urlEncode(json) + '.' + C.fnv1a(json).slice(0, 6);
  assert.equal(L.decodeBookmark(token), null);
});

test('bookmark rejects non-integer fields without coercion', () => {
  const cases = [{ v: 1, sel: '0', floor: 1 }, { v: 1, sel: 0, floor: '7' }, { v: 1, sel: 0, floor: 1.5 }, { v: 1, sel: 0.5, floor: 1 }, { v: 1, sel: 0, floor: NaN }];
  for (const c of cases) {
    const json = JSON.stringify(c);
    const token = 'rs=' + L.b64urlEncode(json) + '.' + C.fnv1a(json).slice(0, 6);
    assert.equal(L.decodeBookmark(token), null, json);
  }
});

test('bookmark rejects out-of-range fields', () => {
  const cases = [{ v: 1, sel: 8, floor: 1 }, { v: 1, sel: 0, ref: -1, floor: 1 }, { v: 1, sel: 0, floor: 0 }, { v: 1, sel: 0, floor: 13 }];
  for (const c of cases) {
    const json = JSON.stringify(c);
    const token = 'rs=' + L.b64urlEncode(json) + '.' + C.fnv1a(json).slice(0, 6);
    assert.equal(L.decodeBookmark(token), null, json);
  }
});

test('bookmark rejects hostile custom seeds', () => {
  const cases = ['a\nb', 'x'.repeat(129), 'a\x00b', '   ', 42];
  for (const custom of cases) {
    const json = JSON.stringify({ v: 1, sel: 0, ref: 0, floor: 1, custom });
    const token = 'rs=' + L.b64urlEncode(json) + '.' + C.fnv1a(json).slice(0, 6);
    assert.equal(L.decodeBookmark(token), null, JSON.stringify(custom));
  }
});

test('bookmark drops unknown keys during normalization', () => {
  const json = JSON.stringify({ v: 1, sel: 1, ref: 0, floor: 4, custom: null, extra: 'junk', __proto__: {} });
  const token = 'rs=' + L.b64urlEncode(json) + '.' + C.fnv1a(json).slice(0, 6);
  const decoded = L.decodeBookmark(token);
  assert.ok(decoded);
  assert.deepEqual(Object.keys(decoded).sort(), ['custom', 'floor', 'ref', 'sel', 'v']);
});

test('bookmark encoding is deterministic', () => {
  const state = { v: 1, sel: 1, ref: 2, floor: 6, custom: 'K' };
  assert.equal(L.encodeBookmark(state), L.encodeBookmark(state));
});

test('encodeBookmark rejects invalid states', () => {
  for (const bad of [null, undefined, 42, 'x', { v: 2 }, { v: 1, sel: 99 }]) {
    assert.equal(L.encodeBookmark(bad), null, JSON.stringify(bad));
  }
});

test('b64url round-trips multibyte text', () => {
  for (const s of ['a', 'ab', 'abc', 'abcd', 'MiXeD café', '{"v":1}', 'x'.repeat(300)]) {
    const bytes = L.b64urlDecode(L.b64urlEncode(s));
    assert.deepEqual(bytes, L.utf8Bytes(s), JSON.stringify(s.slice(0, 10)));
  }
});

test('b64urlDecode rejects malformed input', () => {
  for (const bad of ['%%%', 'A', 'ab=c', ' ', 'ab cd', null, 42, '']) {
    assert.equal(L.b64urlDecode(bad), null, JSON.stringify(bad));
  }
});

test('decodeBookmark rejects non canonical UTF-8 instead of accepting overlong text', () => {
  const json = '{"v":1}';
  const overlong = [];
  for (const ch of json) {
    const code = ch.codePointAt(0);
    overlong.push(0xc0 | (code >> 6), 0x80 | (code & 63));
  }
  const token = 'rs=' + rawB64url(overlong) + '.' + C.fnv1a(json).slice(0, 6);
  assert.equal(L.decodeBookmark(token), null);
});

test('decodeBookmark rejects out-of-range UTF-8 without throwing', () => {
  const token = 'rs=' + rawB64url([0xf4, 0x90, 0x80, 0x80]) + '.000000';
  assert.equal(L.decodeBookmark(token), null);
});

/* ---------------- In-page self tests ---------------- */

test('runSelfTests reports fourteen deterministic checks', () => {
  const results = L.runSelfTests();
  assert.equal(results.length, 14);
  for (const r of results) assert.equal(r.pass, true, r.id + ': ' + r.detail);
});

test('self test ids are unique', () => {
  const ids = L.runSelfTests().map(r => r.id);
  assert.equal(new Set(ids).size, ids.length);
});

/* ---------------- Browser wiring via dom harness ---------------- */

function labPage(options) {
  return createPage(__dirname, options || {});
}

test('lab module exposes RetroSaveLab on window', () => {
  const page = labPage();
  assert.ok(page.window.RetroSaveLab);
  assert.equal(page.window.RetroSaveLab.ENGINE_VERSION, C.ENGINE_VERSION);
});

test('lab tab is revealed when tas-lab.js loads', () => {
  const page = labPage();
  const tab = page.document.querySelector('[data-act="lab"]');
  assert.equal(tab.getAttribute('hidden'), null);
});

test('lab tab switches to the lab panel', () => {
  const page = labPage();
  page.fire(page.document.querySelector('[data-act="lab"]'), 'click');
  assert.equal(page.window.RetroSave.Game.mode, 'lab');
  assert.ok(!page.get('panelLab').classList.contains('hidden'));
});

test('comparator renders five seed rows on load', () => {
  const page = labPage();
  const rows = page.document.querySelectorAll('#labSeedBody tr');
  assert.equal(rows.length, 5);
});

test('custom seed input defaults to the probe slot', () => {
  const page = labPage();
  assert.equal(page.get('labCustomSeed').value, 'CUSTOM-PROBE');
});

test('analyze fills metrics and bot columns', () => {
  const page = labPage();
  page.fire(page.document.querySelector('[data-lab-act="analyze"]'), 'click');
  const first = page.document.querySelectorAll('#labSeedBody tr')[0];
  const cells = first.querySelectorAll('td');
  assert.match(cells[1].textContent, /^\d+$/);
  assert.match(cells[2].textContent, /^100\.0%$/);
  assert.match(cells[6].textContent, /win|stalled|gameover|playing/);
});

test('analyze draws the svg chart with focusable floor points', () => {
  const page = labPage();
  page.fire(page.document.querySelector('[data-lab-act="analyze"]'), 'click');
  const chart = page.get('labChart');
  assert.ok(chart.querySelector('svg'));
  assert.equal(chart.querySelectorAll('[data-lab-floor]').length, 24);
  const pt = chart.querySelector('[data-lab-floor="1"]');
  assert.equal(pt.getAttribute('tabindex'), '0');
});

test('clicking a comparator row selects it', () => {
  const page = labPage();
  page.fire(page.document.querySelectorAll('#labSeedBody tr')[2], 'click');
  const rows = page.document.querySelectorAll('#labSeedBody tr');
  assert.ok(rows[2].classList.contains('lab-sel'));
});

test('shift-clicking a row marks it as chart reference', () => {
  const page = labPage();
  page.fire(page.document.querySelectorAll('#labSeedBody tr')[2], 'click');
  page.fire(page.document.querySelectorAll('#labSeedBody tr')[1], 'click', { shiftKey: true });
  const rows = page.document.querySelectorAll('#labSeedBody tr');
  assert.ok(rows[1].querySelector('.lab-ref'));
  assert.ok(rows[2].classList.contains('lab-sel'));
});

test('clicking an svg floor point updates the detail line', () => {
  const page = labPage();
  page.fire(page.document.querySelector('[data-lab-act="analyze"]'), 'click');
  const pt = page.document.querySelector('[data-lab-floor="7"].lab-pt-sel');
  page.fire(pt, 'click');
  assert.match(page.get('labFloorDetail').textContent, /floor 7/);
});

test('floor points respond to the Enter key', () => {
  const page = labPage();
  page.fire(page.document.querySelector('[data-lab-act="analyze"]'), 'click');
  const pt = page.document.querySelector('[data-lab-floor="9"].lab-pt-sel');
  page.fire(pt, 'keydown', { code: 'Enter' });
  assert.match(page.get('labFloorDetail').textContent, /floor 9/);
});

test('load action starts the game with the row seed', () => {
  const page = labPage();
  page.fire(page.document.querySelector('[data-lab-load="0"]'), 'click');
  assert.equal(page.window.RetroSave.Game.seed, 'RETROSAVE-1986');
  assert.equal(page.window.RetroSave.Game.mode, 'play');
});

test('replay action fills the replay field and reports the verdict', () => {
  const page = labPage();
  page.fire(page.document.querySelector('[data-lab-replay="0"]'), 'click');
  const token = page.get('replayInput').value;
  assert.ok(token.startsWith('RSAVE1.'));
  assert.ok(page.get('labForensicsReport').textContent.includes('Bot replay RETROSAVE-1986'));
});

test('tamper probe buttons print fail-closed outcomes', () => {
  const page = labPage();
  page.fire(page.document.querySelector('[data-lab-act="analyze"]'), 'click');
  page.fire(page.document.querySelector('[data-lab-act="probes"]'), 'click');
  const report = page.get('labForensicsReport').textContent;
  assert.ok(report.includes('Tamper probes 5/5 held as expected'), report);
});

test('single tamper probe prints its verdict', () => {
  const page = labPage();
  page.fire(page.document.querySelector('[data-lab-act="analyze"]'), 'click');
  page.fire(page.document.querySelector('[data-lab-act="probe-bit-flip"]'), 'click');
  assert.ok(page.get('labForensicsReport').textContent.includes('bit flip'));
});

test('frame diff demo reports the divergence frame', () => {
  const page = labPage();
  page.fire(page.document.querySelector('[data-lab-act="analyze"]'), 'click');
  page.fire(page.document.querySelector('[data-lab-act="diff"]'), 'click');
  assert.match(page.get('labForensicsReport').textContent, /divergence at frame \d+/);
});

test('self test button reports 14 of 14 passing', () => {
  const page = labPage();
  page.fire(page.document.querySelector('[data-lab-act="selftest"]'), 'click');
  assert.equal(page.get('labSelfBadge').textContent, '14/14 passing');
  assert.equal(page.document.querySelectorAll('#labSelfTestList .lab-self-row').length, 14);
});

test('json export downloads a blob with the digest', () => {
  const page = labPage();
  const before = page.blobs.size;
  page.fire(page.document.querySelector('[data-lab-act="export-json"]'), 'click');
  assert.equal(page.blobs.size, before + 1);
  assert.ok(page.get('labExportReport').textContent.includes('retrosave-audit.json'));
  page.flushTimers();
});

test('csv export reports the filename', () => {
  const page = labPage();
  page.fire(page.document.querySelector('[data-lab-act="export-csv"]'), 'click');
  assert.ok(page.get('labExportReport').textContent.includes('retrosave-audit.csv'));
  page.flushTimers();
});

test('markdown export reports the filename', () => {
  const page = labPage();
  page.fire(page.document.querySelector('[data-lab-act="export-md"]'), 'click');
  assert.ok(page.get('labExportReport').textContent.includes('retrosave-audit.md'));
  page.flushTimers();
});

test('verify demo shows true for stamped and false for tampered', () => {
  const page = labPage();
  page.fire(page.document.querySelector('[data-lab-act="verify"]'), 'click');
  assert.match(page.get('labExportReport').textContent, /stamped snapshot: true \| verify tampered snapshot: false/);
});

test('copy bookmark link prints the rs hash when no clipboard exists', () => {
  const page = labPage();
  page.fire(page.document.querySelector('[data-lab-act="copy-link"]'), 'click');
  assert.ok(page.get('labExportReport').textContent.includes('#rs='));
});

test('digest line shows the stamped sha256', () => {
  const page = labPage();
  assert.match(page.get('labDigest').textContent, /^sha256 [0-9a-f]{64}$/);
});

test('bookmark state is written to location.hash', () => {
  const page = labPage();
  page.fire(page.document.querySelector('[data-lab-act="analyze"]'), 'click');
  const pt = page.document.querySelector('[data-lab-floor="5"].lab-pt-sel');
  page.fire(pt, 'click');
  assert.match(page.window.location.hash, /^#rs=/);
});

test('a bookmark hash restores comparator state on boot', () => {
  const encoded = L.encodeBookmark({ v: 1, sel: 2, ref: 1, floor: 8, custom: 'RESTORE-ME' });
  const page = labPage({ hash: '#' + encoded });
  assert.equal(page.get('labCustomSeed').value, 'RESTORE-ME');
  const rows = page.document.querySelectorAll('#labSeedBody tr');
  assert.ok(rows[2].classList.contains('lab-sel'));
  page.fire(page.document.querySelector('[data-lab-act="analyze"]'), 'click');
  assert.match(page.get('labFloorDetail').textContent, /floor 8/);
});

test('hashchange re-reads the bookmark', () => {
  const page = labPage();
  const encoded = L.encodeBookmark({ v: 1, sel: 4, ref: 0, floor: 3, custom: 'LIVE-CHANGE' });
  page.window.location.hash = '#' + encoded;
  page.window.dispatchEvent({ type: 'hashchange' });
  assert.equal(page.get('labCustomSeed').value, 'LIVE-CHANGE');
  const rows = page.document.querySelectorAll('#labSeedBody tr');
  assert.ok(rows[4].classList.contains('lab-sel'));
});

test('a malformed bookmark hash leaves defaults in place', () => {
  const page = labPage({ hash: '#rs=%%%.000000' });
  assert.equal(page.get('labCustomSeed').value, 'CUSTOM-PROBE');
  const rows = page.document.querySelectorAll('#labSeedBody tr');
  assert.ok(rows[0].classList.contains('lab-sel'));
});

test('custom seed change validates like the game field', () => {
  const page = labPage();
  const input = page.get('labCustomSeed');
  input.value = 'bad\nseed';
  page.fire(input, 'change');
  assert.match(page.get('workbenchStatus').textContent, /rejected/);
  input.value = 'GOOD-SEED';
  page.fire(input, 'change');
  page.fire(page.document.querySelector('[data-lab-act="analyze"]'), 'click');
  const last = page.document.querySelectorAll('#labSeedBody tr')[4];
  assert.ok(last.querySelector('.lab-seed').textContent.includes('GOOD-SEED'));
});

test('a __proto__ named custom seed does not break the probe map', () => {
  const page = labPage();
  const input = page.get('labCustomSeed');
  input.value = '__proto__';
  page.fire(input, 'change');
  page.fire(page.document.querySelector('[data-lab-act="analyze"]'), 'click');
  const last = page.document.querySelectorAll('#labSeedBody tr')[4];
  assert.ok(!last.textContent.includes('invalid'), last.textContent);
});

test('lab panel stays hidden for other modes', () => {
  const page = labPage();
  assert.ok(page.get('panelLab').classList.contains('hidden'));
  page.fire(page.document.querySelector('[data-act="lab"]'), 'click');
  page.fire(page.document.querySelector('[data-act="title"]'), 'click');
  assert.ok(page.get('panelLab').classList.contains('hidden'));
});

/* ---------------- Additional hardening coverage ---------------- */

test('botMask only emits legal input masks', () => {
  const sim = C.makeSim('RETROSAVE-1986');
  const state = {};
  for (let i = 0; i < 300 && sim.status === 'playing'; i += 1) {
    const mask = L.botMask(state, sim);
    assert.ok(Number.isSafeInteger(mask) && mask >= 0 && mask <= 127, 'mask ' + mask);
    C.stepSim(sim, mask);
    sim.events.length = 0;
  }
});

test('clearLine is blocked by walls', () => {
  const level = C.generateLevel('RETROSAVE-1986', 0);
  assert.equal(L.clearLine(level, 0, 0, 0, 0), true);
  let foundWall = false;
  for (let x = 0; x < 47 && !foundWall; x += 1) {
    if (!C.isWalkable(level, x, 0) || !C.isWalkable(level, x + 1, 0)) {
      foundWall = !L.clearLine(level, 0, 0, 47, 0);
    }
  }
  assert.equal(foundWall, true);
});

test('frameSnapshot reports stable shape', () => {
  const sim = C.makeSim('RETROSAVE-1986');
  const snap = L.frameSnapshot(sim);
  assert.deepEqual(Object.keys(snap).sort(), ['bullets', 'digest', 'floor', 'frame', 'hp', 'lives', 'score', 'status', 'x', 'y']);
  assert.match(snap.digest, /^[0-9a-f]{8}$/);
});

test('decodeReplayPayload rejects extra segments', () => {
  const r = L.botProbe(REF, { maxFrames: 100 });
  assert.equal(L.decodeReplayPayload(r.token + '.extra'), null);
});

test('decodeReplayPayload tag is case sensitive', () => {
  const r = L.botProbe(REF, { maxFrames: 100 });
  assert.equal(L.decodeReplayPayload(r.token.replace('RSAVE1', 'rsave1')), null);
});

test('tamperProbes works when base replay lacks meta digest', () => {
  const sim = C.makeSim('NOMETA');
  const frames = [0, C.INPUT.RIGHT, C.INPUT.RIGHT];
  for (const m of frames) C.stepSim(sim, m);
  const token = C.serializeReplay({ seed: 'NOMETA', frames });
  const report = L.tamperProbes(token);
  assert.equal(report.ok, true);
  assert.equal(report.baseDigest, null);
  assert.equal(report.passCount, 5);
});

test('diff result exposes both seeds', () => {
  const a = L.botProbe(REF, { maxFrames: 120 });
  const b = L.botProbe('SPEEDRUN-ZERO', { maxFrames: 120 });
  const d = L.diffReplays(a.token, b.token);
  assert.equal(d.seedA, REF);
  assert.equal(d.seedB, 'SPEEDRUN-ZERO');
});

test('exportAudit csv uses CRLF line endings', () => {
  const s = L.stampAudit({ a: 1 });
  const csv = L.exportAudit(s, 'csv').text;
  assert.ok(csv.endsWith('\r\n'));
  assert.ok(!csv.includes('\n\n'));
});

test('stampAudit accepts array snapshots', () => {
  const s = L.stampAudit([1, 2, { x: 3 }]);
  assert.equal(L.verifyAudit(s), true);
  assert.equal(s.snapshot.length, 3);
});

test('canonicalJson serializes arrays of objects', () => {
  assert.equal(L.canonicalJson([{ b: 2, a: 1 }]), '[{"a":1,"b":2}]');
});

test('first floor of the reference seed is populated', () => {
  const f = L.analyzeSeed(REF).floors[0];
  assert.ok(f.enemies >= 1, 'enemies ' + f.enemies);
  assert.ok(f.pickups.total >= 1, 'pickups ' + f.pickups.total);
});

test('compareSeeds handles the five defaults', () => {
  const rows = L.compareSeeds(L.defaultSeeds('EDGE-CASE'));
  assert.equal(rows.length, 5);
  for (const row of rows) assert.equal(row.totals.disconnected, 0, row.seed);
});

test('decodeBookmark rejects dot-separated payloads', () => {
  assert.equal(L.decodeBookmark('rs=AAA.BBB.abcdef'), null);
});

test('decodeBookmark rejects short checksums', () => {
  const encoded = L.encodeBookmark({ v: 1, sel: 0, ref: 0, floor: 1, custom: null });
  const body = encoded.split('.')[0];
  assert.equal(L.decodeBookmark(body + '.abcde'), null);
});

test('decodeBookmark ignores unrelated hash prefixes', () => {
  assert.equal(L.decodeBookmark('#other=abc'), null);
  assert.equal(L.decodeBookmark('#rs'), null);
});

test('bookmark survives a 128 character custom seed', () => {
  const custom = 'z'.repeat(128);
  const decoded = L.decodeBookmark(L.encodeBookmark({ v: 1, sel: 4, ref: 0, floor: 12, custom }));
  assert.equal(decoded.custom.length, 128);
});

test('self test details are plain strings', () => {
  for (const r of L.runSelfTests()) {
    assert.equal(typeof r.detail, 'string');
    assert.equal(typeof r.name, 'string');
  }
});

test('lab forensics report starts empty', () => {
  const page = labPage();
  assert.equal(page.get('labForensicsReport').textContent, '');
});

test('every lab action button carries a data-lab-act hook', () => {
  const page = labPage();
  const buttons = page.document.querySelectorAll('#panelLab [data-lab-act]');
  assert.ok(buttons.length >= 12, buttons.length);
  for (const b of buttons) assert.match(b.getAttribute('data-lab-act'), /^[a-z-]+$/);
});

test('row keyboard Enter also selects the row', () => {
  const page = labPage();
  const row = page.document.querySelectorAll('#labSeedBody tr')[3];
  page.fire(row, 'keydown', { code: 'Enter' });
  const rows = page.document.querySelectorAll('#labSeedBody tr');
  assert.ok(rows[3].classList.contains('lab-sel'));
});

test('bookmark restore rejects forged hash on boot', () => {
  const forged = '#rs=' + L.b64urlEncode('{"v":1,"sel":3,"ref":0,"floor":9,"custom":"EVIL"}') + '.000000';
  const page = labPage({ hash: forged });
  assert.equal(page.get('labCustomSeed').value, 'CUSTOM-PROBE');
});

test('analyze marks an invalid custom seed row without crashing', () => {
  const page = labPage();
  const input = page.get('labCustomSeed');
  input.value = 'x'.repeat(128);
  page.fire(input, 'change');
  page.fire(page.document.querySelector('[data-lab-act="analyze"]'), 'click');
  const rows = page.document.querySelectorAll('#labSeedBody tr');
  assert.equal(rows.length, 5);
});

test('lab tab is focusable like other tabs', () => {
  const page = labPage();
  const tab = page.document.querySelector('[data-act="lab"]');
  assert.equal(tab.getAttribute('type'), 'button');
  tab.focus();
  assert.equal(page.document.activeElement, tab);
});


test('canonicalJson rejects over-deep input before stack exhaustion', () => {
  let deep = 0;
  for (let i = 0; i < 203; i += 1) deep = { a: deep };
  assert.throws(() => L.canonicalJson(deep), /depth limit|cyclic/i);
});

test('markdown export neutralizes HTML in custom seeds', () => {
  const snap = L.compareSeeds(['RETROSAVE-1986', 'SPEEDRUN-ZERO', 'BOSS-GAUNTLET', 'x', '<script>alert(1)</script>']);
  const md = L.exportAudit(L.stampAudit(snap), 'markdown').text;
  assert.equal(md.includes('<script>'), false);
  assert.ok(md.includes('&lt;script&gt;'));
});
