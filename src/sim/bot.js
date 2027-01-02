// Bot brain. Bots only know what they have seen, heard, been told by a
// squadmate or learned from a Recon Sweep. They drive their soldier with the
// same command object as the player.
import { clamp, wrapAngle, anglesTo, dist2D, dist3 } from '../core/math.js';
import { emptyCmd } from './soldier.js';
import { GRENADE } from './weapons.js';

const DEG = Math.PI / 180;

export const SKILLS = {
  rookie: {
    label: 'Rookie', reaction: 0.75, err: 0.13, settle: 0.95, jitter: 0.085, turn: 4, fov: 100 * DEG,
    view: 45, head: 0.02, lag: 0.2, grenade: 0.15, cover: 0.25, strafe: 0.35, recoil: 0.2, pause: 1.9, memory: 5,
  },
  regular: {
    label: 'Regular', reaction: 0.48, err: 0.09, settle: 0.65, jitter: 0.05, turn: 6, fov: 112 * DEG,
    view: 55, head: 0.08, lag: 0.13, grenade: 0.45, cover: 0.5, strafe: 0.7, recoil: 0.55, pause: 1.25, memory: 7,
  },
  elite: {
    label: 'Elite', reaction: 0.32, err: 0.06, settle: 0.42, jitter: 0.028, turn: 9, fov: 122 * DEG,
    view: 65, head: 0.18, lag: 0.07, grenade: 0.7, cover: 0.75, strafe: 0.9, recoil: 0.8, pause: 0.85, memory: 9,
  },
  nightmare: {
    label: 'Nightmare', reaction: 0.19, err: 0.035, settle: 0.26, jitter: 0.015, turn: 13, fov: 132 * DEG,
    view: 80, head: 0.35, lag: 0.03, grenade: 0.85, cover: 0.9, strafe: 1, recoil: 0.95, pause: 0.6, memory: 11,
  },
};

export class BotBrain {
  constructor(match, soldier, skill, role) {
    this.match = match;
    this.soldier = soldier;
    this.skill = SKILLS[skill] || SKILLS.regular;
    this.role = role;
    this.reset();
  }

  reset() {
    this.memory = new Map();
    this.target = null;
    this.path = null;
    this.pathGoal = null;
    this.pathIdx = 0;
    this.repathT = 0;
    this.yaw = this.soldier.yaw;
    this.pitch = 0;
    this.perceiveT = this.soldier.id * 0.011;
    this.objectiveT = 0;
    this.seenBy = [];
    this.goal = null;
    this.post = null;
    this.goalZone = null;
    this.patrol = null;
    this.cover = null;
    this.coverT = 0;
    this.strafeT = 0;
    this.strafe = 0;
    this.wander = null;
    this.wanderT = 0;
    this.burstT = 0;
    this.pauseT = 0;
    this.tapT = 0;
    this.throwPlan = null;
    this.grenadeCd = 4 + this.match.rng() * 6;
    this.stuckT = 0;
    this.stuck = 0;
    this.lastPos = { ...this.soldier.pos };
    this.wish = { x: 0, z: 0 };
    this.scanPhase = this.match.rng() * 6;
    this.offset = { x: (this.match.rng() - 0.5) * 2, z: (this.match.rng() - 0.5) * 2 };
  }

  mem(enemy) {
    let m = this.memory.get(enemy.id);
    if (!m) {
      m = { enemy, pos: { ...enemy.pos }, known: -100, seen: -100, aw: 0, visible: false, part: 'chest', since: 0 };
      this.memory.set(enemy.id, m);
    }
    return m;
  }

  // Rough information (sound, damage, radio).
  alert(enemy, pos, noise, awareness = 0.4) {
    if (!enemy || enemy.team === this.soldier.team || !enemy.alive) return;
    const m = this.mem(enemy);
    m.aw = Math.max(m.aw, awareness);
    if (m.visible) return;
    const rng = this.match.rng;
    m.pos = { x: pos.x + (rng() - 0.5) * noise, y: pos.y, z: pos.z + (rng() - 0.5) * noise };
    m.known = this.match.time;
  }

