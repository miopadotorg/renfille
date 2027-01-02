// A combatant: movement physics and weapon handling. Humans and bots drive it
// with the same command object.
import { clamp, dirFromAngles, damp } from '../core/math.js';
import { GRENADE, TACTICALS, MELEE, fitWeapon } from './weapons.js';

export const RADIUS = 0.35;
export const STAND_H = 1.8;
export const CROUCH_H = 1.25;
const STEP = 0.46;
const GRAVITY = 15;
const JUMP_V = 5.3;
export const SPEED = { walk: 4.5, sprint: 6.7, crouch: 2.4, ads: 2.7, slide: 9.2 };

export function emptyCmd() {
  return {
    mx: 0, mz: 0, yaw: 0, pitch: 0,
    jump: false, crouch: false, sprint: false, ads: false, use: false,
    fire: false, reload: false, melee: false,
    grenade: false, tactical: false, slot: -1,
  };
}

export class Soldier {
  constructor({ id, team, name, isBot }) {
    this.id = id;
    this.team = team;
    this.name = name;
    this.isBot = isBot;
    this.pos = { x: 0, y: 0, z: 0 };
    this.vel = { x: 0, y: 0, z: 0 };
    this.yaw = 0;
    this.pitch = 0;
    this.kills = 0;
    this.deaths = 0;
    this.assists = 0;
    this.score = 0;
    this.alive = false;
    this.loadout = { primary: 'harrier', tactical: 'flash' };
    this.prev = emptyCmd();
    this.reset();
  }

  reset() {
    this.hp = 100;
    this.armor = 0;
    this.height = STAND_H;
    this.onGround = true;
    this.crouching = false;
    this.sprinting = false;
    this.sliding = 0;
    this.slideCd = 0;
    this.adsT = 0;
    this.punchPitch = 0;
    this.punchYaw = 0;
    this.bloom = 0;
    this.cooldown = 0;
    this.reloading = 0;
    this.swapping = 0;
    this.throwing = 0;
    this.meleeT = 0;
    this.meleeHit = false;
    this.lastHurt = -10;
    this.lastShot = -10;
    this.streak = 0;
    this.blind = 0;
    this.protect = 0;
    // Set while dropping in (see drop.js), and the spot asked for next.
    this.air = null;
    this.pick = null;
    this.stepDist = 0;
    this.mantle = null;
    this.damagers = new Map();
  }

  spawn(point, time) {
    this.reset();
    this.pos = { x: point.x, y: point.y, z: point.z };
    this.vel = { x: 0, y: 0, z: 0 };
    this.yaw = point.yaw;
    this.pitch = 0;
    this.alive = true;
    this.spawnedAt = time;
    this.protect = 1.8;
    this.perk = this.loadout.perk || null;
    const make = (id, attach) => {
      const def = fitWeapon(id, attach, this.perk);
      return { def, mag: def.mag, reserve: def.reserve };
    };
    this.weapons = [make(this.loadout.primary, this.loadout.attach), make('pike')];
    this.current = 0;
    this.grenades = GRENADE.count;
    this.tacticals = TACTICALS[this.loadout.tactical].count;
    this.swapping = 0.3;
  }

  get weapon() {
    return this.weapons[this.current];
  }

  eye() {
    return { x: this.pos.x, y: this.pos.y + this.height - 0.18, z: this.pos.z };
  }

  chest() {
    return { x: this.pos.x, y: this.pos.y + this.height * 0.68, z: this.pos.z };
  }

  aimDir() {
    return dirFromAngles(this.yaw + this.punchYaw, clamp(this.pitch + this.punchPitch, -1.55, 1.55));
  }

  // Current cone half-angle of the held weapon.
  spread() {
    const d = this.weapon.def;
    const base = d.hip + (d.ads - d.hip) * this.adsT;
    const speed = Math.hypot(this.vel.x, this.vel.z);
    let s = base + this.bloom * (1 - this.adsT * 0.5);
    s += (speed / 7) * 0.03 * (1 - this.adsT * 0.75);
    if (!this.onGround) s += 0.06;
    if (this.crouching) s *= 0.75;
    return s;
  }

  blocked(world, x, y, z, h) {
    return world.overlaps(x - RADIUS, y, z - RADIUS, x + RADIUS, y + h, z + RADIUS);
  }

