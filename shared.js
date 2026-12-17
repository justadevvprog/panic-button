// Map + movement physics shared by server (authoritative) and client (prediction).
(function (root) {
  const W = 20, H = 4, PR = .35, PH = 1.8, T = .5;
  const ZN = ['Reactor', 'Lab', 'Cooling', 'Storage', 'Control', 'Pit'];
  const zoneOf = (x, z) => Math.min(2, Math.max(0, x / W | 0)) + 3 * Math.min(1, Math.max(0, z / W | 0));
  const zc = i => [(i % 3) * W + W / 2, (i / 3 | 0) * W + W / 2];
  const walls = [], doors = [], crates = [], peds = [];
  const wall = (x0, z0, x1, z1) => walls.push([(x0 + x1) / 2, H / 2, (z0 + z1) / 2, Math.max(T, x1 - x0), H, Math.max(T, z1 - z0)]);
  wall(-.25, -.25, 60.25, .25); wall(-.25, 39.75, 60.25, 40.25); wall(-.25, -.25, .25, 40.25); wall(59.75, -.25, 60.25, 40.25);
  for (const x of [20, 40]) for (const r of [0, 1]) {
    const z0 = r * W; wall(x - .25, z0, x + .25, z0 + 8); wall(x - .25, z0 + 12, x + .25, z0 + W);
    doors.push({ box: [x, H / 2, z0 + 10, T, H, 4], z: [zoneOf(x - 1, z0 + 10), zoneOf(x + 1, z0 + 10)] });
  }
  for (let c = 0; c < 3; c++) {
    const x0 = c * W; wall(x0, 19.75, x0 + 8, 20.25); wall(x0 + 12, 19.75, x0 + W, 20.25);
    doors.push({ box: [x0 + 10, H / 2, 20, 4, H, T], z: [zoneOf(x0 + 10, 19), zoneOf(x0 + 10, 21)] });
  }
  const EV = [['fire', 'HAZARD', 3], ['heal', 'SUPPORT', 0], ['gas', 'HAZARD', 3], ['shock', 'CHAOS', -1], ['flood', 'HAZARD', 1], ['sprinkler', 'SUPPORT', 3],
    ['elec', 'HAZARD', 1], ['vent', 'SUPPORT', 3], ['lockdown', 'CHAOS', 3], ['powercut', 'CHAOS', -1], ['lowgrav', 'CHAOS', -1], ['trapdoor', 'CHAOS', 4]];
  const EVD = { fire: 'IGNITE', heal: 'HEAL PULSE', gas: 'GAS LEAK', shock: 'SHOCKWAVE', flood: 'FLOOD', sprinkler: 'SPRINKLERS', elec: 'ELECTRIFY', vent: 'VENT FANS', lockdown: 'LOCKDOWN', powercut: 'POWER CUT', lowgrav: 'LOW GRAVITY', trapdoor: 'TRAPDOOR' };
  const BT = [], SP = [];
  for (let i = 0; i < 6; i++) {
    const [cx, cz] = zc(i);
    if (i < 5) { crates.push([cx - 7, .45, cz + 5, 1.2, .9, 1.2], [cx + 7, .45, cz + 6, 1.2, .9, 1.2], [cx, .45, cz + 7, 1.2, .9, 1.2]); }
    for (let j = 0; j < 2; j++) {
      const k = i * 2 + j, e = EV[k], x = cx + (j ? 4 : -4), z = cz - 8;
      BT.push({ k, x, y: 1, z, zone: i, ev: e[0], cat: e[1], tz: e[2] }); peds.push([x, .5, z, .8, 1, .8]);
    }
    SP.push([cx - 3, cz + 2], [cx + 3, cz + 2]);
  }
  const ITEMP = [[5, 5], [35, 5], [55, 15], [15, 35], [35, 35], [5, 25], [25, 25], [45, 25]];
  const base = walls.concat(crates, peds), cache = {};
  function solidsFor(locked) {
    const key = locked.join(','); if (cache[key]) return cache[key];
    return cache[key] = base.concat(doors.filter(d => locked.includes(d.z[0]) || locked.includes(d.z[1])).map(d => d.box));
  }
  function move(p, ax, d, S) {
    p[ax] += d;
    for (const b of S) {
      const hx = b[3] / 2, hy = b[4] / 2, hz = b[5] / 2;
      const ox = Math.min(p.x + PR, b[0] + hx) - Math.max(p.x - PR, b[0] - hx);
      const oy = Math.min(p.y + PH, b[1] + hy) - Math.max(p.y, b[1] - hy);
      const oz = Math.min(p.z + PR, b[2] + hz) - Math.max(p.z - PR, b[2] - hz);
      if (ox > 0 && oy > 0 && oz > 0) {
        if (ax === 'x') { p.x += p.x < b[0] ? -ox : ox; p.vx = 0; p.kx = 0; }
        else if (ax === 'z') { p.z += p.z < b[2] ? -oz : oz; p.vz = 0; p.kz = 0; }
        else if (p.y + PH / 2 < b[1]) { p.y -= oy; if (p.vy > 0) p.vy = 0; }
        else { p.y += oy; p.vy = 0; p.og = true; }
      }
    }
    if (ax === 'y' && p.y <= 0) { p.y = 0; if (p.vy < 0) p.vy = 0; p.og = true; }
  }
  // p: {x,y,z,vx,vy,vz,kx,kz,og}; i: {f,r,yaw,j,s}; m: {spd,jump,grav,slow}
  function step(p, i, dt, S, m) {
    m = m || { spd: 1, jump: 1, grav: 1, slow: 1 };
    const sp = (i.s ? 6.2 : 4.2) * m.spd * m.slow;
    let f = i.f || 0, r = i.r || 0; const l = Math.hypot(f, r); if (l > 1) { f /= l; r /= l; }
    const sy = Math.sin(i.yaw), cy = Math.cos(i.yaw);
    const a = p.og ? Math.min(1, dt * 14) : Math.min(1, dt * 3);
    p.vx += ((-sy * f + cy * r) * sp - p.vx) * a; p.vz += ((-cy * f - sy * r) * sp - p.vz) * a;
    if (i.j && p.og) { p.vy = 7 * m.jump; p.og = false; }
    p.vy -= 22 * m.grav * dt;
    const k = Math.exp(-3 * dt); p.kx = (p.kx || 0) * k; p.kz = (p.kz || 0) * k;
    move(p, 'x', (p.vx + p.kx) * dt, S); move(p, 'z', (p.vz + p.kz) * dt, S);
    p.og = false; move(p, 'y', p.vy * dt, S);
    p.x = Math.max(.5, Math.min(59.5, p.x)); p.z = Math.max(.5, Math.min(39.5, p.z));
  }
  const api = { W, H, PR, PH, ZN, zoneOf, zc, walls, doors, crates, peds, BT, SP, ITEMP, EVD, solidsFor, step };
  if (typeof module !== 'undefined') module.exports = api; else root.Shared = api;
})(typeof window !== 'undefined' ? window : globalThis);