  suppress(shooter) {
    this.alert(shooter, shooter.pos, 2.5, 0.65);
  }

  hurt(attacker, from) {
    if (!attacker || attacker === this.soldier) return;
    this.alert(attacker, from ? { x: from.x, y: attacker.pos.y, z: from.z } : attacker.pos, 1.5, 0.85);
  }

  perceive(dt) {
    const match = this.match;
    const s = this.soldier;
    const skill = this.skill;
    const eye = s.eye();
    // In a crowd only the nearest few in view are looked at closely.
    let near = null;
    if (match.crowded) {
      near = new Set(match.soldiers
        .filter((e) => e.team !== s.team && e.alive)
        .map((e) => [e, dist3(s.pos, e.pos)])
        .filter(([e, d]) => d < skill.view && (d < 2.5 || Math.abs(wrapAngle(Math.atan2(-(e.pos.x - s.pos.x), -(e.pos.z - s.pos.z)) - this.yaw)) < skill.fov * 0.7))
        .sort((a, b) => a[1] - b[1])
        .slice(0, 8)
        .map(([e]) => e));
    }
    for (const e of match.soldiers) {
      if (e.team === s.team) continue;
      if (!e.alive) {
        this.memory.delete(e.id);
        continue;
      }
      const m = this.mem(e);
      const d = dist3(s.pos, e.pos);
      let part = null;
      let off = 0;
      if (d < skill.view && (!near || near.has(e))) {
        off = Math.abs(wrapAngle(Math.atan2(-(e.pos.x - s.pos.x), -(e.pos.z - s.pos.z)) - this.yaw));
        const wide = match.time - m.seen < 1.2 ? 1.35 : 1;
        if (off < (skill.fov / 2) * wide || d < 2.5) {
          if (match.canSee(eye, e.chest())) part = 'chest';
          else if (match.canSee(eye, e.eye())) part = 'head';
        }
      }
      if (part) {
        let rate = 1 / skill.reaction;
        rate *= 1.35 - Math.min(1, d / skill.view) * 0.95;
        rate *= off < 0.3 ? 1.3 : off < 0.75 ? 1 : 0.6;
        rate *= Math.hypot(e.vel.x, e.vel.z) > 1.5 ? 1.2 : 0.8;
        if (e.crouching) rate *= 0.75;
        if (part === 'head') rate *= 0.65;
        if (match.time - e.lastShot < 0.6) rate *= 2;
        m.aw = Math.min(1.3, m.aw + rate * dt);
      } else {
        m.aw = Math.max(0, m.aw - dt * 0.45);
      }
      const visible = !!part && m.aw >= 1;
      if (visible) {
        if (!m.visible) {
          m.since = match.time;
          if (match.time - m.seen > 5) match.events.push({ type: 'contact', soldier: s, enemy: e });
        }
        m.part = part;
        m.pos = { ...e.pos };
        m.seen = m.known = match.time;
        for (const ally of match.bots) {
          if (ally === this || ally.soldier.team !== s.team || !ally.soldier.alive) continue;
          // Across a big map, word only reaches those nearby.
          if (match.map.big && dist2D(ally.soldier.pos, s.pos) > 45) continue;
          const am = ally.mem(e);
          if (!am.visible && match.time - am.known > 0.8) ally.alert(e, e.pos, 2, 0.3);
        }
      }
      m.visible = visible;
    }

    for (const sound of match.sounds) {
      const e = sound.soldier;
      if (e.team === s.team || !e.alive) continue;
      const d = dist3(s.pos, e.pos);
      if (d < sound.range) this.alert(e, e.pos, 1 + d * 0.14, d < 15 ? 0.55 : 0.35);
    }

    if (match.recon[s.team] > 0) {
      for (const e of match.soldiers) {
        if (e.team === s.team || !e.alive || e.perk === 'ghost') continue;
        const m = this.mem(e);
        if (match.time - m.known > 1.5) this.alert(e, e.pos, 0.5, 0.3);
      }
    }
  }