  moveAxis(world, axis, delta) {
    if (!delta) return;
    const p = this.pos;
    const next = { x: p.x, y: p.y, z: p.z };
    next[axis] += delta;
    // Rising ground carries the feet up with it.
    const feet = Math.max(p.y, world.groundAt(next.x, next.z) + 0.001);
    const hits = [];
    world.forOverlaps(
      next.x - RADIUS, feet + 0.001, next.z - RADIUS,
      next.x + RADIUS, feet + this.height, next.z + RADIUS,
      (b) => {
        hits.push(b);
        return false;
      },
    );
    if (!hits.length) {
      p[axis] = next[axis];
      if (world.terrain) p.y = feet;
      return;
    }
    let top = -Infinity;
    for (const b of hits) top = Math.max(top, b.y1);
    // Step up onto low ledges.
    if ((this.onGround || this.vel.y <= 0) && top - feet <= STEP && !this.blocked(world, next.x, top + 0.001, next.z, this.height)) {
      p[axis] = next[axis];
      p.y = top + 0.001;
      return;
    }
    const lo = axis === 'x' ? 'x0' : 'z0';
    const hi = axis === 'x' ? 'x1' : 'z1';
    for (const b of hits) {
      if (delta > 0) next[axis] = Math.min(next[axis], b[lo] - RADIUS - 0.001);
      else next[axis] = Math.max(next[axis], b[hi] + RADIUS + 0.001);
    }
    if ((delta > 0 && next[axis] > p[axis]) || (delta < 0 && next[axis] < p[axis])) p[axis] = next[axis];
    this.vel[axis] = 0;
    this.bumped = top;
  }

  tryMantle(world, fx, fz) {
    const p = this.pos;
    const ax = p.x + fx * 0.75;
    const az = p.z + fz * 0.75;
    let top = -1;
    world.forOverlaps(ax - 0.2, p.y + STEP, az - 0.2, ax + 0.2, p.y + 1.75, az + 0.2, (b) => {
      if (!b.noStand) top = Math.max(top, b.y1);
      else top = Math.max(top, 99);
      return false;
    });
    const rise = top - p.y;
    if (rise < 0.6 || rise > 1.65) return false;
    if (this.blocked(world, ax, top + 0.02, az, CROUCH_H)) return false;
    this.mantle = { t: 0, dur: 0.32, from: { ...p }, to: { x: ax, y: top + 0.02, z: az } };
    return true;
  }

