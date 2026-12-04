/*
 * RetroSave TAS and Seed-Forensics Lab.
 * Pure and dependency free: runs in the browser as window.RetroSaveLab and
 * under Node as a CommonJS module. Browser wiring only boots when a document
 * exists. SHA-256 follows FIPS 180-4 and is used for integrity digests only;
 * like FNV-1a it is not an authentication signature.
 */
(function (global) {
  'use strict';

  const Core = (typeof module !== 'undefined' && module.exports) ? require('./game.js') : global.RetroSaveCore;
  if (!Core) throw new Error('RetroSaveLab needs RetroSaveCore loaded first');

  /* ------------------------------------------------------------------ */
  /* UTF-8 bytes (same rules as game.js)                                  */
  /* ------------------------------------------------------------------ */

  function utf8Bytes(value) {
    const bytes = [];
    for (const char of String(value)) {
      let code = char.codePointAt(0);
      if (code >= 0xd800 && code <= 0xdfff) code = 0xfffd;
      if (code < 128) bytes.push(code);
      else if (code < 2048) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63));
      else if (code < 65536) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
      else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    }
    return bytes;
  }

  /* ------------------------------------------------------------------ */
  /* SHA-256 (FIPS 180-4, integrity only)                                 */
  /* ------------------------------------------------------------------ */

  const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);

  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }

  function sha256Bytes(input) {
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const ml = input.length;
    const blocks = Math.ceil((ml + 9) / 64) * 64;
    const msg = new Uint8Array(blocks);
    msg.set(input.length <= msg.length ? input : []);
    msg[ml] = 0x80;
    const hi = Math.floor(ml * 8 / 0x100000000);
    const lo = (ml * 8) >>> 0;
    msg[blocks - 8] = hi >>> 24;
    msg[blocks - 7] = hi >>> 16;
    msg[blocks - 6] = hi >>> 8;
    msg[blocks - 5] = hi;
    msg[blocks - 4] = lo >>> 24;
    msg[blocks - 3] = lo >>> 16;
    msg[blocks - 2] = lo >>> 8;
    msg[blocks - 1] = lo;
    const W = new Uint32Array(64);
    for (let off = 0; off < blocks; off += 64) {
      for (let t = 0; t < 16; t += 1) {
        W[t] = ((msg[off + t * 4] << 24) | (msg[off + t * 4 + 1] << 16) | (msg[off + t * 4 + 2] << 8) | msg[off + t * 4 + 3]) >>> 0;
      }
      for (let t = 16; t < 64; t += 1) {
        const s0 = rotr(W[t - 15], 7) ^ rotr(W[t - 15], 18) ^ (W[t - 15] >>> 3);
        const s1 = rotr(W[t - 2], 17) ^ rotr(W[t - 2], 19) ^ (W[t - 2] >>> 10);
        W[t] = (W[t - 16] + s0 + W[t - 7] + s1) >>> 0;
      }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (let t = 0; t < 64; t += 1) {
        const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + s1 + ch + SHA256_K[t] + W[t]) >>> 0;
        const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (s0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    const out = new Uint8Array(32);
    for (let i = 0; i < 8; i += 1) {
      out[i * 4] = H[i] >>> 24;
      out[i * 4 + 1] = H[i] >>> 16;
      out[i * 4 + 2] = H[i] >>> 8;
      out[i * 4 + 3] = H[i];
    }
    return out;
  }

  function hexOf(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, '0');
    return out;
  }

  function sha256Hex(text) { return hexOf(sha256Bytes(utf8Bytes(text))); }
  function sha256BytesHex(bytes) { return hexOf(sha256Bytes(bytes)); }

  /* ------------------------------------------------------------------ */
  /* Canonical JSON and safe export encodings                             */
  /* ------------------------------------------------------------------ */

  function canonicalJson(value, seen) {
    const stack = seen || [];
    if (stack.length > 200) throw new TypeError('nested value exceeds the canonical depth limit');
    if (value === null) return 'null';
    const t = typeof value;
    if (t === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null';
    if (t === 'string') return JSON.stringify(value);
    if (t === 'boolean') return value ? 'true' : 'false';
    if (Array.isArray(value)) {
      if (stack.indexOf(value) !== -1) throw new TypeError('cyclic value cannot be canonicalized');
      return '[' + value.map(function (item) { return canonicalJson(item, stack.concat([value])); }).join(',') + ']';
    }
    if (t === 'object') {
      if (stack.indexOf(value) !== -1) throw new TypeError('cyclic value cannot be canonicalized');
      const keys = Object.keys(value).sort();
      const next = stack.concat([value]);
      return '{' + keys.map(function (k) { return JSON.stringify(k) + ':' + canonicalJson(value[k], next); }).join(',') + '}';
    }
    return 'null';
  }

  // A leading apostrophe keeps spreadsheet apps from evaluating a cell.
  function csvCell(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
    let s = String(value);
    const lead = (s.match(/^[\s\p{Cc}\p{Cf}\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufe00-\ufe0f\ufeff]*/u) || [''])[0];
    const rest = s.slice(lead.length);
    if (lead.length > 0 || /^[=+\-@]/.test(rest)) s = "'" + s;
    if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function mdCell(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/\\/g, '\\\\')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\|/g, '\\|')
      .replace(/`/g, '\\`')
      .replace(/([\[\]])/g, '\\$1')
      .replace(/[\r\n]+/g, ' ');
  }

  function flattenInto(value, prefix, out, depth) {
    const at = depth || 0;
    if (at > 200) throw new TypeError('audit snapshot exceeds the export depth limit');
    if (value && typeof value === 'object') {
      for (const key of Object.keys(value)) flattenInto(value[key], prefix ? prefix + '.' + key : key, out, at + 1);
    } else {
      out.push([prefix, value === undefined ? null : value]);
    }
    return out;
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ------------------------------------------------------------------ */
  /* Seed comparator: 12-floor topology and difficulty metrics            */
  /* ------------------------------------------------------------------ */

  function floorMetrics(seed, levelIndex) {
    const level = Core.generateLevel(seed, levelIndex);
    const reach = Core.levelReachable(level);
    const path = Core.findPath(level);
    let enemies = 0, enemyHp = 0;
    for (const en of level.enemies) { enemies += 1; enemyHp += en.hp; }
    const pickups = { total: level.pickups.length, health: 0, score: 0, bonus: 0 };
    for (const pk of level.pickups) {
      if (pk.kind === 'HEALTH') pickups.health += 1;
      else if (pk.kind === 'SCORE') pickups.score += 1;
      else pickups.bonus += 1;
    }
    return {
      index: levelIndex,
      floor: levelIndex + 1,
      spawn: { x: level.spawn.x, y: level.spawn.y },
      exit: { x: level.exit.x, y: level.exit.y },
      rooms: level.rooms.length,
      path: path ? path.length - 1 : null,
      reachable: reach.reachable,
      floorTiles: reach.floors,
      reachRatio: reach.floors === 0 ? 1 : reach.reachable / reach.floors,
      connected: reach.connected,
      enemies: enemies,
      enemyHp: enemyHp,
      boss: level.boss ? level.boss.kind : null,
      bossHp: level.boss ? level.boss.hp : 0,
      pickups: pickups
    };
  }

  function analyzeSeed(seed) {
    const floors = [];
    for (let i = 0; i < 12; i += 1) floors.push(floorMetrics(seed, i));
    const totals = {
      path: 0, pathMissing: 0, enemies: 0, enemyHp: 0, bosses: 0, bossHp: 0,
      pickups: 0, health: 0, scorePickups: 0, bonus: 0, minRatio: 1, disconnected: 0
    };
    for (const f of floors) {
      if (f.path === null) totals.pathMissing += 1; else totals.path += f.path;
      totals.enemies += f.enemies; totals.enemyHp += f.enemyHp;
      if (f.boss) { totals.bosses += 1; totals.bossHp += f.bossHp; }
      totals.pickups += f.pickups.total; totals.health += f.pickups.health;
      totals.scorePickups += f.pickups.score; totals.bonus += f.pickups.bonus;
      if (f.reachRatio < totals.minRatio) totals.minRatio = f.reachRatio;
      if (!f.connected) totals.disconnected += 1;
    }
    return { seed: String(seed), seedHash: Core.fnv1a(seed), floors: floors, totals: totals };
  }

  function compareSeeds(seeds) {
    if (!Array.isArray(seeds) || seeds.length < 1 || seeds.length > 8) throw new RangeError('comparator needs 1 to 8 seeds');
    return seeds.map(analyzeSeed);
  }

  function dailySeed(date) {
    const now = date || new Date();
    const stamp = String(now.getUTCFullYear()) + '-' + String(now.getUTCMonth() + 1).padStart(2, '0') + '-' + String(now.getUTCDate()).padStart(2, '0');
    return 'RETROSAVE-DAILY-' + stamp;
  }

  function defaultSeeds(custom) {
    const slot = custom === undefined || custom === null ? 'CUSTOM-PROBE' : custom;
    return ['RETROSAVE-1986', dailySeed(), 'SPEEDRUN-ZERO', 'BOSS-GAUNTLET', slot];
  }

  /* ------------------------------------------------------------------ */
  /* Deterministic bot probe (60 Hz BFS navigator plus boss duelist)      */
  /* ------------------------------------------------------------------ */

  function clearLine(level, x1, y1, x2, y2) {
    const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1);
    let x = x1, y = y1;
    while (x !== x2 || y !== y2) {
      if (!Core.isWalkable(level, x, y)) return false;
      x += dx; y += dy;
    }
    return true;
  }

  function fightAnchor(level, boss) {
    for (const dist of [3, 4, 5, 2, 6]) {
      for (const pair of [[-dist, 0], [dist, 0], [0, -dist], [0, dist]]) {
        const x = boss.x + pair[0], y = boss.y + pair[1];
        if (Core.isWalkable(level, x, y) && clearLine(level, x, y, boss.x, boss.y)) return { x: x, y: y };
      }
    }
    return null;
  }

  function steer(px, py, tx, ty) {
    let mask = 0;
    const dx = tx - px, dy = ty - py;
    if (dx > 0.04) mask |= Core.INPUT.RIGHT; else if (dx < -0.04) mask |= Core.INPUT.LEFT;
    if (dy > 0.04) mask |= Core.INPUT.DOWN; else if (dy < -0.04) mask |= Core.INPUT.UP;
    return mask;
  }

  function navMask(state, sim, target) {
    const p = sim.player;
    const cx = Math.floor(p.x), cy = Math.floor(p.y);
    if (!state.nav || state.nav.tx !== target.x || state.nav.ty !== target.y ||
        state.nav.cx !== cx || state.nav.cy !== cy || state.nav.floor !== sim.levelIndex) {
      const path = Core.findPath(sim.level, { x: cx, y: cy }, target);
      state.nav = { tx: target.x, ty: target.y, cx: cx, cy: cy, floor: sim.levelIndex, path: path };
    }
    const path = state.nav.path;
    const base = (!path || path.length < 2)
      ? steer(p.x, p.y, target.x + 0.5, target.y + 0.5)
      : steer(p.x, p.y, path[1].x + 0.5, path[1].y + 0.5);
    return base | Core.INPUT.SHOOT;
  }

  function engageMask(sim, boss, anchor) {
    const p = sim.player;
    const bx = boss.x + 0.5, by = boss.y + 0.5;
    const dx = bx - p.x, dy = by - p.y;
    const horizontal = anchor.y === boss.y;
    const axisD = horizontal ? dx : dy;
    const axisA = horizontal ? dy : dx;
    if (Math.abs(axisA) > 0.18) return horizontal ? (dy > 0 ? Core.INPUT.DOWN : Core.INPUT.UP) : (dx > 0 ? Core.INPUT.RIGHT : Core.INPUT.LEFT);
    const toward = horizontal ? (dx > 0 ? Core.INPUT.RIGHT : Core.INPUT.LEFT) : (dy > 0 ? Core.INPUT.DOWN : Core.INPUT.UP);
    const away = horizontal ? (dx > 0 ? Core.INPUT.LEFT : Core.INPUT.RIGHT) : (dy > 0 ? Core.INPUT.UP : Core.INPUT.DOWN);
    if (Math.abs(axisD) < 2.3) return Core.INPUT.SHOOT | away;
    const facingOk = horizontal
      ? (p.facing.y === 0 && Math.sign(p.facing.x) === Math.sign(dx))
      : (p.facing.x === 0 && Math.sign(p.facing.y) === Math.sign(dy));
    if (Math.abs(axisD) > 3.5 || !facingOk) return Core.INPUT.SHOOT | toward;
    return Core.INPUT.SHOOT;
  }

  function botMask(state, sim) {
    const level = sim.level, p = sim.player;
    const boss = level.boss && !level.boss.dead ? level.boss : null;
    if (!boss) { state.engaged = null; return navMask(state, sim, level.exit); }
    const anchor = state.engaged || fightAnchor(level, boss) || { x: boss.x, y: boss.y };
    if (state.engaged) {
      if (Math.abs(p.x - (anchor.x + 0.5)) > 0.9 || Math.abs(p.y - (anchor.y + 0.5)) > 0.9) {
        state.engaged = null;
      } else {
        return engageMask(sim, boss, anchor);
      }
    }
    const near = Math.abs(p.x - (anchor.x + 0.5)) < 0.35 && Math.abs(p.y - (anchor.y + 0.5)) < 0.35;
    if (near) { state.engaged = anchor; return engageMask(sim, boss, anchor); }
    return navMask(state, sim, anchor);
  }

  function boundedInt(value, min, max, label) {
    if (!Number.isSafeInteger(value) || value < min || value > max) throw new RangeError(label + ' must be an integer from ' + min + ' to ' + max);
    return value;
  }

  function ownOpt(o, name) {
    return Object.prototype.hasOwnProperty.call(o, name) ? o[name] : undefined;
  }

  function botProbe(seed, opts) {
    const o = opts === undefined ? {} : opts;
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw new TypeError('probe options must be an object');
    const maxFrames = boundedInt(ownOpt(o, 'maxFrames') === undefined ? 40000 : ownOpt(o, 'maxFrames'), 1, Core.MAX_REPLAY_FRAMES, 'maxFrames');
    const perFloorCap = boundedInt(ownOpt(o, 'perFloorCap') === undefined ? Math.min(3200, maxFrames) : ownOpt(o, 'perFloorCap'), 60, maxFrames, 'perFloorCap');
    const sim = Core.makeSim(seed);
    const frames = [];
    const state = {};
    let floorFrames = 0, lastFloor = -1, capped = false;
    while (frames.length < maxFrames && sim.status === 'playing') {
      if (sim.levelIndex !== lastFloor) { lastFloor = sim.levelIndex; floorFrames = 0; state.nav = null; state.engaged = null; }
      if (floorFrames >= perFloorCap) { capped = true; break; }
      const mask = botMask(state, sim);
      frames.push(mask);
      Core.stepSim(sim, mask);
      sim.events.length = 0;
      floorFrames += 1;
    }
    const token = Core.serializeReplay({
      seed: sim.seed,
      frames: frames,
      meta: {
        engineVersion: Core.ENGINE_VERSION,
        stateDigest: Core.simulationDigest(sim),
        score: sim.score,
        level: sim.levelIndex + 1
      }
    });
    return {
      seed: sim.seed,
      frames: frames,
      token: token,
      status: capped && sim.status === 'playing' ? 'stalled' : sim.status,
      score: sim.score,
      floorsCleared: sim.clearedFloors,
      floor: sim.levelIndex + 1,
      lives: sim.lives,
      hp: sim.player.hp,
      stateDigest: Core.simulationDigest(sim)
    };
  }

  /* ------------------------------------------------------------------ */
  /* RSAVE1 payload surgery (for forensics probes only)                   */
  /* ------------------------------------------------------------------ */

  function decodeReplayPayload(token) {
    if (typeof token !== 'string' || token.length > Core.MAX_REPLAY_FRAMES * 24) return null;
    const t = token.trim();
    const parts = t.split('.');
    if (parts.length !== 3 || parts[0] !== 'RSAVE1' || !/^[0-9a-f]{8}$/.test(parts[2])) return null;
    let json;
    try {
      json = Core.base64Decode(parts[1]);
      if (Core.base64Encode(json) !== parts[1]) return null;
    } catch (e) { return null; }
    if (Core.fnv1a(json) !== parts[2]) return null;
    let payload;
    try { payload = JSON.parse(json); } catch (e) { return null; }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    return { json: json, payload: payload, parts: parts };
  }

  function encodeReplayPayload(payload) {
    const json = JSON.stringify(payload).replace(/[\u0080-\uffff]/g, function (char) {
      return '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0');
    });
    return 'RSAVE1.' + Core.base64Encode(json) + '.' + Core.fnv1a(json);
  }

  /* ------------------------------------------------------------------ */
  /* Replay frame diff and desync forensics                               */
  /* ------------------------------------------------------------------ */

  function frameSnapshot(sim) {
    return {
      frame: sim.frame,
      floor: sim.levelIndex + 1,
      x: sim.player.x,
      y: sim.player.y,
      hp: sim.player.hp,
      lives: sim.lives,
      score: sim.score,
      status: sim.status,
      bullets: sim.bullets.length,
      digest: Core.simulationDigest(sim)
    };
  }

  function fieldDeltas(sa, sb, da, db) {
    const out = [];
    const fields = ['frame', 'floor', 'x', 'y', 'hp', 'lives', 'score', 'status', 'bullets'];
    const a = frameSnapshot(sa), b = frameSnapshot(sb);
    for (const f of fields) {
      if (a[f] !== b[f]) out.push({ field: f, a: a[f], b: b[f] });
    }
    if (da !== db) out.push({ field: 'digest', a: da, b: db });
    return out;
  }

  function diffReplays(tokenA, tokenB, opts) {
    const o = opts === undefined ? {} : opts;
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw new TypeError('diff options must be an object');
    const maxFrames = boundedInt(ownOpt(o, 'maxFrames') === undefined ? 60000 : ownOpt(o, 'maxFrames'), 0, Core.MAX_REPLAY_FRAMES, 'maxFrames');
    const replayA = Core.parseReplay(tokenA);
    if (!replayA) return { ok: false, side: 'a', error: 'side A: invalid checksum or replay schema' };
    const replayB = Core.parseReplay(tokenB);
    if (!replayB) return { ok: false, side: 'b', error: 'side B: invalid checksum or replay schema' };
    if (replayA.meta.engineVersion !== undefined && replayA.meta.engineVersion !== Core.ENGINE_VERSION) {
      return { ok: false, side: 'a', error: 'side A: replay uses another engine version' };
    }
    if (replayB.meta.engineVersion !== undefined && replayB.meta.engineVersion !== Core.ENGINE_VERSION) {
      return { ok: false, side: 'b', error: 'side B: replay uses another engine version' };
    }
    const simA = Core.makeSim(replayA.seed);
    const simB = Core.makeSim(replayB.seed);
    const n = Math.min(Math.max(replayA.frames.length, replayB.frames.length), maxFrames);
    let same = 0;
    for (let f = 0; f < n; f += 1) {
      if (f < replayA.frames.length && simA.status === 'playing') Core.stepSim(simA, replayA.frames[f]);
      if (f < replayB.frames.length && simB.status === 'playing') Core.stepSim(simB, replayB.frames[f]);
      simA.events.length = 0; simB.events.length = 0;
      const da = Core.simulationDigest(simA), db = Core.simulationDigest(simB);
      if (da !== db) {
        return {
          ok: true,
          identical: false,
          firstDivergence: f,
          deltas: fieldDeltas(simA, simB, da, db),
          compared: f + 1,
          aFrames: replayA.frames.length,
          bFrames: replayB.frames.length,
          seedA: replayA.seed,
          seedB: replayB.seed
        };
      }
      same += 1;
    }
    return {
      ok: true,
      identical: true,
      firstDivergence: null,
      deltas: [],
      compared: same,
      aFrames: replayA.frames.length,
      bFrames: replayB.frames.length,
      seedA: replayA.seed,
      seedB: replayB.seed,
      finalDigestA: Core.simulationDigest(simA),
      finalDigestB: Core.simulationDigest(simB)
    };
  }

  // A deterministic mutation of a recorded run: swap the input mask at a
  // chosen frame. Used to prove the diff engine pinpoints divergence.
  function mutateReplayFrames(token, frameIndex, mask) {
    const decoded = decodeReplayPayload(token);
    if (!decoded) return null;
    const payload = decoded.payload;
    const length = payload.length;
    const at = boundedInt(frameIndex, 0, Math.max(0, length - 1), 'mutation frame');
    const frames = Core.expandFrames(payload.changes || [], length);
    const next = boundedInt(mask, 0, 127, 'mutation mask');
    frames[at] = next;
    return Core.serializeReplay({ seed: payload.seed, frames: frames, meta: payload.meta || {} });
  }

  /* ------------------------------------------------------------------ */
  /* Adversarial tamper probes (fail-closed verification)                 */
  /* ------------------------------------------------------------------ */

  function tamperProbes(token) {
    const decoded = decodeReplayPayload(token);
    if (!decoded) return { ok: false, error: 'base token does not decode', probes: [] };
    const payload = decoded.payload;
    const parsedBase = Core.parseReplay(token);
    if (!parsedBase) return { ok: false, error: 'base token does not parse', probes: [] };
    const baseDigest = payload.meta && payload.meta.stateDigest;
    const forgedDigest = baseDigest && baseDigest !== '00000000' ? '00000000' : 'ffffffff';
    const length = payload.length;
    const mutations = [];

    const body = decoded.parts[1];
    const flipIndex = body.indexOf('A') === -1 ? 0 : body.indexOf('A');
    const flipped = body.slice(0, flipIndex) + (body[flipIndex] === 'A' ? 'B' : 'A') + body.slice(flipIndex + 1);
    mutations.push({ id: 'bit-flip', label: 'Payload bit flip inside Base64 body', token: 'RSAVE1.' + flipped + '.' + decoded.parts[2], expect: 'rejected' });

    const reordered = { v: payload.v, seed: payload.seed, length: Math.max(3, length), meta: payload.meta || {}, changes: [[2, 8], [1, 4]] };
    mutations.push({ id: 'out-of-order', label: 'Out-of-order frame transitions (re-signed)', token: encodeReplayPayload(reordered), expect: 'rejected' });

    const badMask = { v: payload.v, seed: payload.seed, length: Math.max(1, length), meta: payload.meta || {}, changes: [[0, 200]] };
    mutations.push({ id: 'mask-overflow', label: 'Input mask outside 0-127 (re-signed)', token: encodeReplayPayload(badMask), expect: 'rejected' });

    const wrongEngine = { v: payload.v, seed: payload.seed, length: length, meta: Object.assign({}, payload.meta || {}, { engineVersion: '9.9.9-forensics' }), changes: payload.changes || [] };
    mutations.push({ id: 'engine-mismatch', label: 'Wrong engineVersion (re-signed)', token: encodeReplayPayload(wrongEngine), expect: 'incompatible' });

    const forged = { v: payload.v, seed: payload.seed, length: length, meta: Object.assign({}, payload.meta || {}, { stateDigest: forgedDigest }), changes: payload.changes || [] };
    mutations.push({ id: 'forged-digest', label: 'Forged state digest (re-signed)', token: encodeReplayPayload(forged), expect: 'mismatch' });

    const probes = mutations.map(function (m) {
      const parsed = Core.parseReplay(m.token);
      const verdict = Core.verifyReplay(m.token);
      let rejected;
      if (m.expect === 'rejected') rejected = parsed === null && verdict.valid === false;
      else if (m.expect === 'incompatible') rejected = parsed !== null && verdict.valid === true && verdict.engineCompatible === false;
      else rejected = parsed !== null && verdict.valid === true && verdict.stateMatches === false;
      return {
        id: m.id,
        label: m.label,
        expect: m.expect,
        token: m.token,
        parsed: parsed !== null,
        verdict: verdict,
        rejected: rejected,
        pass: rejected
      };
    });
    return { ok: true, baseDigest: baseDigest === undefined ? null : baseDigest, probes: probes, passCount: probes.filter(function (p) { return p.pass; }).length };
  }

  /* ------------------------------------------------------------------ */
  /* Cached canonical SHA-256 audit exporter                              */
  /* ------------------------------------------------------------------ */

  const auditCache = new Map();
  const AUDIT_CACHE_LIMIT = 64;

  function deepFreeze(value, seen) {
    if (!value || typeof value !== 'object') return value;
    const list = seen || [];
    if (list.length > 200) throw new TypeError('audit snapshot exceeds the freeze depth limit');
    if (list.indexOf(value) !== -1) return value;
    const next = list.concat([value]);
    for (const key of Object.keys(value)) deepFreeze(value[key], next);
    return Object.freeze(value);
  }

  function stampAudit(snapshot) {
    if (snapshot === undefined || snapshot === null || (typeof snapshot !== 'object' && typeof snapshot !== 'string' && typeof snapshot !== 'number' && typeof snapshot !== 'boolean')) {
      throw new TypeError('audit snapshot must be a JSON-serializable value');
    }
    const canonical = canonicalJson(snapshot);
    const cached = auditCache.get(canonical);
    if (cached) return cached;
    const normalized = JSON.parse(canonical);
    const stamped = deepFreeze({
      schema: 'retrosave/audit',
      version: 1,
      digest: sha256Hex(canonical),
      snapshot: normalized
    });
    if (auditCache.size >= AUDIT_CACHE_LIMIT) auditCache.delete(auditCache.keys().next().value);
    auditCache.set(canonical, stamped);
    return stamped;
  }

  function verifyAudit(stamped) {
    if (!stamped || typeof stamped !== 'object' || stamped.schema !== 'retrosave/audit' || stamped.version !== 1) return false;
    if (typeof stamped.digest !== 'string' || !/^[0-9a-f]{64}$/.test(stamped.digest)) return false;
    let canonical;
    try { canonical = canonicalJson(stamped.snapshot); } catch (e) { return false; }
    return sha256Hex(canonical) === stamped.digest;
  }

  function exportAudit(stamped, format) {
    if (!verifyAudit(stamped)) throw new TypeError('export needs a stamped audit object');
    const rows = flattenInto(stamped.snapshot, '', []);
    const fmt = String(format);
    if (fmt === 'json') {
      return { filename: 'retrosave-audit.json', mime: 'application/json', text: JSON.stringify(stamped, null, 2) + '\n' };
    }
    if (fmt === 'csv') {
      const lines = ['field,value', 'audit.sha256,' + csvCell(stamped.digest), 'audit.schema,' + csvCell(stamped.schema), 'audit.version,' + csvCell(stamped.version)];
      for (const row of rows) lines.push(csvCell(row[0]) + ',' + csvCell(row[1]));
      return { filename: 'retrosave-audit.csv', mime: 'text/csv', text: lines.join('\r\n') + '\r\n' };
    }
    if (fmt === 'markdown' || fmt === 'md') {
      const lines = ['# RetroSave audit', '', '| Field | Value |', '| --- | --- |',
        '| audit.sha256 | `' + mdCell(stamped.digest) + '` |',
        '| audit.schema | ' + mdCell(stamped.schema) + ' |',
        '| audit.version | ' + mdCell(stamped.version) + ' |'];
      for (const row of rows) lines.push('| ' + mdCell(row[0]) + ' | ' + mdCell(row[1]) + ' |');
      lines.push('', 'SHA-256: ' + stamped.digest, '');
      return { filename: 'retrosave-audit.md', mime: 'text/markdown', text: lines.join('\n') };
    }
    throw new RangeError('format must be json, csv, or markdown');
  }

  /* ------------------------------------------------------------------ */
  /* Strict #rs= URL-hash bookmark codec                                  */
  /* ------------------------------------------------------------------ */

  const B64U = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const B64U_REV = (function () {
    const m = {};
    for (let i = 0; i < B64U.length; i += 1) m[B64U[i]] = i;
    return m;
  }());

  function b64urlEncode(text) {
    const bytes = utf8Bytes(text);
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const c1 = bytes[i];
      const has2 = i + 1 < bytes.length, c2 = has2 ? bytes[i + 1] : 0;
      const has3 = i + 2 < bytes.length, c3 = has3 ? bytes[i + 2] : 0;
      out += B64U[c1 >> 2] + B64U[((c1 & 3) << 4) | (c2 >> 4)];
      if (has2) out += B64U[((c2 & 15) << 2) | (c3 >> 6)];
      if (has3) out += B64U[c3 & 63];
    }
    return out;
  }

  function b64urlDecode(text) {
    if (typeof text !== 'string' || text.length === 0 || text.length % 4 === 1 || !/^[A-Za-z0-9_-]+$/.test(text)) return null;
    const bytes = [];
    for (let i = 0; i < text.length; i += 4) {
      const e1 = B64U_REV[text[i]], e2 = B64U_REV[text[i + 1]];
      const c3 = text[i + 2], c4 = text[i + 3];
      const e3 = c3 === undefined ? 64 : B64U_REV[c3];
      const e4 = c4 === undefined ? 64 : B64U_REV[c4];
      if (e1 === undefined || e2 === undefined || e3 === undefined || e4 === undefined) return null;
      bytes.push((e1 << 2) | (e2 >> 4));
      if (e3 !== 64) {
        bytes.push(((e2 & 15) << 4) | (e3 >> 2));
        if (e4 !== 64) bytes.push(((e3 & 3) << 6) | e4);
      }
    }
    return bytes;
  }

  function utf8Decode(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 1) {
      const b = bytes[i];
      if (b < 128) { out += String.fromCharCode(b); continue; }
      let code, need, minimum;
      if (b < 194) return null;
      if (b < 224) { code = b & 31; need = 1; minimum = 0x80; }
      else if (b < 240) { code = b & 15; need = 2; minimum = 0x800; }
      else if (b < 245) { code = b & 7; need = 3; minimum = 0x10000; }
      else return null;
      if (i + need >= bytes.length) return null;
      for (let k = 0; k < need; k += 1) {
        const cb = bytes[i + 1 + k];
        if ((cb & 0xc0) !== 0x80) return null;
        code = (code << 6) | (cb & 63);
      }
      if (code < minimum || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return null;
      i += need;
      out += String.fromCodePoint(code);
    }
    return out;
  }

  const BOOKMARK_LIMIT = 1200;

  function validSeedText(value) {
    return typeof value === 'string' && !!value.trim() && value.length <= 128 && !/[\x00-\x1f\x7f]/.test(value);
  }

  function normalizeBookmark(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.v !== 1) return null;
    const out = { v: 1, sel: 0, ref: 0, floor: 1, custom: null };
    if (raw.sel !== undefined) {
      if (!Number.isSafeInteger(raw.sel) || raw.sel < 0 || raw.sel > 7) return null;
      out.sel = raw.sel;
    }
    if (raw.ref !== undefined) {
      if (!Number.isSafeInteger(raw.ref) || raw.ref < 0 || raw.ref > 7) return null;
      out.ref = raw.ref;
    }
    if (raw.floor !== undefined) {
      if (!Number.isSafeInteger(raw.floor) || raw.floor < 1 || raw.floor > 12) return null;
      out.floor = raw.floor;
    }
    if (raw.custom !== undefined) {
      if (raw.custom !== null && !validSeedText(raw.custom)) return null;
      out.custom = raw.custom;
    }
    if (out.sel === out.ref) out.ref = (out.sel + 1) % 5;
    return out;
  }

  function encodeBookmark(state) {
    const normalized = normalizeBookmark(state && typeof state === 'object' ? Object.assign({ v: 1 }, state) : null);
    if (!normalized) return null;
    const json = JSON.stringify(normalized);
    return 'rs=' + b64urlEncode(json) + '.' + Core.fnv1a(json).slice(0, 6);
  }

  function decodeBookmark(rawHash) {
    if (typeof rawHash !== 'string') return null;
    let hash = rawHash;
    if (hash.charAt(0) === '#') hash = hash.slice(1);
    if (!hash.startsWith('rs=') || hash.length > BOOKMARK_LIMIT) return null;
    const body = hash.slice(3);
    const dot = body.lastIndexOf('.');
    if (dot === -1) return null;
    const data = body.slice(0, dot), check = body.slice(dot + 1);
    if (!/^[0-9a-f]{6}$/.test(check) || data.length === 0) return null;
    const bytes = b64urlDecode(data);
    if (!bytes) return null;
    const json = utf8Decode(bytes);
    if (json === null || Core.fnv1a(json).slice(0, 6) !== check) return null;
    let parsed;
    try { parsed = JSON.parse(json); } catch (e) { return null; }
    return normalizeBookmark(parsed);
  }

  /* ------------------------------------------------------------------ */
  /* In-page deterministic self-tests                                     */
  /* ------------------------------------------------------------------ */

  const SELF_TESTS = [
    {
      id: 'sha256-empty',
      name: 'SHA-256 empty-message vector',
      run: function () {
        const expect = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
        return { pass: sha256Hex('') === expect, detail: sha256Hex('').slice(0, 16) };
      }
    },
    {
      id: 'sha256-abc',
      name: 'SHA-256 abc vector',
      run: function () {
        const expect = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
        return { pass: sha256Hex('abc') === expect, detail: sha256Hex('abc').slice(0, 16) };
      }
    },
    {
      id: 'sha256-56byte',
      name: 'SHA-256 two-block vector',
      run: function () {
        const msg = 'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq';
        const expect = '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1';
        return { pass: sha256Hex(msg) === expect, detail: sha256Hex(msg).slice(0, 16) };
      }
    },
    {
      id: 'sha256-million-a',
      name: 'SHA-256 million-a vector',
      run: function () {
        const bytes = new Uint8Array(1000000).fill(97);
        const expect = 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0';
        const got = sha256BytesHex(bytes);
        return { pass: got === expect, detail: got.slice(0, 16) };
      }
    },
    {
      id: 'canonical-stability',
      name: 'Canonical JSON key order and proto safety',
      run: function () {
        const a = canonicalJson({ b: 1, a: { d: 4, c: [3, 2] } });
        const b = canonicalJson({ a: { c: [3, 2], d: 4 }, b: 1 });
        const hostile = canonicalJson(JSON.parse('{"__proto__":{"x":1},"z":2}'));
        return { pass: a === b && hostile === '{"__proto__":{"x":1},"z":2}', detail: a };
      }
    },
    {
      id: 'cross-seed-determinism',
      name: 'Comparator is deterministic per seed',
      run: function () {
        const a = analyzeSeed('RETROSAVE-1986'), b = analyzeSeed('RETROSAVE-1986'), c = analyzeSeed('SPEEDRUN-ZERO');
        const same = canonicalJson(a) === canonicalJson(b);
        const diff = canonicalJson(a.floors[5]) !== canonicalJson(c.floors[5]);
        return { pass: same && diff, detail: 'sum path ' + a.totals.path };
      }
    },
    {
      id: 'bfs-admissible',
      name: 'BFS exit path is admissible on all 12 floors',
      run: function () {
        const report = analyzeSeed('RETROSAVE-1986');
        for (const f of report.floors) {
          const level = Core.generateLevel(report.seed, f.index);
          const path = Core.findPath(level);
          const manhattan = Math.abs(level.exit.x - level.spawn.x) + Math.abs(level.exit.y - level.spawn.y);
          if (!path || path.length - 1 !== f.path || f.path < manhattan) return { pass: false, detail: 'floor ' + f.floor };
          for (let i = 1; i < path.length; i += 1) {
            const step = Math.abs(path[i].x - path[i - 1].x) + Math.abs(path[i].y - path[i - 1].y);
            if (step !== 1) return { pass: false, detail: 'floor ' + f.floor + ' step ' + i };
          }
        }
        return { pass: true, detail: '12 floors admissible' };
      }
    },
    {
      id: 'bot-determinism',
      name: 'Bot probe produces identical replays',
      run: function () {
        const a = botProbe('RETROSAVE-1986', { maxFrames: 1200 });
        const b = botProbe('RETROSAVE-1986', { maxFrames: 1200 });
        return { pass: a.token === b.token && a.status === b.status, detail: a.status + ' ' + a.frames.length + 'f' };
      }
    },
    {
      id: 'replay-verify',
      name: 'Bot replay verifies against saved digest',
      run: function () {
        const probe = botProbe('RETROSAVE-1986', { maxFrames: 1200 });
        const verdict = Core.verifyReplay(probe.token);
        return { pass: verdict.valid === true && verdict.engineCompatible === true && verdict.stateMatches === true, detail: 'digest ' + verdict.final.stateDigest };
      }
    },
    {
      id: 'tamper-failclosed',
      name: 'All five tamper probes fail closed',
      run: function () {
        const probe = botProbe('RETROSAVE-1986', { maxFrames: 900 });
        const report = tamperProbes(probe.token);
        return { pass: report.ok && report.passCount === 5, detail: report.passCount + '/5 rejected as expected' };
      }
    },
    {
      id: 'frame-diff',
      name: 'Frame diff pinpoints first divergence',
      run: function () {
        const probe = botProbe('RETROSAVE-1986', { maxFrames: 400 });
        const mutated = mutateReplayFrames(probe.token, 120, Core.INPUT.RIGHT);
        const diff = diffReplays(probe.token, mutated);
        const selfDiff = diffReplays(probe.token, probe.token);
        const found = diff.ok && diff.identical === false && diff.firstDivergence !== null && diff.firstDivergence <= 120 && diff.deltas.length > 0;
        return { pass: found && selfDiff.ok && selfDiff.identical === true, detail: 'diverges at ' + diff.firstDivergence };
      }
    },
    {
      id: 'csv-formula-safe',
      name: 'CSV cells escape formula injection',
      run: function () {
        const bad = csvCell('=SUM(A1)');
        const quoted = csvCell('a,"b"');
        return { pass: bad === "'=SUM(A1)" && quoted === '"a,""b"""', detail: bad };
      }
    },
    {
      id: 'bookmark-roundtrip',
      name: 'Bookmark codec round-trips and rejects junk',
      run: function () {
        const state = { v: 1, sel: 2, ref: 0, floor: 7, custom: 'MiXeD café' };
        const encoded = encodeBookmark(state);
        const decoded = decodeBookmark('#' + encoded);
        const junk = ['rs=', 'rs=%%%.000000', 'rs=AAAA.ffffff', 'garbage', 'rs=' + 'A'.repeat(2000) + '.abcdef', null, 42];
        const rejected = junk.every(function (j) { return decodeBookmark(j) === null; });
        const pass = encoded !== null && decoded !== null && decoded.sel === 2 && decoded.floor === 7 && decoded.custom === 'MiXeD café' && rejected;
        return { pass: pass, detail: encoded ? encoded.slice(0, 24) : 'encode failed' };
      }
    },
    {
      id: 'digest-parity',
      name: 'One stamped digest across JSON, CSV, Markdown',
      run: function () {
        const stamped = stampAudit({ kind: 'self-check', seeds: ['A', 'B'], n: 3 });
        const json = exportAudit(stamped, 'json').text;
        const csv = exportAudit(stamped, 'csv').text;
        const md = exportAudit(stamped, 'markdown').text;
        const parity = json.indexOf(stamped.digest) !== -1 && csv.indexOf('audit.sha256,' + stamped.digest) !== -1 && md.indexOf('SHA-256: ' + stamped.digest) !== -1;
        return { pass: parity && verifyAudit(stamped) && stampAudit({ kind: 'self-check', seeds: ['A', 'B'], n: 3 }) === stamped, detail: stamped.digest.slice(0, 16) };
      }
    }
  ];

  function runSelfTests() {
    return SELF_TESTS.map(function (entry) {
      let result;
      try { result = entry.run(); } catch (e) { result = { pass: false, detail: 'threw ' + e.message }; }
      return { id: entry.id, name: entry.name, pass: result.pass === true, detail: String(result.detail === undefined ? '' : result.detail) };
    });
  }

  /* ------------------------------------------------------------------ */
  /* Module surface                                                       */
  /* ------------------------------------------------------------------ */

  const Lab = {
    ENGINE_VERSION: Core.ENGINE_VERSION,
    utf8Bytes: utf8Bytes,
    sha256Bytes: sha256Bytes,
    sha256BytesHex: sha256BytesHex,
    sha256Hex: sha256Hex,
    canonicalJson: canonicalJson,
    csvCell: csvCell,
    mdCell: mdCell,
    flattenInto: flattenInto,
    escapeHtml: escapeHtml,
    floorMetrics: floorMetrics,
    analyzeSeed: analyzeSeed,
    compareSeeds: compareSeeds,
    dailySeed: dailySeed,
    defaultSeeds: defaultSeeds,
    clearLine: clearLine,
    fightAnchor: fightAnchor,
    botMask: botMask,
    botProbe: botProbe,
    decodeReplayPayload: decodeReplayPayload,
    encodeReplayPayload: encodeReplayPayload,
    mutateReplayFrames: mutateReplayFrames,
    frameSnapshot: frameSnapshot,
    diffReplays: diffReplays,
    tamperProbes: tamperProbes,
    stampAudit: stampAudit,
    verifyAudit: verifyAudit,
    exportAudit: exportAudit,
    b64urlEncode: b64urlEncode,
    b64urlDecode: b64urlDecode,
    normalizeBookmark: normalizeBookmark,
    encodeBookmark: encodeBookmark,
    decodeBookmark: decodeBookmark,
    runSelfTests: runSelfTests,
    SELF_TESTS: SELF_TESTS
  };

  global.RetroSaveLab = Lab;
  if (typeof module !== 'undefined' && module.exports) module.exports = Lab;
  if (typeof document === 'undefined') return;

  /* ------------------------------------------------------------------ */
  /* Browser wiring (only runs when a document exists)                    */
  /* ------------------------------------------------------------------ */

  const $ = function (id) { return document.getElementById(id); };

  const els = {
    tab: document.querySelector('[data-act="lab"]'),
    panel: $('panelLab'),
    seedBody: $('labSeedBody'),
    customSeed: $('labCustomSeed'),
    analyze: $('labAnalyze'),
    chart: $('labChart'),
    floorDetail: $('labFloorDetail'),
    forensics: $('labForensicsReport'),
    digest: $('labDigest'),
    exportOut: $('labExportReport'),
    selfList: $('labSelfTestList'),
    selfBadge: $('labSelfBadge'),
    replayInput: $('replayInput'),
    judgeBtn: $('judgeDemoBtn'),
    judgeProof: $('judgeProof'),
    judgeBadge: $('judgeBadge'),
    judgeStatus: $('judgeStatus'),
    judgeFrames: $('judgeFrames'),
    judgeFloor: $('judgeFloor'),
    judgeScore: $('judgeScore'),
    judgeHp: $('judgeHp'),
    judgeChanges: $('judgeChanges'),
    judgeReference: $('judgeReference'),
    judgeVerdict: $('judgeVerdict'),
    status: $('workbenchStatus')
  };

  const state = {
    seeds: defaultSeeds(),
    sel: 0,
    ref: 0,
    floor: 1,
    analysis: null,
    probes: Object.create(null),
    selfResults: null,
    forensicsText: ''
  };

  function note(text) {
    if (els.status) els.status.textContent = text;
  }

  function gameSeed() {
    try {
      if (global.RetroSave && global.RetroSave.Game && global.RetroSave.Game.seed) return global.RetroSave.Game.seed;
    } catch (e) { /* keep default */ }
    return 'RETROSAVE-1986';
  }

  function currentSnapshot() {
    const snap = {
      kind: 'retrosave.seed-audit',
      engine: Core.ENGINE_VERSION,
      seeds: state.seeds.slice(),
      selected: { index: state.sel, seed: state.seeds[state.sel] },
      reference: { index: state.ref, seed: state.seeds[state.ref] },
      floor: state.floor,
      analysis: null,
      probes: null,
      selfTests: state.selfResults ? { passed: state.selfResults.filter(function (r) { return r.pass; }).length, total: state.selfResults.length } : null
    };
    if (state.analysis) {
      snap.analysis = state.analysis.map(function (row) {
        return row.error ? { seed: row.seed, error: 'invalid seed' } : { seed: row.seed, seedHash: row.seedHash, totals: row.totals };
      });
      snap.probes = state.seeds.map(function (seed) {
        const p = state.probes[seed];
        if (!p) return { seed: seed, ran: false };
        return { seed: seed, ran: true, status: p.status, floorsCleared: p.floorsCleared, frames: p.frames.length, score: p.score, lives: p.lives, replaySha256: Lab.sha256Hex(p.token), stateDigest: p.stateDigest };
      });
    }
    return snap;
  }

  function currentStamped() { return stampAudit(currentSnapshot()); }

  function updateDigest() {
    const stamped = currentStamped();
    if (els.digest) els.digest.textContent = 'sha256 ' + stamped.digest;
    return stamped;
  }

  function updateBookmark() {
    const encoded = encodeBookmark({ v: 1, sel: state.sel, ref: state.ref, floor: state.floor, custom: state.seeds[4] });
    if (!encoded) return;
    try {
      if (typeof history !== 'undefined' && history.replaceState) history.replaceState(null, '', '#' + encoded);
      else if (typeof location !== 'undefined') location.hash = '#' + encoded;
    } catch (e) { /* hash writing is best effort */ }
  }

  function restoreBookmark() {
    let hash = '';
    try { hash = typeof location !== 'undefined' && location.hash ? location.hash : ''; } catch (e) { hash = ''; }
    const decoded = decodeBookmark(hash);
    if (!decoded) return false;
    state.sel = decoded.sel;
    state.ref = decoded.ref;
    state.floor = decoded.floor;
    if (decoded.custom !== null) {
      state.seeds[4] = decoded.custom;
      if (els.customSeed) els.customSeed.value = decoded.custom;
    }
    return true;
  }

  function seedLabel(seed) {
    return seed.length > 22 ? seed.slice(0, 21) + '...' : seed;
  }

  function renderTable() {
    if (!els.seedBody) return;
    let html = '';
    for (let i = 0; i < state.seeds.length; i += 1) {
      const seed = state.seeds[i];
      const row = state.analysis ? state.analysis[i] : null;
      const selected = i === state.sel ? ' class="lab-row lab-sel"' : ' class="lab-row"';
      const refMark = i === state.ref ? ' <span class="lab-ref" title="Chart reference">ref</span>' : '';
      html += '<tr' + selected + ' data-lab-row="' + i + '" tabindex="0">';
      html += '<td class="lab-seed" title="' + escapeHtml(seed) + '">' + escapeHtml(seedLabel(seed)) + refMark + '</td>';
      if (row && row.error) {
        html += '<td colspan="6" class="lab-bad">invalid seed</td>';
      } else if (row) {
        const probe = state.probes[seed];
        const bot = probe ? probe.status + ' f' + probe.floorsCleared + '/12 ' + probe.frames.length + 'fr' : 'pending';
        html += '<td>' + row.totals.path + '</td><td>' + (row.totals.minRatio * 100).toFixed(1) + '%</td>' +
          '<td>' + row.totals.enemies + '</td><td>' + row.totals.bossHp + '</td><td>' + row.totals.pickups + '</td>' +
          '<td class="lab-bot">' + bot + '</td>';
      } else {
        html += '<td colspan="6" class="lab-dim">not analyzed</td>';
      }
      html += '<td class="lab-actions">' +
        '<button class="ds-btn ds-btn-inline" type="button" data-lab-load="' + i + '">Load</button>' +
        '<button class="ds-btn ds-btn-inline" type="button" data-lab-replay="' + i + '">Replay</button>' +
        '</td></tr>';
    }
    els.seedBody.innerHTML = html;
  }

  function chartSvg() {
    if (!state.analysis) return '<p class="hint">Run Analyze to draw the profile.</p>';
    const sel = state.analysis[state.sel], ref = state.analysis[state.ref];
    if (!sel || sel.error || !ref || ref.error) return '<p class="hint">Selection has no metrics.</p>';
    const W = 720, H = 240, L = 36, R = 12, T = 16, B = 26;
    let maxPath = 1;
    for (const row of [sel, ref]) for (const f of row.floors) if (f.path !== null && f.path > maxPath) maxPath = f.path;
    const px = function (i) { return L + (i / 11) * (W - L - R); };
    const py = function (v) { return T + (1 - v / maxPath) * (H - T - B); };
    let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="Path length per floor for selected seed and reference seed">';
    for (let i = 0; i < 12; i += 1) {
      const x = px(i).toFixed(1);
      s += '<line class="lab-grid" x1="' + x + '" y1="' + T + '" x2="' + x + '" y2="' + (H - B) + '"/>';
      s += '<text class="lab-axis" x="' + x + '" y="' + (H - 8) + '" text-anchor="middle">' + (i + 1) + '</text>';
    }
    s += '<text class="lab-axis" x="4" y="' + (T + 8) + '">' + maxPath + '</text>';
    s += '<line class="lab-grid" x1="' + L + '" y1="' + T + '" x2="' + L + '" y2="' + (H - B) + '"/>';
    s += '<line class="lab-grid" x1="' + L + '" y1="' + (H - B) + '" x2="' + (W - R) + '" y2="' + (H - B) + '"/>';
    for (const spec of [[ref, 'lab-line-ref', 'lab-pt-ref'], [sel, 'lab-line-sel', 'lab-pt-sel']]) {
      const row = spec[0];
      let pts = '';
      for (let i = 0; i < 12; i += 1) {
        const v = row.floors[i].path;
        if (v !== null) pts += px(i).toFixed(1) + ',' + py(v).toFixed(1) + ' ';
      }
      s += '<polyline class="' + spec[1] + '" points="' + pts.trim() + '"/>';
      for (let i = 0; i < 12; i += 1) {
        const v = row.floors[i].path;
        if (v === null) continue;
        const label = 'Floor ' + (i + 1) + ' ' + (row === sel ? 'selected' : 'reference') + ' path ' + v;
        s += '<circle class="' + spec[2] + '" cx="' + px(i).toFixed(1) + '" cy="' + py(v).toFixed(1) + '" r="5" tabindex="0" focusable="true" role="button" data-lab-floor="' + (i + 1) + '" aria-label="' + label + '"><title>' + label + '</title></circle>';
      }
    }
    s += '</svg>';
    return s;
  }

  function renderChart() {
    if (els.chart) els.chart.innerHTML = chartSvg();
  }

  function floorDetail() {
    if (!state.analysis) { if (els.floorDetail) els.floorDetail.textContent = ''; return; }
    const lines = [];
    for (const spec of [[state.sel, 'sel'], [state.ref, 'ref']]) {
      const row = state.analysis[spec[0]];
      if (!row || row.error) continue;
      const f = row.floors[state.floor - 1];
      lines.push((spec[1] === 'sel' ? 'Selected' : 'Reference') + ' ' + row.seed +
        ' | floor ' + state.floor + ' | path ' + (f.path === null ? 'none' : f.path) +
        ' | enemies ' + f.enemies + ' (' + f.enemyHp + ' hp)' +
        ' | boss ' + (f.boss ? f.boss + ' ' + f.bossHp + ' hp' : 'none') +
        ' | pickups ' + f.pickups.total + ' | reachable ' + (f.reachRatio * 100).toFixed(1) + '%');
    }
    if (els.floorDetail) els.floorDetail.textContent = lines.join('\n');
  }

  function selectFloor(n) {
    if (!Number.isSafeInteger(n) || n < 1 || n > 12) return;
    state.floor = n;
    floorDetail();
    updateDigest();
    updateBookmark();
  }

  function selectRow(i, asRef) {
    if (!Number.isSafeInteger(i) || i < 0 || i >= state.seeds.length) return;
    if (asRef) { if (i !== state.sel) state.ref = i; }
    else {
      state.sel = i;
      if (state.ref === i) state.ref = (i + 1) % state.seeds.length;
    }
    renderTable(); renderChart(); floorDetail(); updateDigest(); updateBookmark();
  }

  function runAnalysis() {
    state.analysis = state.seeds.map(function (seed) {
      try { return analyzeSeed(seed); } catch (e) { return { seed: seed, error: e.message }; }
    });
    for (const seed of state.seeds) {
      if (!state.probes[seed]) {
        try { state.probes[seed] = botProbe(seed); } catch (e) { state.probes[seed] = null; }
      }
    }
    renderTable(); renderChart(); floorDetail(); updateDigest();
    note('Lab analysis complete for ' + state.seeds.length + ' seeds');
  }

  function forensicsLine(text) {
    state.forensicsText += (state.forensicsText ? '\n' : '') + text;
    if (els.forensics) els.forensics.textContent = state.forensicsText;
  }

  function probeToken(index) {
    const seed = state.seeds[index === undefined ? state.sel : index];
    if (!state.probes[seed]) {
      try { state.probes[seed] = botProbe(seed); } catch (e) { state.probes[seed] = null; }
    }
    return state.probes[seed];
  }

  function runProbe(id) {
    const probe = probeToken();
    if (!probe) { forensicsLine('No bot replay for selected seed. Run Analyze first.'); return; }
    const report = tamperProbes(probe.token);
    const item = report.probes.find(function (p) { return p.id === id; });
    if (!item) return;
    const verdict = item.verdict;
    const detail = !item.parsed ? 'parse rejected (fail closed)'
      : verdict.engineCompatible === false ? 'engine incompatible'
      : verdict.stateMatches === false ? 'state digest mismatch'
      : 'accepted';
    forensicsLine(item.label + ' -> ' + detail + ' [' + (item.pass ? 'PASS' : 'FAIL') + ']');
  }

  function runAllProbes() {
    const probe = probeToken();
    if (!probe) { forensicsLine('No bot replay for selected seed. Run Analyze first.'); return; }
    const report = tamperProbes(probe.token);
    if (!report.ok) { forensicsLine('Tamper probes need a valid base replay.'); return; }
    for (const item of report.probes) {
      const verdict = item.verdict;
      const detail = !item.parsed ? 'parse rejected'
        : verdict.engineCompatible === false ? 'engine incompatible'
        : verdict.stateMatches === false ? 'state mismatch'
        : 'accepted';
      forensicsLine(item.id.padEnd(16) + ' ' + detail + ' [' + (item.pass ? 'PASS' : 'FAIL') + ']');
    }
    forensicsLine('Tamper probes ' + report.passCount + '/5 held as expected');
  }

  function runDiffDemo() {
    const probe = probeToken();
    if (!probe) { forensicsLine('No bot replay for selected seed. Run Analyze first.'); return; }
    const frame = Math.min(120, Math.max(0, probe.frames.length - 1));
    const mutated = mutateReplayFrames(probe.token, frame, Core.INPUT.RIGHT | Core.INPUT.DASH);
    const diff = diffReplays(probe.token, mutated);
    if (!diff.ok) { forensicsLine('Diff error: ' + diff.error); return; }
    if (diff.identical) { forensicsLine('Diff: replays identical over ' + diff.compared + ' frames'); return; }
    const deltaText = diff.deltas.map(function (d) {
      const a = typeof d.a === 'number' ? +d.a.toFixed(3) : d.a;
      const b = typeof d.b === 'number' ? +d.b.toFixed(3) : d.b;
      return d.field + ' ' + a + ' -> ' + b;
    }).join(', ');
    forensicsLine('Diff: first divergence at frame ' + diff.firstDivergence + ' (' + deltaText + ')');
  }

  function loadSeedIntoGame(i) {
    const seed = state.seeds[i];
    if (typeof seed !== 'string') return;
    if (global.RetroSave && global.RetroSave.start) {
      const ok = global.RetroSave.start(seed);
      note(ok ? 'Lab seed loaded into game: ' + seed : 'Seed rejected by game: ' + seed);
    }
  }

  function inspectBotReplay(i) {
    const probe = probeToken(i);
    if (!probe) { forensicsLine('No bot replay for ' + state.seeds[i] + '. Run Analyze first.'); return; }
    if (els.replayInput) els.replayInput.value = probe.token;
    const verdict = Core.verifyReplay(probe.token);
    forensicsLine('Bot replay ' + probe.seed + ' | valid ' + verdict.valid +
      ' | frames ' + probe.frames.length + ' | status ' + probe.status +
      ' | floor ' + probe.floor + ' | score ' + probe.score +
      ' | digest ' + probe.stateDigest +
      ' | state match ' + (verdict.stateMatches === null ? 'n/a' : verdict.stateMatches));
  }

  /* ------------------------------------------------------------------ */
  /* Judge demo: bot inputs from the real engine, played live, verified  */
  /* ------------------------------------------------------------------ */

  const DEMO_FRAMES = 30 * 60;
  const judge = { active: false, token: null, total: 0, played: 0, paintedAt: -1 };

  function judgeField(id, text) {
    if (els[id]) els[id].textContent = text;
  }

  function judgePhase(text, badge, tone) {
    judgeField('judgeStatus', text);
    judgeField('judgeBadge', badge);
    if (els.judgeProof) {
      els.judgeProof.classList.toggle('is-pass', tone === 'pass');
      els.judgeProof.classList.toggle('is-fail', tone === 'fail');
    }
    if (els.judgeBadge) els.judgeBadge.classList.toggle('judge-bad', tone === 'fail');
  }

  function botStatusText(probe) {
    return probe.status + ' on floor ' + probe.floor + ', score ' + probe.score;
  }

  function paintJudgeProgress() {
    const game = global.RetroSave.Game;
    const sim = game.sim;
    if (!sim) return;
    judgeField('judgeFrames', sim.frame + ' / ' + judge.total + ' (' + Core.formatTime(sim.frame) + ')');
    judgeField('judgeFloor', (sim.levelIndex + 1) + ' / 12, ' + sim.clearedFloors + ' cleared');
    judgeField('judgeScore', String(sim.score));
    judgeField('judgeHp', sim.player.hp + ' HP / ' + sim.lives + ' lives');
    judgeField('judgeChanges', game.deltaCount + ' in ' + game.frames.length + ' frames');
  }

  /* Changing one recorded input must move the simulated state. The bot
     never dashes, so adding the dash bit at a chosen frame is a real
     single-input edit whose first divergence the diff engine reports. */
  function judgeTamperCheck(token, frames) {
    if (!frames.length) return { text: 'Tamper check skipped: the bot recorded no frames', diverged: false };
    try {
      const at = Math.floor(frames.length / 2);
      const mutated = mutateReplayFrames(token, at, frames[at] | Core.INPUT.DASH);
      const diff = mutated ? diffReplays(token, mutated) : null;
      if (!diff || !diff.ok) return { text: 'Tamper check failed: ' + (diff ? diff.error : 'mutation rejected'), diverged: false };
      if (diff.identical) {
        return { text: 'Tamper check: one input changed at frame ' + at + ' left all ' + diff.compared + ' compared frames identical', diverged: false };
      }
      return {
        text: 'Tamper check: one input changed at frame ' + at + ', states first diverge at frame ' + diff.firstDivergence,
        diverged: true
      };
    } catch (e) {
      return { text: 'Tamper check error: ' + e.message, diverged: false };
    }
  }

  function finishJudgeDemo() {
    const game = global.RetroSave.Game;
    const token = judge.token;
    judge.active = false;
    judge.token = null;
    if (els.judgeBtn) els.judgeBtn.disabled = false;
    if (!token) return;
    let report;
    try { report = Core.verifyReplay(token); }
    catch (e) { judgePhase('Verification error: ' + e.message, 'Failed', 'fail'); return; }
    if (!report.valid || report.engineCompatible === false) {
      judgePhase('Verification failed: ' + report.error, 'Failed', 'fail');
      return;
    }
    const parsed = Core.parseReplay(token);
    const tamper = judgeTamperCheck(token, parsed.frames);
    const verified = report.stateMatches === true;
    const yesNo = function (value) { return value === null ? 'no reference' : (value ? 'yes' : 'no'); };
    judgeField('judgeVerdict', [
      'Seed: ' + report.seed,
      'Bot inputs: ' + report.frames + ' frames (' + report.durationSeconds.toFixed(2) + ' s), ' + report.changes + ' input changes',
      'Played on screen: ' + judge.played + ' frames',
      'Resimulated by the verifier: ' + report.executedFrames + ' frames' +
        (report.trailingFrames ? ' (' + report.trailingFrames + ' trailing frames after the run ended)' : ''),
      'Final state: ' + report.final.status + ', floor ' + report.final.level + ' of 12, ' +
        report.final.clearedFloors + ' cleared, score ' + report.final.score,
      'Reference state digest: ' + parsed.meta.stateDigest,
      'Resimulated state digest: ' + report.final.stateDigest,
      'State matches reference: ' + yesNo(report.stateMatches),
      'Score matches reference: ' + yesNo(report.scoreMatches),
      tamper.text,
      'Verdict: ' + (verified ? 'VERIFIED, the replay reproduces the recorded state' : 'MISMATCH, the replay does not reproduce the recorded state')
    ].join('\n'));
    const summary = report.executedFrames + ' bot frames resimulated; state digest match: ' + yesNo(report.stateMatches) +
      '; score match: ' + yesNo(report.scoreMatches) + '.';
    if (verified) {
      judgePhase('Verified: ' + summary + (tamper.diverged ? ' Changing one input makes the states diverge.' : ''), 'Verified', 'pass');
    } else {
      judgePhase('Mismatch: ' + summary + ' The replay did not reproduce the recorded state.', 'Mismatch', 'fail');
    }
  }

  function judgeTick(now) {
    if (!judge.active) return;
    const game = global.RetroSave.Game;
    if (game.isReplay) judge.played = game.frames.length;
    if (game.replayFrames === null) { finishJudgeDemo(); return; }
    if (now - judge.paintedAt >= 200) {
      judge.paintedAt = now;
      paintJudgeProgress();
    }
    scheduleJudgeTick();
  }

  function scheduleJudgeTick() {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(judgeTick);
    else setTimeout(function () { judgeTick(Date.now()); }, 100);
  }

  function startJudgeDemo() {
    if (judge.active) return;
    const api = global.RetroSave;
    if (!api || !api.Game || typeof api.start !== 'function') {
      judgePhase('The game engine is not available, so the demo cannot run.', 'Unavailable', 'fail');
      return;
    }
    let probe;
    try { probe = botProbe(gameSeed(), { maxFrames: DEMO_FRAMES }); }
    catch (e) { judgePhase('Demo could not start: ' + e.message, 'Failed', 'fail'); return; }
    const parsed = Core.parseReplay(probe.token);
    if (!parsed || !parsed.frames.length) {
      judgePhase('Demo could not start: the bot produced no replay frames.', 'Failed', 'fail');
      return;
    }
    if (!api.start(parsed.seed, parsed.frames)) {
      judgePhase('Demo could not start: the game rejected the bot replay.', 'Failed', 'fail');
      return;
    }
    api.Game.replayMeta = parsed.meta;
    if (els.replayInput) els.replayInput.value = probe.token;
    judge.active = true;
    judge.token = probe.token;
    judge.total = parsed.frames.length;
    judge.played = 0;
    judge.paintedAt = -1;
    if (els.judgeBtn) els.judgeBtn.disabled = true;
    judgeField('judgeVerdict', '');
    judgeField('judgeReference', botStatusText(probe));
    judgePhase('The bot computed ' + parsed.frames.length + ' inputs on seed ' + parsed.seed +
      ' using the real engine. They are now playing live at 60 Hz while the proof card counts real frames.', 'Playing', '');
    scheduleJudgeTick();
  }

  function download(exported) {
    const blob = new Blob([exported.text], { type: exported.mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = exported.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function exportFormat(fmt) {
    const stamped = currentStamped();
    const exported = exportAudit(stamped, fmt);
    download(exported);
    if (els.exportOut) els.exportOut.textContent = 'Exported ' + exported.filename + ' sha256 ' + stamped.digest;
  }

  function copyBookmarkLink() {
    const encoded = encodeBookmark({ v: 1, sel: state.sel, ref: state.ref, floor: state.floor, custom: state.seeds[4] });
    if (!encoded) { if (els.exportOut) els.exportOut.textContent = 'Bookmark state is invalid.'; return; }
    let base = '';
    try { base = typeof location !== 'undefined' && location.href ? location.href.split('#')[0] : 'index.html'; } catch (e) { base = 'index.html'; }
    const link = base + '#' + encoded;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(function () {
        if (els.exportOut) els.exportOut.textContent = 'Copied bookmark link (' + encoded.length + ' chars).';
      }, function () {
        if (els.exportOut) els.exportOut.textContent = link;
      });
    } else if (els.exportOut) {
      els.exportOut.textContent = link;
    }
  }

  function runVerifyDemo() {
    const stamped = currentStamped();
    const verified = verifyAudit(stamped);
    const tampered = { schema: 'retrosave/audit', version: 1, digest: stamped.digest, snapshot: { kind: 'forged', floor: 99 } };
    const tamperedOk = verifyAudit(tampered);
    if (els.exportOut) {
      els.exportOut.textContent = 'verify stamped snapshot: ' + verified + ' | verify tampered snapshot: ' + tamperedOk + ' | sha256 ' + stamped.digest;
    }
  }

  function runSelfTestPanel() {
    const results = runSelfTests();
    state.selfResults = results;
    const passed = results.filter(function (r) { return r.pass; }).length;
    if (els.selfBadge) {
      els.selfBadge.textContent = passed + '/' + results.length + ' passing';
      els.selfBadge.classList.toggle('lab-bad', passed !== results.length);
    }
    if (els.selfList) {
      let html = '';
      for (const r of results) {
        html += '<div class="lab-self-row ' + (r.pass ? 'ok' : 'bad') + '"><span>' + (r.pass ? 'PASS' : 'FAIL') + '</span><span>' + escapeHtml(r.name) + '</span><span>' + escapeHtml(r.detail) + '</span></div>';
      }
      els.selfList.innerHTML = html;
    }
    updateDigest();
  }

  function labClick(e) {
    if (!e.target || !e.target.closest) return;
    const floorPt = e.target.closest('[data-lab-floor]');
    if (floorPt) { selectFloor(+floorPt.getAttribute('data-lab-floor')); return; }
    const loadBtn = e.target.closest('[data-lab-load]');
    if (loadBtn) { loadSeedIntoGame(+loadBtn.getAttribute('data-lab-load')); return; }
    const replayBtn = e.target.closest('[data-lab-replay]');
    if (replayBtn) { inspectBotReplay(+replayBtn.getAttribute('data-lab-replay')); return; }
    const row = e.target.closest('[data-lab-row]');
    if (row) { selectRow(+row.getAttribute('data-lab-row'), e.shiftKey === true); return; }
    const act = e.target.closest('[data-lab-act]');
    if (!act) return;
    const name = act.getAttribute('data-lab-act');
    if (name === 'analyze') runAnalysis();
    else if (name === 'probes') runAllProbes();
    else if (name === 'diff') runDiffDemo();
    else if (name.indexOf('probe-') === 0) runProbe(name.slice(6));
    else if (name === 'export-json') exportFormat('json');
    else if (name === 'export-csv') exportFormat('csv');
    else if (name === 'export-md') exportFormat('markdown');
    else if (name === 'copy-link') copyBookmarkLink();
    else if (name === 'verify') runVerifyDemo();
    else if (name === 'selftest') runSelfTestPanel();
  }

  function labKey(e) {
    const floorPt = e.target && e.target.closest ? e.target.closest('[data-lab-floor]') : null;
    if (floorPt && (e.code === 'Enter' || e.code === 'Space')) {
      e.preventDefault();
      selectFloor(+floorPt.getAttribute('data-lab-floor'));
      return;
    }
    const row = e.target && e.target.closest ? e.target.closest('[data-lab-row]') : null;
    if (row && e.code === 'Enter') { selectRow(+row.getAttribute('data-lab-row')); }
  }

  Lab.uiState = function () {
    return { seeds: state.seeds.slice(), sel: state.sel, ref: state.ref, floor: state.floor, analyzed: state.analysis !== null };
  };

  function boot() {
    if (!els.panel) return;
    if (els.tab) els.tab.removeAttribute('hidden');
    if (els.customSeed) {
      els.customSeed.value = state.seeds[4];
      els.customSeed.addEventListener('change', function () {
        const value = els.customSeed.value;
        if (!validSeedText(value)) { note('Custom seed rejected: 1 to 128 characters without control characters'); return; }
        state.seeds[4] = value;
        state.analysis = null;
        renderTable(); updateDigest(); updateBookmark();
      });
    }
    restoreBookmark();
    if (els.judgeBtn) els.judgeBtn.addEventListener('click', startJudgeDemo);
    renderTable(); renderChart(); floorDetail(); updateDigest();
    els.panel.addEventListener('click', labClick);
    els.panel.addEventListener('keydown', labKey);
    if (typeof window !== 'undefined') {
      window.addEventListener('hashchange', function () {
        if (restoreBookmark()) { renderTable(); renderChart(); floorDetail(); updateDigest(); }
      });
    }
  }

  boot();
}(typeof window !== 'undefined' ? window : globalThis));