  chooseTarget() {
    let best = null;
    let bestScore = -Infinity;
    const s = this.soldier;
    for (const m of this.memory.values()) {
      if (!m.visible || !m.enemy.alive) continue;
      const e = m.enemy;
      const d = dist3(s.pos, e.pos);
      let score = 40 - d * 0.6;
      const toMe = Math.atan2(-(s.pos.x - e.pos.x), -(s.pos.z - e.pos.z));
      if (Math.abs(wrapAngle(toMe - e.yaw)) < 0.25) score += 8;
      if (e.hp < 50) score += 5;
      if (d < 6) score += 10;
      if (this.target && this.target.enemy === e) score += 7;
      if (score > bestScore) {
        bestScore = score;
        best = m;
      }
    }
    return best;
  }

  // Most recent enemy position worth investigating.
  bestLead(maxAge) {
    let best = null;
    let bestScore = -Infinity;
    for (const m of this.memory.values()) {
      const age = this.match.time - m.known;
      if (!m.enemy.alive || age > maxAge) continue;
      const score = -age * 4 - dist2D(this.soldier.pos, m.pos) * 0.5;
      if (score > bestScore) {
        bestScore = score;
        best = m;
      }
    }
    return best;
  }

  barrageTarget() {
    const lead = this.bestLead(6);
    if (!lead) return null;
    for (const o of this.match.soldiers) {
      if (o.team === this.soldier.team && o.alive && dist2D(o.pos, lead.pos) < 8) return null;
    }
    return { x: lead.pos.x, z: lead.pos.z };
  }

  turnTo(yaw, pitch, dt, rate) {
    const k = Math.min(1, dt * 14);
    this.yaw = wrapAngle(this.yaw + clamp(wrapAngle(yaw - this.yaw) * k, -rate * dt, rate * dt));
    this.pitch += clamp((pitch - this.pitch) * k, -rate * dt, rate * dt);
  }

  // Is it safe to step in this direction (no wall, no long fall)?
  canStep(dx, dz) {
    const s = this.soldier;
    const x = s.pos.x + dx * 0.9;
    const z = s.pos.z + dz * 0.9;
    const ground = this.match.world.supportHeight(x, z, s.pos.y + 0.5);
    if (s.pos.y - ground > 0.7) return false;
    return !s.blocked(this.match.world, x, Math.max(ground, s.pos.y) + 0.5, z, 1);
  }

