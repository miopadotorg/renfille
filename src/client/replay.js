// Killcam: keeps a few seconds of soldier state and plays it back through the
// eyes of whoever made the kill.
import { lerp, wrapAngle } from '../core/math.js';

const KEEP = 60 * 8;

function snapshot(s) {
  return {
    x: s.pos.x, y: s.pos.y, z: s.pos.z, vx: s.vel.x, vz: s.vel.z, yaw: s.yaw, pitch: s.pitch,
    height: s.height, crouching: s.crouching, sprinting: s.sprinting, sliding: s.sliding, onGround: s.onGround,
    alive: s.alive, adsT: s.adsT, reloading: s.reloading, meleeT: s.meleeT, swapping: s.swapping,
    throwing: s.throwing, cooldown: s.cooldown, punchPitch: s.punchPitch, punchYaw: s.punchYaw,
    armor: s.armor, hp: s.hp, def: s.weapon?.def, mag: s.weapon?.mag,
    air: s.air ? { out: s.air.out, chute: s.air.chute } : null,
  };
}

export class Recorder {
  constructor() {
    this.frames = [];
    this.held = [];
    this.skip = false;
  }

  clear() {
    this.frames.length = 0;
    this.held = [];
    this.skip = false;
  }

  push(match, events) {
    let shots = events.filter((e) => e.type === 'shot');
    // A crowd is remembered every other step, to spare the memory.
    const thin = match.teamSize > 25;
    this.skip = thin && !this.skip;
    if (this.skip) {
      this.held = shots;
      return;
    }
    if (this.held?.length) shots = this.held.concat(shots);
    this.held = [];
    this.frames.push({ t: match.time, s: match.soldiers.map(snapshot), shots });
    if (this.frames.length > (thin ? KEEP / 2 : KEEP)) this.frames.shift();
  }

  range(from, to) {
    return this.frames.filter((f) => f.t >= from && f.t <= to);
  }
}

export class Replay {
  constructor(frames, { soldiers, killer, speed = 1, title = 'Killcam' }) {
    this.frames = frames;
    this.killer = killer;
    this.speed = speed;
    this.title = title;
    this.time = frames[0].t;
    this.index = 0;
    this.ghosts = soldiers.map((s) => ({
      id: s.id, team: s.team, name: s.name, perk: s.perk,
      pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, weapon: { def: null, mag: 0 },
    }));
    this.sample(0, 0);
  }

  get done() {
    return this.index >= this.frames.length - 1;
  }

  // Moves playback on and returns the shots that were passed.
  update(dt) {
    this.time += dt * this.speed;
    const shots = [];
    while (this.index < this.frames.length - 1 && this.frames[this.index + 1].t <= this.time) {
      this.index++;
      shots.push(...this.frames[this.index].shots);
    }
    const a = this.frames[this.index];
    const b = this.frames[this.index + 1];
    this.sample(this.index, b ? Math.min(1, Math.max(0, (this.time - a.t) / (b.t - a.t))) : 0);
    return shots;
  }

  sample(i, k) {
    const a = this.frames[i];
    const b = this.frames[i + 1] || a;
    this.ghosts.forEach((g, n) => {
      const p = a.s[n];
      const q = b.s[n];
      // Do not slide a body across the map when it respawns.
      const t = p.alive && q.alive ? k : 0;
      g.pos.x = lerp(p.x, q.x, t);
      g.pos.y = lerp(p.y, q.y, t);
      g.pos.z = lerp(p.z, q.z, t);
      g.vel.x = p.vx;
      g.vel.z = p.vz;
      g.yaw = p.yaw + wrapAngle(q.yaw - p.yaw) * t;
      g.pitch = lerp(p.pitch, q.pitch, t);
      for (const key of ['height', 'adsT', 'punchPitch', 'punchYaw']) g[key] = lerp(p[key], q[key], t);
      for (const key of ['crouching', 'sprinting', 'sliding', 'onGround', 'alive', 'reloading', 'meleeT', 'swapping', 'throwing', 'cooldown', 'armor', 'hp', 'air']) g[key] = p[key];
      g.weapon.def = p.def;
      g.weapon.mag = p.mag;
    });
  }
}