  move(world, cmd, dt, events, time) {
    this.yaw = cmd.yaw;
    this.pitch = clamp(cmd.pitch, -1.5, 1.5);

    if (this.mantle) {
      const m = this.mantle;
      m.t += dt;
      const k = Math.min(1, m.t / m.dur);
      const up = Math.min(1, k * 1.5);
      this.pos.x = m.from.x + (m.to.x - m.from.x) * Math.max(0, k * 1.5 - 0.5);
      this.pos.z = m.from.z + (m.to.z - m.from.z) * Math.max(0, k * 1.5 - 0.5);
      this.pos.y = m.from.y + (m.to.y - m.from.y) * up;
      this.vel.x = this.vel.y = this.vel.z = 0;
      if (k >= 1) {
        this.mantle = null;
        this.onGround = true;
      }
      return;
    }

    let mx = cmd.mx;
    let mz = cmd.mz;
    const len = Math.hypot(mx, mz);
    if (len > 1) {
      mx /= len;
      mz /= len;
    }
    const speedNow = Math.hypot(this.vel.x, this.vel.z);

    // Slide: press crouch while sprinting.
    this.slideCd -= dt;
    if (cmd.crouch && !this.prev.crouch && this.sprinting && this.onGround && speedNow > 5.5 && this.slideCd <= 0) {
      this.sliding = 0.65;
      this.slideCd = 1.2;
      const k = SPEED.slide / speedNow;
      this.vel.x *= k;
      this.vel.z *= k;
      events.push({ type: 'slide', soldier: this });
    }
    if (this.sliding > 0) this.sliding -= dt;

    // Duck whenever there is no room to stand, or a low ceiling pins you.
    const cramped = this.blocked(world, this.pos.x, this.pos.y + 0.001, this.pos.z, STAND_H);
    this.crouching = cmd.crouch || this.sliding > 0 || cramped;
    this.height = this.crouching ? CROUCH_H : STAND_H;

    this.sprinting =
      cmd.sprint && mz > 0.5 && !this.crouching && !cmd.ads && !cmd.fire && this.reloading <= 0 && this.throwing <= 0;

    let speed = this.crouching ? SPEED.crouch : this.sprinting ? SPEED.sprint : SPEED.walk;
    if (this.sprinting && this.perk === 'lightfoot') speed *= 1.07;
    if (this.adsT > 0.3) speed = Math.min(speed, SPEED.ads);
    speed *= this.weapon.def.move;
    if (mz < 0) speed *= 0.85;

    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const wx = (-sin * mz + cos * mx) * speed;
    const wz = (-cos * mz - sin * mx) * speed;

    if (this.sliding > 0 && this.onGround) {
      this.vel.x = damp(this.vel.x, wx, 1.6, dt);
      this.vel.z = damp(this.vel.z, wz, 1.6, dt);
    } else if (this.onGround) {
      this.vel.x = damp(this.vel.x, wx, 14, dt);
      this.vel.z = damp(this.vel.z, wz, 14, dt);
    } else if (len > 0.1) {
      this.vel.x = damp(this.vel.x, wx, 2.5, dt);
      this.vel.z = damp(this.vel.z, wz, 2.5, dt);
    }

    if (cmd.jump && !this.prev.jump) {
      if (mz > 0.1 && this.tryMantle(world, -sin, -cos)) {
        events.push({ type: 'mantle', soldier: this });
        return;
      }
      if (this.onGround && (!this.crouching || this.sliding > 0)) {
        this.vel.y = JUMP_V;
        this.onGround = false;
        this.sliding = 0;
        events.push({ type: 'jump', soldier: this });
      }
    }

    const wasGround = this.onGround;
    this.vel.y -= GRAVITY * dt;
    this.bumped = null;
    this.moveAxis(world, 'x', this.vel.x * dt);
    this.moveAxis(world, 'z', this.vel.z * dt);

    // Vertical.
    let ny = this.pos.y + this.vel.y * dt;
    let grounded = false;
    const { x, z } = this.pos;
    if (this.vel.y <= 0) {
      let floor = world.groundAt(x, z);
      world.forOverlaps(x - RADIUS, Math.min(ny, this.pos.y) - 0.002, z - RADIUS, x + RADIUS, this.pos.y + 0.05, z + RADIUS, (b) => {
        if (b.y1 <= this.pos.y + 0.05) floor = Math.max(floor, b.y1);
        return false;
      });
      if (ny <= floor + 0.001) {
        ny = floor + 0.001;
        grounded = true;
      } else if (wasGround && this.vel.y > -1) {
        // Snap down steps instead of floating off them.
        let below = world.groundAt(x, z);
        world.forOverlaps(x - RADIUS, this.pos.y - STEP, z - RADIUS, x + RADIUS, this.pos.y, z + RADIUS, (b) => {
          if (b.y1 <= this.pos.y) below = Math.max(below, b.y1);
          return false;
        });
        if (this.pos.y - below <= STEP) {
          ny = below + 0.001;
          grounded = true;
        }
      }
    } else if (this.blocked(world, x, ny, z, this.height)) {
      ny = this.pos.y;
      this.vel.y = 0;
    }
    if (grounded) {
      if (!wasGround && this.vel.y < -5) events.push({ type: 'land', soldier: this, speed: -this.vel.y });
      this.vel.y = 0;
    }
    this.onGround = grounded;
    this.pos.y = ny;

    // Footsteps.
    if (grounded && this.sliding <= 0) {
      this.stepDist += Math.hypot(this.vel.x, this.vel.z) * dt;
      if (this.stepDist > (this.sprinting ? 2.3 : 1.9)) {
        this.stepDist = 0;
        if (!this.crouching) events.push({ type: 'footstep', soldier: this, loud: this.sprinting, time });
      }
    }
  }

  startReload() {
    const w = this.weapon;
    if (this.reloading > 0 || this.swapping > 0 || w.mag >= w.def.mag || w.reserve <= 0) return false;
    this.reloading = w.def.reload * (this.armor > 0 ? 0.75 : 1) + (w.def.shellReload ? 0.15 : 0);
    return true;
  }

  switchTo(slot) {
    if (slot === this.current || slot < 0 || slot >= this.weapons.length) return false;
    this.current = slot;
    this.reloading = 0;
    this.bloom = 0;
    this.adsT = 0;
    this.swapping = this.weapon.def.swap;
    return true;
  }