  // Steer along a nav path towards goal. Returns remaining distance.
  moveTo(goal, dt, cmd) {
    const s = this.soldier;
    const match = this.match;
    this.repathT -= dt;
    const moved = this.pathGoal ? dist2D(goal, this.pathGoal) + Math.abs(goal.y - this.pathGoal.y) : Infinity;
    const big = match.map.big;
    if ((!this.path || this.repathT <= 0 || moved > (big ? 5 : 2)) && (!big || match.pathBudget-- > 0)) {
      // Teammates favour different routes so the squad does not bunch up.
      const lane = (this.role - 1) * 9;
      // A long march is planned a stretch at a time.
      // Each soldier swings a little wide of the straight line, so that fifty
      // of them cross the field as a front instead of a queue.
      let to = goal;
      const far = dist2D(s.pos, goal);
      if (big && far > 24) {
        const step = Math.min(36, far - 10);
        const wide = (((s.id * 7) % 13) - 6) * 2.6 * Math.min(1, (far - 24) / 25);
        const dx = (goal.x - s.pos.x) / far;
        const dz = (goal.z - s.pos.z) / far;
        const edge = match.map.halfW - 4;
        const x = Math.max(-edge, Math.min(edge, s.pos.x + dx * step - dz * wide));
        const z = s.pos.z + dz * step + dx * wide;
        to = { x, y: match.world.groundAt(x, z), z };
      }
      this.path = match.nav.findPath(s.pos, to, (n) => {
        let cost = 0;
        if (lane && Math.abs(n.x - lane) < 4) cost -= 0.15;
        return cost;
      });
      this.pathGoal = { ...goal };
      this.pathIdx = 1;
      this.repathT = (big ? 5 : 2.5) + match.rng() * 1.5;
    }
    if (!this.path) {
      // Still waiting for a turn to plan: head straight there.
      const d = dist2D(s.pos, goal);
      if (big && d > 1) {
        const dx = (goal.x - s.pos.x) / d;
        const dz = (goal.z - s.pos.z) / d;
        if (this.canStep(dx, dz)) this.wish = { x: dx, z: dz };
      }
      return big ? d : 0;
    }
    let node = this.path[this.pathIdx];
    while (node && dist2D(s.pos, node) < 0.38 && Math.abs(s.pos.y - node.y) < 0.7) node = this.path[++this.pathIdx];
    if (!node) {
      const d = dist2D(s.pos, goal);
      // The end of one stretch: plan the next.
      if (big && d > 3) this.repathT = 0;
      if (d > 0.5 && Math.abs(goal.y - s.pos.y) < 1) {
        const dx = (goal.x - s.pos.x) / d;
        const dz = (goal.z - s.pos.z) / d;
        if (this.canStep(dx, dz)) this.wish = { x: dx, z: dz };
      }
      return d;
    }
    const dx = node.x - s.pos.x;
    const dz = node.z - s.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    this.wish = { x: dx / d, z: dz / d };
    // Standing on a lip above the next waypoint: carry on over the edge.
    const prev = this.path[this.pathIdx - 1];
    if (d < 0.6 && s.pos.y - node.y > 0.7 && prev) {
      const ex = node.x - prev.x;
      const ez = node.z - prev.z;
      const e = Math.hypot(ex, ez);
      if (e > 0.01) this.wish = { x: ex / e, z: ez / e };
    }

    this.stuckT += dt;
    if (this.stuckT > 0.6) {
      if (dist3(s.pos, this.lastPos) < 0.3) {
        this.stuck++;
        cmd.jump = true;
        this.repathT = 0;
      } else {
        this.stuck = 0;
      }
      this.lastPos = { ...s.pos };
      this.stuckT = 0;
    }
    if (this.stuck > 1) {
      // Shuffle sideways out of whatever is in the way.
      const side = this.stuck % 2 ? 1 : -1;
      this.wish = { x: -this.wish.z * side, z: this.wish.x * side };
    }
    let remain = d;
    for (let i = this.pathIdx; i < this.path.length - 1; i++) remain += dist2D(this.path[i], this.path[i + 1]);
    return remain;
  }

  findCover(threat) {
    const s = this.soldier;
    const match = this.match;
    const eye = { x: threat.x, y: threat.y + 1.55, z: threat.z };
    let best = null;
    let bestScore = -Infinity;
    for (const n of match.nav.sampleAround(s.pos, 1.2, 9, 28, match.rng)) {
      if (match.world.lineOfSight(eye, { x: n.x, y: n.y + 1.1, z: n.z })) continue;
      const score = -dist2D(s.pos, n) + dist2D(threat, n) * 0.25;
      if (score > bestScore) {
        bestScore = score;
        best = n;
      }
    }
    return best;
  }

