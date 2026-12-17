'use strict';
// Authoritative match logic. No network code in here: server.js injects an emit function.
const S = require('./shared.js');
const TYPES = ['boots', 'gloves', 'mask', 'shield', 'medkit', 'springs'];
const FXDUR = { boots: 10e3, gloves: 20e3, mask: 25e3, shield: 20e3, springs: 20e3 };
const DUR = { fire: 15e3, gas: 18e3, elec: 12e3, flood: 18e3, lock: 12e3, power: 12e3, lowg: 15e3, wet: 15e3 };
const CD = 25e3, MAXP = 12, SDLEN = 80e3;
const COL = ['#ff5a36', '#35b6ff', '#ffd23f', '#52d681', '#c77dff', '#ff8fab', '#00d1b2', '#f4a261', '#9ad0ff', '#e5e5e5', '#b5e48c', '#ff6b6b'];
const rooms = new Map(), tokens = new Map(); let emit = () => {};
const pickA = a => a[Math.random() * a.length | 0], rid = () => Math.random().toString(36).slice(2, 10);
const newCode = () => { let c; do c = Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.random() * 24 | 0]).join(''); while (rooms.has(c)); return c; };
const num = (v, a, b) => typeof v === 'number' && isFinite(v) ? Math.max(a, Math.min(b, v)) : 0;