  // Handles aiming, firing, reloading, grenades and melee for one tick.
  act(match, cmd, dt) {
    const events = match.events;
    const w = this.weapon;
    const def = w.def;
    this.cooldown -= dt;
    this.protect -= dt;
    if (this.blind > 0) this.blind -= dt;

    // Recoil recovery and bloom decay.
    const settle = match.time - this.lastShot > 0.1 ? 9 : 2.5;
    this.punchPitch = damp(this.punchPitch, 0, settle, dt);
    this.punchYaw = damp(this.punchYaw, 0, settle, dt);
    this.bloom = Math.max(0, this.bloom - dt * 0.12);

    if (this.mantle) {
      this.adsT = Math.max(0, this.adsT - dt * 6);
      return;
    }

    if (cmd.slot >= 0 && this.switchTo(cmd.slot)) events.push({ type: 'swap', soldier: this });
    if (this.swapping > 0) this.swapping -= dt;

    const busy = this.swapping > 0 || this.throwing > 0 || this.meleeT > 0;
    const canAds = cmd.ads && !busy && this.reloading <= 0 && !this.sprinting;
    const adsStep = dt / def.adsTime;
    this.adsT = clamp(this.adsT + (canAds ? adsStep : -adsStep), 0, 1);

    // Melee.
    if (cmd.melee && !this.prev.melee && this.meleeT <= 0 && this.throwing <= 0) {
      this.meleeT = MELEE.cooldown;
      this.meleeHit = false;
      this.reloading = 0;
      events.push({ type: 'melee', soldier: this });
    }
    if (this.meleeT > 0) {
      this.meleeT -= dt;
      if (!this.meleeHit && this.meleeT <= MELEE.cooldown - MELEE.windup) {
        this.meleeHit = true;
        this.protect = 0;
        match.melee(this);
      }
    }

    // Grenades: wind up, throw on release.
    if (this.throwing > 0) {
      this.throwing += dt;
      const held = this.throwKind === 'frag' ? cmd.grenade : cmd.tactical;
      if (this.throwKind === 'frag') this.cook += dt;
      if ((!held && this.throwing > 0.25) || (this.throwKind === 'frag' && this.cook > GRENADE.fuse - 0.05)) {
        match.throwGrenade(this, this.throwKind, this.throwKind === 'frag' ? this.cook : 0);
        this.throwing = 0;
        this.swapping = 0.3;
      }
    } else if (this.meleeT <= 0) {
      let kind = null;
      if (cmd.grenade && !this.prev.grenade && this.grenades > 0) kind = 'frag';
      else if (cmd.tactical && !this.prev.tactical && this.tacticals > 0) kind = this.loadout.tactical;
      if (kind) {
        if (kind === 'frag') this.grenades--;
        else this.tacticals--;
        this.throwKind = kind;
        this.throwing = 0.001;
        this.cook = 0;
        this.reloading = 0;
        this.protect = 0;
        events.push({ type: 'pin', soldier: this, kind });
      }
    }

    // Reloading.
    if (this.reloading > 0) {
      this.reloading -= dt;
      if (def.shellReload && cmd.fire && w.mag > 0) {
        this.reloading = 0;
      } else if (this.reloading <= 0) {
        const take = Math.min(def.shellReload ? 1 : def.mag - w.mag, w.reserve);
        w.mag += take;
        w.reserve -= take;
        this.reloading = 0;
        if (def.shellReload && w.mag < def.mag && w.reserve > 0) {
          this.reloading = def.reload;
          events.push({ type: 'shell', soldier: this });
        }
      }
    }
    if (cmd.reload && !this.prev.reload && this.startReload()) events.push({ type: 'reload', soldier: this });

    // Firing.
    const pulled = cmd.fire && (def.auto || !this.prev.fire || this.pendingFire);
    if (cmd.fire && !this.prev.fire && this.cooldown > 0 && this.cooldown < 0.12) this.pendingFire = true;
    const ready = this.swapping <= 0 && this.throwing <= 0 && this.meleeT <= 0 && this.reloading <= 0;
    if (pulled && ready && this.cooldown <= 0 && !this.sprinting) {
      if (w.mag > 0) {
        this.pendingFire = false;
        this.fireShot(match);
      } else if (!this.prev.fire) {
        events.push({ type: 'dry', soldier: this });
        if (this.startReload()) events.push({ type: 'reload', soldier: this });
      }
    }
    if (!cmd.fire) this.pendingFire = false;
    if (w.mag === 0 && w.reserve > 0 && this.reloading <= 0 && ready && this.cooldown <= -0.15) {
      if (this.startReload()) events.push({ type: 'reload', soldier: this });
    }
  }

  fireShot(match) {
    const w = this.weapon;
    const def = w.def;
    w.mag--;
    this.cooldown = 60 / def.rpm + Math.max(this.cooldown, -1 / 60);
    this.lastShot = match.time;
    this.protect = 0;
    match.shoot(this);
    const stab = (this.crouching ? 0.75 : 1) * (1 - this.adsT * 0.25);
    this.punchPitch += def.kickUp * stab;
    this.punchYaw += def.kickSide * stab * (match.rng() * 2 - 1 + Math.sin(w.mag * 0.7) * 0.5);
    this.bloom = Math.min(def.bloomMax, this.bloom + def.bloom);
    // Part of the climb stays on the view so the shooter has to pull down.
    this.kickView = (this.kickView || 0) + def.kickUp * stab * 0.35;
  }
}