  combat(dt, cmd, m) {
    const match = this.match;
    const rng = match.rng;
    const s = this.soldier;
    const e = m.enemy;
    const skill = this.skill;
    const w = s.weapon;
    const def = w.def;
    const d = dist3(s.pos, e.pos);

    if (!this.engage || this.engage.id !== e.id || match.time - this.engage.last > 0.8) {
      const flick = Math.abs(wrapAngle(anglesTo(s.eye(), e.chest()).yaw - this.yaw));
      const scale = skill.err * (1 + flick * 1.2) * (s.lastHurt > match.time - 0.4 ? 1.4 : 1);
      this.engage = {
        id: e.id, errYaw: rng.gauss() * scale, errPitch: rng.gauss() * scale * 0.6,
        head: rng.chance(skill.head), t: 0, last: match.time,
      };
      this.cover = null;
    }
    const eng = this.engage;
    eng.last = match.time;
    eng.t += dt;

    const head = eng.head || m.part === 'head';
    const point = {
      x: e.pos.x - e.vel.x * skill.lag,
      y: e.pos.y + (head ? e.height - 0.17 : e.height * 0.66),
      z: e.pos.z - e.vel.z * skill.lag,
    };
    const want = anglesTo(s.eye(), point);
    const decay = Math.exp(-dt / skill.settle);
    const noise = (skill.jitter * Math.sqrt(dt) * 2.2) / (1 + eng.t * 0.4);
    eng.errYaw = eng.errYaw * decay + rng.gauss() * noise;
    eng.errPitch = eng.errPitch * decay + rng.gauss() * noise * 0.6;
    this.turnTo(
      want.yaw + eng.errYaw - s.punchYaw * skill.recoil,
      want.pitch + eng.errPitch - s.punchPitch * skill.recoil,
      dt, skill.turn,
    );

    const offYaw = Math.abs(wrapAngle(this.yaw - want.yaw));
    const offPitch = Math.abs(this.pitch - want.pitch);
    const size = Math.atan2(head ? 0.3 : 0.45, d);
    const onTarget = offYaw < size + skill.err * 0.5 + (def.pellets ? 0.04 : 0) && offPitch < size * 2 + skill.err * 0.5;

    // Weapon management.
    if (w.mag === 0) {
      const other = s.weapons[1 - s.current];
      if (other.mag > 0 && d < 18) cmd.slot = 1 - s.current;
      else if (s.reloading <= 0) cmd.reload = !s.prev.reload;
    } else if (s.current === 1 && s.weapons[0].mag > s.weapons[0].def.mag * 0.4 && d > 20) {
      cmd.slot = 0;
    }

    const scoped = def.sight === 'scope';
    cmd.ads = scoped ? d > 4 : d > (def.pellets ? 6 : 8);

    // Trigger discipline.
    const ready = eng.t > skill.reaction * 0.25 && onTarget && (!scoped || s.adsT > 0.9);
    if (def.auto) {
      if (this.pauseT > 0) this.pauseT -= dt;
      else if (ready || this.burstT > 0) {
        if (this.burstT <= 0) this.burstT = d < 10 ? rng.range(0.6, 1.3) : d < 24 ? rng.range(0.28, 0.6) : rng.range(0.14, 0.28);
        cmd.fire = true;
        this.burstT -= dt;
        if (this.burstT <= 0) this.pauseT = (d < 10 ? 0.08 : rng.range(0.15, 0.35)) * skill.pause;
      }
    } else {
      this.tapT -= dt;
      if (ready && this.tapT <= 0 && s.cooldown <= 0) {
        cmd.fire = !s.prev.fire;
        if (cmd.fire) this.tapT = (60 / def.rpm) * (1 + rng() * 0.6 * skill.pause) + (scoped ? 0.2 * skill.pause : 0);
      }
    }
    if (w.mag === 0) cmd.fire = false;
    if (d < 2.1 && offYaw < 0.6 && !def.pellets) cmd.melee = !s.prev.melee;

    // Movement.
    this.strafeT -= dt;
    if (this.strafeT <= 0) {
      this.strafe = rng.chance(skill.strafe) ? (rng.chance(0.5) ? 1 : -1) : 0;
      this.strafeT = rng.range(0.25, 0.95);
      this.crouchNow = this.strafe === 0 && d > 10 && rng.chance(0.35 * skill.cover);
      this.jumpNow = d < 8 && rng.chance(0.12 * skill.strafe);
    }

    const hurtBad = s.hp < 45 && s.armor <= 0;
    const emptyish = w.mag === 0 && s.reloading > 0;
    if ((hurtBad || emptyish) && rng() < skill.cover && !this.cover) {
      this.cover = this.findCover(e.pos);
      this.coverT = 3;
    }
    if (this.cover) {
      this.coverT -= dt;
      this.moveTo(this.cover, dt, cmd);
      if (this.coverT <= 0 || dist2D(s.pos, this.cover) < 0.5) this.cover = null;
      return;
    }

    const fx = (e.pos.x - s.pos.x) / (d || 1);
    const fz = (e.pos.z - s.pos.z) / (d || 1);
    if (d > def.aiMax) {
      this.moveTo(e.pos, dt, cmd);
      return;
    }
    let wx = -fz * this.strafe;
    let wz = fx * this.strafe;
    if (d < def.aiMin) {
      wx -= fx * 0.8;
      wz -= fz * 0.8;
    } else if (def.pellets && d > 4) {
      wx += fx;
      wz += fz;
    }
    const len = Math.hypot(wx, wz);
    if (len > 0.01) {
      wx /= len;
      wz /= len;
      if (this.canStep(wx, wz)) this.wish = { x: wx, z: wz };
      else {
        this.strafe = -this.strafe;
        this.strafeT = 0.4;
      }
    }
    cmd.crouch = !!this.crouchNow;
    if (this.jumpNow) {
      cmd.jump = true;
      this.jumpNow = false;
    }
  }