class Room {
  constructor() { this.code = newCode(); this.players = new Map(); this.host = null; this.min = 6; this.phase = 'lobby'; this.endInfo = null; this.n = 0; this.reset(); rooms.set(this.code, this); }
  reset() {
    this.zn = Array.from({ length: 6 }, () => ({ fire: 0, gas: 0, elec: 0, flood: 0, lock: 0, wet: 0 }));
    this.g = { power: 0, lowg: 0 }; this.bcd = S.BT.map(() => 0); this.sd = 0;
    this.items = S.ITEMP.map(() => ({ type: pickA(TYPES), at: 0 }));
  }
  list() { return [...this.players.values()]; }
  live() { return this.list().filter(p => p.state === 0); }
  all(ev, d) { for (const p of this.list()) if (p.connected) emit(p.sid, ev, d); }
  toast(msg, cat, p) { const d = { msg, cat: cat || 'info' }; p ? emit(p.sid, 'toast', d) : this.all('toast', d); }
  lobby() { return { code: this.code, host: this.host, phase: this.phase, min: this.min, players: this.list().map(p => ({ id: p.id, name: p.name, color: p.color, on: p.connected })) }; }
  push() { this.all('lobby', this.lobby()); }
  fresh(p) { Object.assign(p, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, kx: 0, kz: 0, og: true, yaw: 0, pitch: 0, hp: 100, lives: 3, state: 0, respawnAt: 0, inv: 0, fx: {}, place: 0, mods: null }); }
  add(name, sid) {
    const used = new Set(this.list().map(p => p.color));
    const p = { id: rid(), token: rid() + rid(), name: String(name || '').trim().slice(0, 14) || 'Player', color: COL.find(c => !used.has(c)) || COL[0], sid, connected: true, dcAt: 0, in: { f: 0, r: 0, yaw: 0, pitch: 0, j: 0, s: 0 } };
    this.fresh(p); this.players.set(p.id, p); tokens.set(p.token, { room: this.code, id: p.id }); if (!this.host) this.host = p.id; return p;
  }
  remove(p) {
    if (this.phase === 'playing' && p.state !== 2) { p.lives = 1; this.die(p); }
    this.players.delete(p.id); tokens.delete(p.token);
    if (this.host === p.id) { const n = this.list().find(q => q.connected); this.host = n ? n.id : null; }
    if (!this.players.size) rooms.delete(this.code); else this.push();
  }
  setIn(p, d) { if (!d) return; const i = p.in; i.f = num(d.f, -1, 1); i.r = num(d.r, -1, 1); i.yaw = num(d.yaw, -1e4, 1e4); i.pitch = num(d.pitch, -1.6, 1.6); i.j = d.j ? 1 : 0; i.s = d.s ? 1 : 0; }
  start() {
    if (this.phase !== 'lobby') return 'Match already running';
    if (this.list().filter(p => p.connected).length < 2) return 'Need at least 2 connected players';
    this.reset(); this.phase = 'countdown'; this.startAt = Date.now() + 5000;
    const sp = [...S.SP].sort(() => Math.random() - .5);
    this.list().forEach((p, i) => { this.fresh(p); p.x = sp[i % sp.length][0]; p.z = sp[i % sp.length][1]; p.inv = this.startAt + 3000; });
    this.all('phase', { ph: 'countdown' }); this.push(); return null;
  }
  toLobby() {
    this.phase = 'lobby'; this.endInfo = null; this.reset();
    for (const p of this.list()) { if (!p.connected) { this.players.delete(p.id); tokens.delete(p.token); } else this.fresh(p); }
    if (!this.players.has(this.host)) this.host = (this.list()[0] || {}).id || null;
    if (!this.players.size) { rooms.delete(this.code); return; }
    this.all('phase', { ph: 'lobby' }); this.push();
  }
  kick(id) { const p = this.players.get(id); if (!p) return; if (p.connected) emit(p.sid, 'kicked'); this.remove(p); }
  ring(now) { return Math.max(1.5, 9.5 - (now - this.sd) / SDLEN * 8); }
  hurt(p, a, now) { now = now || Date.now(); if (p.state !== 0 || now < p.inv) return; p.hp -= a; if (p.hp <= 0) this.die(p); }
  die(p) {
    const now = Date.now(); p.hp = 0; p.lives--;
    if (p.lives > 0) { p.state = 1; p.respawnAt = now + 3000; this.toast(p.name + ' lost a life (' + p.lives + ' left)', 'kill'); }
    else { p.lives = 0; p.state = 2; p.place = this.list().filter(q => q.state !== 2).length + 1; this.toast(p.name + ' is eliminated!', 'kill'); this.checkWin(); }
  }
  checkWin() { const a = this.list().filter(p => p.state !== 2); if (this.phase === 'playing' && a.length <= 1) this.end(a[0] || null); }
  end(w) {
    this.phase = 'ended'; this.endedAt = Date.now(); if (w) w.place = 1;
    const st = this.list().sort((a, b) => (a.place || 99) - (b.place || 99)).map(p => ({ name: p.name, color: p.color, place: p.place || 99, lives: p.lives }));
    this.endInfo = { ph: 'ended', winner: w ? { id: w.id, name: w.name, color: w.color } : null, standings: st }; this.all('phase', this.endInfo);
  }
  endByScore() { const s = this.list().filter(p => p.state !== 2).sort((a, b) => b.lives - a.lives || b.hp - a.hp); s.forEach((p, i) => { p.place = i + 1; }); this.end(s[0] || null); }
  startShowdown(now) {
    this.sd = now; this.zn.forEach(z => Object.assign(z, { fire: 0, gas: 0, elec: 0, flood: 0, lock: 0, wet: 0 })); this.g.power = this.g.lowg = 0;
    const a = this.list().filter(p => p.state !== 2);
    a.forEach((p, i) => { const t = i / a.length * 6.283; Object.assign(p, { x: 50 + Math.cos(t) * 6, z: 30 + Math.sin(t) * 6, y: 0, vx: 0, vy: 0, vz: 0, kx: 0, kz: 0, state: 0, hp: 100, inv: now + 3000 }); });
    this.toast('SHOWDOWN: hold the centre of the Pit. The ring is closing.', 'sd'); this.all('fx', { k: 'sd' });
  }
  respawn(p, now) {
    let s;
    if (this.sd) { const t = Math.random() * 6.283; s = [50 + Math.cos(t) * 6, 30 + Math.sin(t) * 6]; }
    else { const safe = S.SP.filter(q => { const Z = this.zn[S.zoneOf(q[0], q[1])]; return !(Z.fire > now || Z.gas > now || Z.elec > now); }); s = pickA(safe.length ? safe : S.SP); }
    Object.assign(p, { x: s[0], z: s[1], y: 0, vx: 0, vy: 0, vz: 0, kx: 0, kz: 0, hp: 100, state: 0, inv: now + 3000, fx: {} });
  }
  boom(t, now, p) {
    const Z = this.zn[t]; Z.gas = 0; Z.fire = 0;
    for (const q of this.live()) if (S.zoneOf(q.x, q.z) === t) this.hurt(q, 70, now);
    this.all('fx', { k: 'boom', z: t }); this.toast(p.name + ' detonated the ' + S.ZN[t] + '!', 'HAZARD');
  }
  use(p) {
    const now = Date.now(); if (this.phase !== 'playing' || p.state !== 0) return;
    if (this.sd) return this.toast('Buttons are offline during the showdown', 'warn', p);
    let best = null, bd = 2.8; for (const b of S.BT) { const d = Math.hypot(b.x - p.x, b.z - p.z); if (d < bd) { bd = d; best = b; } }
    if (!best) return;
    const rem = this.bcd[best.k] - now; if (rem > 0) return this.toast('Recharging: ' + Math.ceil(rem / 1000) + 's', 'warn', p);
    this.bcd[best.k] = now + CD; this.apply(p, best, now);
  }
  apply(p, b, now) {
    const t = b.tz, Z = this.zn[t] || {}, nm = S.ZN[t]; let m = '';
    switch (b.ev) {
      case 'fire': if (Z.gas > now) return this.boom(t, now, p); if (Z.flood > now) m = 'The fire fizzles out in the flooded ' + nm; else { Z.fire = now + DUR.fire; m = 'Fire spreads through ' + nm; } break;
      case 'gas': Z.gas = now + DUR.gas; if (Z.fire > now) return this.boom(t, now, p); m = 'Gas floods ' + nm; break;
      case 'elec': Z.elec = now + DUR.elec; m = this.g.power > now ? 'Electrify queued but the power is cut' : 'The floor of ' + nm + ' is live'; break;
      case 'flood': Z.flood = now + DUR.flood; Z.fire = 0; m = nm + ' is flooding'; break;
      case 'sprinkler': Z.fire = 0; Z.wet = now + DUR.wet; m = 'Sprinklers soak ' + nm; break;
      case 'vent': Z.gas = 0; m = 'Vent fans clear the gas in ' + nm; break;
      case 'heal': for (const q of this.live()) if (S.zoneOf(q.x, q.z) === t) q.hp = Math.min(100, q.hp + 50); m = 'Heal pulse in ' + nm; break;
      case 'lockdown': Z.lock = now + DUR.lock; m = 'Blast doors seal ' + nm; break;
      case 'powercut': this.g.power = now + DUR.power; m = 'POWER CUT: lights out, electrics offline'; break;
      case 'lowgrav': this.g.lowg = now + DUR.lowg; m = 'Gravity drops'; break;
      case 'shock':
        for (const q of this.live()) { if (q === p) continue; const dx = q.x - b.x, dz = q.z - b.z, d = Math.hypot(dx, dz); if (d < 14) { q.kx += dx / (d || 1) * 16; q.kz += dz / (d || 1) * 16; q.vy = 6; q.og = false; this.hurt(q, 8, now); } }
        this.all('fx', { k: 'shock', x: b.x, z: b.z }); m = 'Shockwave!'; break;
      case 'trapdoor': {
        let n = 0; for (const q of this.live()) if (S.zoneOf(q.x, q.z) === 4 && Math.abs(q.x - 30) < 6 && Math.abs(q.z - 30) < 6) { const s = S.SP[10 + (n++ % 2)]; q.x = s[0]; q.z = s[1]; q.y = 0; q.vy = 0; this.hurt(q, 30, now); }
        this.all('fx', { k: 'trap' }); m = 'The Control room floor drops away'; break;
      }
    }
    this.toast(p.name + ': ' + m, b.cat);
  }
  move(p, now, dt, solids) {
    const Z = this.zn[S.zoneOf(p.x, p.z)], h = k => p.fx[k] > now, lg = this.g.lowg > now;
    const m = { spd: h('boots') ? 1.35 : 1, jump: (h('springs') ? 1.45 : 1) * (lg ? 1.3 : 1), grav: lg ? .4 : 1, slow: Z.flood > now ? .6 : 1 }; p.mods = m;
    const inp = p.connected ? p.in : { f: 0, r: 0, yaw: p.in.yaw, j: 0, s: 0 };
    S.step(p, inp, dt, solids, m); p.yaw = inp.yaw; p.pitch = p.in.pitch;
    let d = 0;
    if (Z.fire > now && !h('shield')) d += 10;
    if (Z.gas > now && !h('mask')) d += 7;
    if (Z.elec > now && this.g.power <= now && !h('gloves')) d += (Z.flood > now || Z.wet > now) ? 40 : 12;
    if (this.sd && Math.hypot(p.x - 50, p.z - 30) > this.ring(now)) d += 22;
    if (d) this.hurt(p, d * dt, now);
  }
  pickups(now) {
    this.items.forEach((it, i) => {
      if (it.at > now) return; const [x, z] = S.ITEMP[i];
      for (const p of this.live()) if (Math.hypot(p.x - x, p.z - z) < 1.3 && p.y < 1.5) {
        if (it.type === 'medkit') p.hp = Math.min(100, p.hp + 60); else p.fx[it.type] = now + FXDUR[it.type];
        this.toast('Picked up ' + it.type, 'item', p); it.at = now + 25e3; it.type = pickA(TYPES); break;
      }
    });
  }
  tick(now, dt, sendSnap) {
    for (const p of this.list()) if (!p.connected && (this.phase === 'lobby' || this.phase === 'ended') && now - p.dcAt > 15e3) this.remove(p);
    if (!this.players.size) { rooms.delete(this.code); return; }
    const h = this.players.get(this.host);
    if (!h || !h.connected) { const n = this.list().find(q => q.connected); if (n && n.id !== this.host) { this.host = n.id; this.push(); } }
    if (this.phase === 'countdown' && now >= this.startAt) { this.phase = 'playing'; this.endAt = now + this.min * 60e3; this.all('phase', { ph: 'playing' }); }
    if (this.phase === 'ended' && now > this.endedAt + 45e3) this.toLobby();
    if (this.phase === 'playing') {
      const alive = this.list().filter(p => p.state !== 2);
      if (!this.sd && (now > this.endAt - SDLEN || (alive.length <= 3 && this.players.size > 3))) this.startShowdown(now);
      if (this.sd && now > this.sd + SDLEN) this.endByScore();
    }
    if (this.phase === 'playing') {
      const solids = S.solidsFor(this.zn.map((z, i) => z.lock > now ? i : -1).filter(i => i >= 0));
      for (const p of this.list()) {
        if (p.state === 2) continue;
        if (!p.connected && now - p.dcAt > 60e3) { p.lives = 1; this.die(p); continue; }
        if (p.state === 1) { if (now >= p.respawnAt) this.respawn(p, now); continue; }
        this.move(p, now, dt, solids);
      }
      if (this.phase === 'playing') this.pickups(now);
    }
    if (sendSnap && this.phase !== 'lobby') this.sendSnaps(now);
  }
  sendSnaps(now) {
    const z = this.zn.map(q => (q.fire > now ? 1 : 0) | (q.gas > now ? 2 : 0) | (q.elec > now ? 4 : 0) | (q.flood > now ? 8 : 0) | (q.lock > now ? 16 : 0) | (q.wet > now ? 32 : 0));
    const tl = this.phase === 'countdown' ? this.startAt - now : this.sd ? this.sd + SDLEN - now : Math.max(0, this.endAt - SDLEN - now);
    const s = { ph: this.phase, tl, sd: this.sd ? +this.ring(now).toFixed(2) : 0, pw: this.g.power > now ? 1 : 0, lg: this.g.lowg > now ? 1 : 0, z, b: this.bcd.map(t => Math.max(0, Math.ceil((t - now) / 1000))),
      it: this.items.map(i => i.at <= now ? TYPES.indexOf(i.type) : -1), al: this.list().filter(p => p.state !== 2).length,
      p: this.list().map(p => [p.id, +p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2), +p.yaw.toFixed(2), +p.pitch.toFixed(2), Math.round(p.hp), p.lives, p.state]) };
    for (const p of this.list()) {
      if (!p.connected) continue; const fx = {}; for (const k in p.fx) if (p.fx[k] > now) fx[k] = Math.ceil((p.fx[k] - now) / 1000);
      emit(p.sid, 'snap', Object.assign({ me: { fx, mods: p.mods || { spd: 1, jump: 1, grav: 1, slow: 1 }, inv: p.inv > now ? 1 : 0 } }, s));
    }
  }
}
module.exports = {
  rooms, TYPES, init(fn) { emit = fn; },
  create(name, sid) { const room = new Room(); return { room, p: room.add(name, sid) }; },
  join(code, name, sid) {
    const room = rooms.get(String(code || '').toUpperCase().trim());
    if (!room) return { err: 'No room with that code' };
    if (room.phase !== 'lobby') return { err: 'That match has already started' };
    if (room.players.size >= MAXP) return { err: 'Room is full (12 players)' };
    return { room, p: room.add(name, sid) };
  },
  rejoin(token, sid) {
    const t = tokens.get(token), room = t && rooms.get(t.room), p = room && room.players.get(t.id);
    if (!p) return null; p.sid = sid; p.connected = true; p.dcAt = 0; return { room, p };
  },
  tick(now, dt, snap) { for (const r of rooms.values()) r.tick(now, dt, snap); }
};