  // Aim the throwing arc at a spot. Returns pitch or null if out of reach.
  lobPitch(target) {
    const s = this.soldier;
    const eye = s.eye();
    const x = dist2D(eye, target);
    const y = target.y - eye.y;
    const v = GRENADE.speed;
    const g = 15;
    const disc = v ** 4 - g * (g * x * x + 2 * y * v * v);
    if (disc < 0) return null;
    const angle = Math.atan((v * v - Math.sqrt(disc)) / (g * x));
    return angle - 0.17;
  }

  tryGrenade(lead, dt) {
    const match = this.match;
    const s = this.soldier;
    this.grenadeCd -= dt;
    if (this.grenadeCd > 0 || this.throwPlan) return;
    const d = dist2D(s.pos, lead.pos);
    const age = match.time - lead.known;
    if (age > 2.5 || d < 7 || d > 22) return;
    if (!match.rng.chance(this.skill.grenade * dt * 0.8)) return;
    let kind = null;
    if (s.grenades > 0 && match.rng.chance(0.65)) kind = 'frag';
    else if (s.tacticals > 0) kind = 'tactical';
    if (!kind) return;
    const pitch = this.lobPitch(lead.pos);
    if (pitch === null) return;
    // Do not throw into a wall right in front, or onto a squadmate.
    const yaw = Math.atan2(-(lead.pos.x - s.pos.x), -(lead.pos.z - s.pos.z));
    const eye = s.eye();
    const cp = Math.cos(pitch + 0.15);
    if (match.world.raycast(eye.x, eye.y, eye.z, -Math.sin(yaw) * cp, Math.sin(pitch + 0.15), -Math.cos(yaw) * cp, 3.5)) return;
    if (kind === 'frag') {
      for (const o of match.soldiers) {
        if (o !== s && o.team === s.team && o.alive && dist2D(o.pos, lead.pos) < 6) return;
      }
    }
    this.throwPlan = { kind, yaw, pitch, t: 0 };
    this.grenadeCd = 9 + match.rng() * 10;
  }

  travel(dt, cmd) {
    const match = this.match;
    const s = this.soldier;
    const skill = this.skill;
    const w = s.weapon;

    // Keep weapons topped up while nobody is in sight.
    if (s.current === 1 && s.weapons[0].mag + s.weapons[0].reserve > 0) cmd.slot = 0;
    else if (w.mag < w.def.mag * 0.5 && w.reserve > 0 && s.reloading <= 0) cmd.reload = !s.prev.reload;

    let lead = this.bestLead(skill.memory);
    this.objectiveT -= dt;
    if (this.objectiveT <= 0) {
      this.objectiveT = 0.8 + match.rng() * 0.5;
      this.goal = this.pickGoal();
      this.goalZone = this.goal?.zone || null;
    }

    if (lead) this.tryGrenade(lead, dt);

    let dest = this.goal;
    let hunting = false;
    if (lead) {
      const d = dist2D(s.pos, lead.pos);
      const ordered = this.goal?.kind === 'follow' || this.goal?.kind === 'hold';
      const committed = (this.goal?.kind === 'capture' || this.goal?.kind === 'battle') && d > 14;
      if (!ordered && !committed && match.time - lead.known < skill.memory) {
        dest = lead.pos;
        hunting = true;
        if (d < 1.5 && !lead.visible) lead.known = -100;
      }
    }

    // Badly hurt: break contact and recover.
    if (s.hp < 40 && match.time - s.lastHurt < 2.5 && lead && match.rng() < skill.cover) {
      if (!this.cover) {
        this.cover = this.findCover(lead.pos);
        this.coverT = 2.5;
      }
    }
    let remain = 0;
    let holding = false;
    if (this.cover) {
      this.coverT -= dt;
      this.moveTo(this.cover, dt, cmd);
      if (this.coverT <= 0 || (s.hp > 75 && dist2D(s.pos, this.cover) < 0.6)) this.cover = null;
      else if (dist2D(s.pos, this.cover) < 0.5) {
        this.wish = { x: 0, z: 0 };
        cmd.crouch = true;
      }
    } else if (dest) {
      const radius = hunting ? 1.2 : dest.r || 1.5;
      if (dist2D(s.pos, dest) < radius && Math.abs(s.pos.y - dest.y) < 1.2) {
        holding = true;
        this.wanderT -= dt;
        if (this.wanderT <= 0) {
          this.wanderT = match.rng.range(0.8, 2.4);
          const a = match.rng() * Math.PI * 2;
          this.wander = match.rng.chance(0.4) ? { x: Math.cos(a), z: Math.sin(a) } : null;
          this.crouchNow = match.rng.chance(0.25);
          if (dest.kind === 'patrol') this.patrol = null;
        }
        if (this.wander && this.canStep(this.wander.x, this.wander.z)) this.wish = { x: this.wander.x * 0.6, z: this.wander.z * 0.6 };
        cmd.crouch = !!this.crouchNow;
      } else {
        remain = this.moveTo(dest, dt, cmd);
      }
    }

    // Where to look.
    let yaw = this.yaw;
    let pitch = 0;
    let watching = false;
    if (lead && match.time - lead.known < 4) {
      const d = dist2D(s.pos, lead.pos);
      if (d < 24) {
        const a = anglesTo(s.eye(), { x: lead.pos.x, y: lead.pos.y + 1.2, z: lead.pos.z });
        yaw = a.yaw;
        pitch = a.pitch;
        watching = true;
      }
    }
    if (!watching) {
      if (holding) {
        // Sweep towards the enemy side of the map.
        const forward = s.team === 0 ? 0 : Math.PI;
        this.scanPhase += dt * 0.9;
        yaw = forward + Math.sin(this.scanPhase) * 1.9;
      } else if (this.wish.x || this.wish.z) {
        this.scanPhase += dt * 1.7;
        const node = this.path?.[Math.min(this.pathIdx + 1, (this.path?.length || 1) - 1)];
        const tx = node ? node.x - s.pos.x : this.wish.x;
        const tz = node ? node.z - s.pos.z : this.wish.z;
        yaw = Math.atan2(-tx, -tz) + Math.sin(this.scanPhase) * 0.35;
        if (node) pitch = clamp(Math.atan2(node.y - s.pos.y, Math.hypot(tx, tz) + 2), -0.4, 0.4);
      }
    }
    const flinch = match.time - s.lastHurt < 0.6;
    this.turnTo(yaw, pitch, dt, skill.turn * (watching || flinch ? 1 : 0.6));

    cmd.sprint =
      !watching && !holding && remain > 7 && s.reloading <= 0 && Math.abs(wrapAngle(yaw - this.yaw)) < 0.6;
    if (!cmd.sprint && watching && dist2D(s.pos, lead.pos) < 10) cmd.ads = true;
  }

  pickGoal() {
    const match = this.match;
    const s = this.soldier;
    if (match.player && s.team === match.player.team && match.player.alive) {
      if (match.order === 'follow') {
        const p = match.player.pos;
        return { x: p.x + this.offset.x * 1.5, y: p.y, z: p.z + this.offset.z * 1.5, r: 2.5, kind: 'follow' };
      }
      if (match.order === 'hold' && match.holdPoint) {
        const p = match.holdPoint;
        return { x: p.x + this.offset.x, y: p.y, z: p.z + this.offset.z, r: 1.6, kind: 'hold' };
      }
    }
    // A battle zone calls everyone in, bar the one in three minding the flags.
    if (!match.mode.zones.length || this.role !== 0 || match.teamSize < 3) {
      const battle = match.territory.goalFor(this);
      if (battle) return battle;
    }
    const objective = match.mode.objective(this);
    if (objective) return objective;
    // Deathmatch: roam between hot spots, drifting towards the enemy side.
    if (!this.patrol || dist2D(s.pos, this.patrol) < 2 || match.time > this.patrol.until) {
      const map = match.map;
      const spots = map.core && match.rng.chance(0.8) ? map.core : map.hotspots;
      const spawn = map.spawns[1 - s.team][match.rng.int(3)];
      const p = match.rng.chance(map.big ? 0.05 : 0.2) ? spawn : spots[match.rng.int(spots.length)];
      this.patrol = { x: p.x, y: p.y, z: p.z, r: map.big ? 5 : 2, kind: 'patrol', until: match.time + (map.big ? 40 : 14) };
    }
    return this.patrol;
  }

  think(dt) {
    const match = this.match;
    const s = this.soldier;
    const cmd = emptyCmd();
    this.wish = { x: 0, z: 0 };

    this.perceiveT -= dt;
    if (this.perceiveT <= 0) {
      const every = match.crowded ? 1 / 8 : 1 / 15;
      this.perceiveT += every;
      this.perceive(every);
    } else if (match.sounds.length) {
      for (const sound of match.sounds) {
        const e = sound.soldier;
        if (e.team === s.team || !e.alive) continue;
        const d = dist3(s.pos, e.pos);
        if (d < sound.range) this.alert(e, e.pos, 1 + d * 0.14, d < 15 ? 0.55 : 0.35);
      }
    }

    if (s.blind > 0.4) {
      // Flashed: stumble and sometimes spray.
      this.turnTo(this.yaw + Math.sin(match.time * 9 + s.id) * 0.6, 0, dt, 2.5);
      cmd.fire = match.rng.chance(0.12) && s.weapon.def.auto;
      this.target = null;
    } else {
      this.target = this.chooseTarget();
      if (this.target && !this.throwPlan) this.combat(dt, cmd, this.target);
      else this.travel(dt, cmd);
    }

    if (this.throwPlan) {
      const t = this.throwPlan;
      t.t += dt;
      this.turnTo(t.yaw, t.pitch, dt, 12);
      const button = t.kind === 'frag' ? 'grenade' : 'tactical';
      // Hold briefly while turning, then release.
      cmd[button] = t.t < 0.45;
      cmd.fire = false;
      cmd.sprint = false;
      if (t.t > 0.75) this.throwPlan = null;
    }

    // Run from live grenades.
    for (const g of match.projectiles) {
      if (g.kind !== 'frag' || g.fuse > 1.8) continue;
      const dx = s.pos.x - g.x;
      const dz = s.pos.z - g.z;
      const d = Math.hypot(dx, dz);
      if (d < 5.5 && d > 0.05 && this.skill.cover > 0.3 && this.canStep(dx / d, dz / d)) {
        this.wish = { x: dx / d, z: dz / d };
        cmd.crouch = false;
        if (!this.target) cmd.sprint = true;
      }
    }

    // Keep a little space from squadmates.
    for (const o of match.soldiers) {
      if (o === s || o.team !== s.team || !o.alive) continue;
      const dx = s.pos.x - o.pos.x;
      const dz = s.pos.z - o.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 1.1 && d > 0.01 && this.canStep(dx / d, dz / d)) {
        this.wish.x += (dx / d) * (1.1 - d);
        this.wish.z += (dz / d) * (1.1 - d);
      }
    }

    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    cmd.mz = -sin * this.wish.x - cos * this.wish.z;
    cmd.mx = cos * this.wish.x - sin * this.wish.z;
    cmd.yaw = this.yaw;
    cmd.pitch = this.pitch;
    return cmd;
  }
}

