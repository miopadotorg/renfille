// The match: owns the world and soldiers, resolves damage and advances time.
// It has no DOM or rendering code so it can run headless in tests.
import { canSee } from './sense.js';
import { makeRng, dist3, dist2D, wrapAngle, dirFromAngles } from '../core/math.js';
import { MAPS, SEEDED } from './maps/index.js';
import { checkedLevel } from './maps/generate.js';
import { World } from './world.js';
import { NavGrid } from './nav.js';
import { Soldier, emptyCmd } from './soldier.js';
import { BotBrain } from './bot.js';
import { createMode } from './modes.js';
import { Territory } from './territory.js';
import { Command, slot } from './command.js';
import { Crowding } from './crowd.js';
import { PLAN_TIME, READY_TIME, WAIT_TIME, flightPath, landingSpot, chooseSpot, jump, hop, fall } from './drop.js';
import { damageAt, fitWeapon, GRENADE, TACTICALS, MELEE, PRIMARIES, ATTACHMENTS, PERKS } from './weapons.js';

export const STREAKS = [
  { id: 'recon', kills: 3, name: 'Recon Sweep' },
  { id: 'barrage', kills: 5, name: 'Mortar Barrage' },
  { id: 'plate', kills: 7, name: 'Heavy Plate' },
];

// Soldiers a side: the usual limit, and the most any map takes.
export const MAX_TEAM = 50;
export const BIG_TEAM = 250;
const ALLY_NAMES = ['Rook', 'Sable', 'Juno', 'Wren', 'Dakota', 'Nilam', 'Kestrel', 'Tala', 'Mosi', 'Arjun', 'Ira', 'Piper', 'Bayu', 'Ciro', 'Dune', 'Ember', 'Fajar', 'Galen', 'Hana', 'Ines', 'Jarek', 'Kito', 'Lumi', 'Mara', 'Nadi', 'Orin', 'Putri', 'Quill', 'Ravi', 'Sari', 'Teo', 'Umi', 'Vida', 'Wira', 'Xan', 'Yara', 'Zeno', 'Asa', 'Bodhi', 'Cleo', 'Dario', 'Elan', 'Faro', 'Gita', 'Hollis', 'Indra', 'Jude', 'Kaia', 'Lio', 'Miro', 'Nyla', 'Oto'];
const ENEMY_NAMES = ['Flint', 'Marrow', 'Vex', 'Hollow', 'Grit', 'Cinder', 'Shard', 'Brack', 'Nox', 'Talon', 'Ruin', 'Mire', 'Ash', 'Bane', 'Crag', 'Dirge', 'Echo', 'Fang', 'Gaunt', 'Husk', 'Iron', 'Jackal', 'Knell', 'Lurch', 'Murk', 'Nettle', 'Omen', 'Pyre', 'Quarry', 'Rust', 'Scorn', 'Thorn', 'Umber', 'Vile', 'Wraith', 'Yoke', 'Zinc', 'Adder', 'Blight', 'Coil', 'Dross', 'Cobalt', 'Frost', 'Gloom', 'Havoc', 'Ichor', 'Jinx', 'Kite', 'Lash', 'Maul', 'Null', 'Onyx'];
const RESPAWN = 3.8;
const DROP_LIFE = 20;
// Hundreds of soldiers would carpet the ground with guns; the oldest go first.
const DROP_LIMIT = 24;

const levelCache = new Map();
export function loadLevel(mapId, mapSeed) {
  const key = SEEDED.has(mapId) ? `${mapId}:${mapSeed}` : mapId;
  if (!levelCache.has(key)) {
    const map = (MAPS[mapId] || MAPS.foundry)(mapSeed);
    const world = checkedLevel(map)?.world || new World(map.boxes, map.halfW, map.halfD, map.terrain);
    // Only a few generated arenas are worth keeping around.
    if (levelCache.size > 8) levelCache.delete(levelCache.keys().next().value);
    const nav = checkedLevel(map)?.nav || new NavGrid(world, map.navCell);
    if (map.settle) settleOnNav(map, nav);
    fillSpawns(map, world, nav);
    levelCache.set(key, { map, world, nav });
  }
  return levelCache.get(key);
}

// Large generated maps are not retried until perfect: every point is moved to
// the nearest ground bots can reach.
function settleOnNav(map, nav) {
  const move = (p) => {
    const n = nav.nearest(p, 12);
    if (n) Object.assign(p, { x: n.x, y: n.y, z: n.z });
    return !!n;
  };
  for (const list of [...map.spawns, ...map.rally]) list.forEach(move);
  map.zones.forEach(move);
  map.hills.forEach(move);
  map.hotspots = map.hotspots.filter(move);
}

// Maps list a few spawn points a side; big teams need more, on open ground
// close to the ones the map chose.
function fillSpawns(map, world, nav) {
  for (const list of map.spawns) {
    if (list.length >= (map.maxTeam || MAX_TEAM)) continue;
    const cx = list.reduce((a, p) => a + p.x, 0) / list.length;
    const cz = list.reduce((a, p) => a + p.z, 0) / list.length;
    const spots = nav.nodes
      .filter((n) => n.open >= 7 && Math.abs(n.y - world.groundAt(n.x, n.z)) < 0.3)
      .map((n) => ({ n, v: Math.abs(n.z - cz) * 1.7 + Math.abs(n.x - cx) }))
      .sort((a, b) => a.v - b.v);
    for (const gap of [2, 1.3]) {
      for (const { n } of spots) {
        if (list.length >= (map.maxTeam || MAX_TEAM)) break;
        if (list.every((p) => Math.hypot(p.x - n.x, p.z - n.z) >= gap)) list.push({ x: n.x, y: n.y, z: n.z, yaw: list[0].yaw });
      }
    }
  }
}

// Distance along a ray to a sphere, or Infinity.
function raySphere(o, d, cx, cy, cz, r) {
  const ox = o.x - cx;
  const oy = o.y - cy;
  const oz = o.z - cz;
  const b = ox * d.x + oy * d.y + oz * d.z;
  const c = ox * ox + oy * oy + oz * oz - r * r;
  const disc = b * b - c;
  if (disc < 0) return Infinity;
  const t = -b - Math.sqrt(disc);
  return t >= 0 ? t : c <= 0 ? 0 : Infinity;
}

function rayBox(o, d, x0, y0, z0, x1, y1, z1) {
  let tmin = 0;
  let tmax = Infinity;
  for (const [p, v, lo, hi] of [
    [o.x, d.x, x0, x1],
    [o.y, d.y, y0, y1],
    [o.z, d.z, z0, z1],
  ]) {
    const inv = 1 / (v || 1e-12);
    let a = (lo - p) * inv;
    let b = (hi - p) * inv;
    if (a > b) [a, b] = [b, a];
    if (a > tmin) tmin = a;
    if (b < tmax) tmax = b;
    if (tmin > tmax) return Infinity;
  }
  return tmin;
}

// Returns {t, zone} for the first body part hit by the ray.
export function hitSoldier(s, o, d) {
  const { x, y, z } = s.pos;
  const h = s.height;
  const head = raySphere(o, d, x, y + h - 0.16, z, 0.18);
  const torso = rayBox(o, d, x - 0.29, y + h * 0.48, z - 0.29, x + 0.29, y + h - 0.3, z + 0.29);
  const legs = rayBox(o, d, x - 0.23, y, z - 0.23, x + 0.23, y + h * 0.48, z + 0.23);
  const t = Math.min(head, torso, legs);
  if (t === Infinity) return null;
  return { t, zone: t === head ? 'head' : t === torso ? 'torso' : 'legs' };
}

export class Match {
  constructor(opts = {}) {
    this.opts = {
      mapId: 'foundry', mapSeed: 1, modeId: 'tdm', difficulty: 'regular', allyDifficulty: null,
      loadout: { primary: 'harrier', tactical: 'flash' }, human: true, seed: 1, limit: 0,
      // Soldiers a side, 1 to 10, or 'random'.
      teamSize: 3,
      // Whether soldiers arrive by parachute rather than appear on the ground.
      drop: false,
      ...opts,
    };
    const level = loadLevel(this.opts.mapId, this.opts.mapSeed);
    this.map = level.map;
    this.world = level.world;
    this.nav = level.nav;
    this.rng = makeRng(this.opts.seed);
    this.time = 0;
    this.events = [];
    this.sounds = [];
    this.soldiers = [];
    this.bots = [];
    this.projectiles = [];
    this.smokes = [];
    this.barrages = [];
    this.drops = [];
    this.recon = [0, 0];
    this.nextId = 1;
    this.over = false;
    this.winner = -1;
    this.firstBlood = false;

    // Past the end of the list the names come round again, numbered.
    const pickNames = (list) => {
      let pool = [];
      let turn = 0;
      return () => {
        if (!pool.length) {
          pool = [...list];
          turn++;
        }
        const name = pool.splice(this.rng.int(pool.length), 1)[0];
        return turn > 1 ? `${name} ${turn}` : name;
      };
    };
    const ally = pickNames(ALLY_NAMES);
    const foe = pickNames(ENEMY_NAMES);
    const most = this.map.maxTeam || MAX_TEAM;
    const size = this.opts.teamSize === 'random' ? 1 + this.rng.int(most) : Number(this.opts.teamSize) || 3;
    this.teamSize = Math.max(1, Math.min(most, size));
    // Big fights share out the costly thinking.
    this.crowded = this.teamSize > 12;
    this.thinned = this.teamSize > 25;
    this.ticks = 0;
    this.pathBudget = 0;
    // Worker threads that answer the bots' sight and route questions, if any.
    this.senses = null;
    for (let i = 0; i < this.teamSize * 2; i++) {
      const team = i < this.teamSize ? 0 : 1;
      const human = i === 0 && this.opts.human;
      const s = new Soldier({ id: i, team, isBot: !human, name: human ? 'You' : team === 0 ? ally() : foe() });
      this.soldiers.push(s);
      if (human) {
        this.player = s;
        s.loadout = { ...this.opts.loadout };
      } else {
        const skill = team === 0 ? this.opts.allyDifficulty || this.opts.difficulty : this.opts.difficulty;
        s.brain = new BotBrain(this, s, skill, (i % this.teamSize) % 3);
        this.bots.push(s.brain);
      }
    }
    this.mode = createMode(this, this.opts.modeId, this.opts.limit);
    // What a person has told their squad to do: 'follow' or 'hold'.
    this.order = 'follow';
    this.command = new Command(this);
    this.crowd = new Crowding(this.map, this.soldiers.length);
    this.territory = new Territory(this);
    this.startRound();
  }

  takeEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }

  startRound() {
    this.freeze = !this.opts.drop ? 3 : this.player ? PLAN_TIME : 1;
    this.projectiles.length = 0;
    this.smokes.length = 0;
    this.barrages.length = 0;
    this.drops.length = 0;
    this.recon = [0, 0];
    this.territory?.reset();
    const used = [0, 0];
    for (const s of this.soldiers) {
      s.respawnT = 0;
      if (s.isBot) this.chooseBotLoadout(s);
      const streak = this.mode.respawn ? 0 : s.streak;
      s.spawn(this.map.spawns[s.team][used[s.team]++], this.time);
      s.streak = streak;
      s.prev = emptyCmd();
    }
    for (const b of this.bots) b.reset();
    this.command.reset();
    if (this.opts.drop) this.boardPlane();
    this.crowd.fill(this.soldiers);
    this.events.push({ type: 'roundStart', round: this.mode.round || 1 });
  }

  boardPlane() {
    this.flight = flightPath(this);
    this.flight.at = this.time + this.freeze;
    // Commanders choose first, the sides taking turns. Until a person does, they
    // are bound for their own side.
    for (let i = 0; i < this.command.squads; i++) {
      for (let team = 0; team < 2; team++) {
        const c = this.command.leaders(team)[i];
        jump(this, c, c.isBot ? chooseSpot(this, c) : landingSpot(this, c.pos.x, c.pos.z));
      }
    }
    // Everyone else comes down round their own commander.
    for (const s of this.soldiers) if (!this.command.leads(s)) this.jumpAfter(s);
  }

  // Where a follower comes down: their own place by the commander.
  squadSpot(s) {
    const p = slot(this, s, this.command.anchor(s));
    return landingSpot(this, p.x, p.z);
  }

  jumpAfter(s) {
    jump(this, s, this.squadSpot(s));
  }

  // The player's choice of where to come down. Returns the spot taken, or null
  // if it is too late to choose.
  pickLanding(x, z) {
    const me = this.player;
    if (!this.opts.drop || !me || this.over) return null;
    const waiting = !me.alive && this.mode.respawn;
    const aboard = me.alive && me.air?.round && this.time < me.air.at;
    if (!waiting && !aboard) return null;
    const spot = landingSpot(this, x, z);
    // The squad goes where its commander does.
    this.command.rally(me);
    if (waiting) {
      me.pick = spot;
      return spot;
    }
    // No need to keep everyone waiting once the choice is made.
    const cut = this.freeze - READY_TIME;
    if (cut > 0) {
      this.freeze -= cut;
      this.flight.at -= cut;
      for (const s of this.soldiers) if (s.air) s.air.at -= cut;
    }
    jump(this, me, spot);
    // Those not yet out of the plane change course with them.
    for (const s of this.command.squad(me.team, me.squad)) if (s !== me && s.air?.round && !s.air.out) this.jumpAfter(s);
    return spot;
  }

  chooseBotLoadout(s) {
    const bot = s.brain;
    const roles = [
      ['sparrow', 'mauler', 'sparrow', 'harrier'],
      ['harrier', 'harrier', 'bulwark', 'kite'],
      ['kite', 'harrier', 'longbow', 'sparrow'],
    ];
    const pool = roles[bot.role];
    let primary = this.rng.pick(pool);
    if (this.opts.mapId === 'saltmarket' && primary === 'longbow') primary = 'harrier';
    if (!PRIMARIES.includes(primary)) primary = 'harrier';
    // Better bots build better guns.
    const tuned = bot.skill.err < 0.07 ? 0.75 : bot.skill.err < 0.1 ? 0.4 : 0.1;
    const attach = {};
    for (const [slot, group] of Object.entries(ATTACHMENTS)) {
      if (slot !== 'optic' && this.rng.chance(tuned)) attach[slot] = this.rng.pick(Object.keys(group.options));
    }
    s.loadout = {
      primary,
      tactical: this.rng.chance(0.5) ? 'smoke' : 'flash',
      attach,
      perk: this.rng.chance(tuned + 0.2) ? this.rng.pick(Object.keys(PERKS)) : null,
    };
  }

  step(dt, playerCmd) {
    if (this.over) return;
    this.time += dt;
    const live = this.freeze <= 0;
    if (!live) {
      this.freeze -= dt;
      if (this.freeze <= 0) this.events.push({ type: 'go' });
    }
    const firstEvent = this.events.length;
    this.ticks++;
    // Routes that may be asked for this tick on a big map. Workers take more.
    this.pathBudget = this.senses ? 12 : this.thinned ? 2 : 3;
    this.crowd.fill(this.soldiers);

    for (const s of this.soldiers) {
      if (!s.alive) continue;
      // Those still on the way down neither think nor fight.
      if (s.air) {
        fall(this, s, dt, s.isBot ? null : playerCmd);
        continue;
      }
      let cmd;
      if (s.isBot) cmd = this.thinned ? s.brain.pace(dt) : s.brain.think(dt);
      else cmd = playerCmd || emptyCmd();
      if (!live) cmd = { ...emptyCmd(), yaw: cmd.yaw, pitch: cmd.pitch, slot: cmd.slot };
      s.move(this.world, cmd, dt, this.events, this.time);
      s.act(this, cmd, dt);
      if (live && s.alive) this.touchDrops(s, cmd);
      s.prev = { ...cmd };
      // Health regenerates after a few seconds out of the fight.
      const delay = s.perk === 'medic' ? 2.4 : 4.5;
      if (s.alive && s.hp < 100 && this.time - s.lastHurt > delay) s.hp = Math.min(100, s.hp + 45 * dt);
      for (const streak of STREAKS) {
        if (s.isBot && s.rewards?.has(streak.id) && this.rng.chance(dt * 0.6)) this.useStreak(s, streak.id);
      }
    }

    this.updateProjectiles(dt);
    this.updateBarrages(dt);
    for (const d of this.drops) d.t += dt;
    this.drops = this.drops.filter((d) => d.t < DROP_LIFE);
    for (const smoke of this.smokes) smoke.t += dt;
    this.smokes = this.smokes.filter((s) => s.t < s.duration);
    for (let team = 0; team < 2; team++) if (this.recon[team] > 0) this.recon[team] -= dt;

    if (live) this.mode.update(dt);
    if (live) this.territory.update(dt);
    if (this.mode.respawn) {
      for (const s of this.soldiers) {
        if (s.alive) continue;
        s.respawnT -= dt;
        if (s.respawnT > 0) continue;
        // A person is given a while to choose where to come down,
        if (this.opts.drop && !s.isBot && !s.pick && s.respawnT > -WAIT_TIME) continue;
        // and a squad waits to come back with its commander.
        const c = this.command.of(s);
        if (s !== c && !c.alive) continue;
        this.respawn(s);
      }
    }

    // What bots can hear next tick.
    this.sounds = [];
    for (let i = Math.min(firstEvent, this.events.length); i < this.events.length; i++) {
      const e = this.events[i];
      if (e.type === 'shot') this.sounds.push({ soldier: e.soldier, range: e.quiet ? 13 : 48 });
      else if (e.type === 'footstep' && e.loud && e.soldier.perk !== 'lightfoot') this.sounds.push({ soldier: e.soldier, range: 11 });
      else if (e.type === 'reload') this.sounds.push({ soldier: e.soldier, range: 8 });
    }
    this.senses?.flush();
  }

  respawn(s) {
    if (s.isBot) this.chooseBotLoadout(s);
    else s.loadout = { ...this.opts.loadout };
    let point;
    let to = null;
    if (this.opts.drop) {
      if (!s.isBot) to = s.pick || this.safeSpawn(s);
      else to = this.command.leads(s) ? chooseSpot(this, s) : this.squadSpot(s);
      point = { ...to, yaw: s.yaw };
    } else point = this.safeSpawn(s);
    // The squad makes for wherever its commander comes back in.
    if (this.command.leads(s)) this.command.rally(s);
    const streak = s.streak;
    s.spawn(point, this.time);
    if (to) hop(this, s, to);
    s.streak = streak;
    s.prev = emptyCmd();
    s.brain?.reset();
    this.events.push({ type: 'spawn', soldier: s });
  }

  // The spawn point furthest from trouble.
  safeSpawn(s) {
    const enemies = this.soldiers.filter((o) => o.team !== s.team && o.alive);
    const rate = (p) => {
      const cap = this.map.spawnCap || 30;
      let nearest = 60;
      let seen = false;
      for (const e of enemies) {
        const d = dist2D(p, e.pos);
        nearest = Math.min(nearest, d);
        if (!seen && d < 40 && this.world.lineOfSight(e.eye(), { x: p.x, y: p.y + 1.5, z: p.z })) seen = true;
      }
      for (const o of this.soldiers) if (o !== s && o.alive && dist2D(p, o.pos) < 1.2) return -100;
      return Math.min(nearest, cap) - (seen ? 40 : 0) + this.rng() * (cap > 30 ? 14 : 4);
    };
    // A long list of points is sampled: rating them all is costly in a crowd.
    const some = (list) => (list.length <= 32 ? list : Array.from({ length: 28 }, () => list[this.rng.int(list.length)]));
    const best = (list) => some(list).map((p) => ({ p, v: rate(p) })).sort((a, b) => b.v - a.v)[0];
    // Large maps also let you come back in nearer the fighting.
    let choice = best(this.map.rally ? [...this.map.spawns[s.team], ...this.map.rally[s.team]] : this.map.spawns[s.team]);
    if (choice.v < 8) {
      const other = best(this.map.spawns[1 - s.team]);
      if (other.v > choice.v + 10) choice = other;
    }
    return choice.p;
  }

  // Clear line of sight, including smoke clouds.
  canSee(a, b) {
    return canSee(this.world, this.smokes, a, b);
  }

  shoot(shooter) {
    const def = shooter.weapon.def;
    const origin = shooter.eye();
    const aim = shooter.aimDir();
    const spread = def.pellets ? def.hip + (def.ads - def.hip) * shooter.adsT : shooter.spread();
    const pellets = def.pellets || 1;
    // Basis perpendicular to the aim direction.
    let rx = -aim.z;
    let rz = aim.x;
    const rl = Math.hypot(rx, rz) || 1;
    rx /= rl;
    rz /= rl;
    const ux = -rz * aim.y;
    const uy = rz * aim.x - rx * aim.z;
    const uz = rx * aim.y;
    const ends = [];
    const hits = new Map();
    for (let i = 0; i < pellets; i++) {
      const a = this.rng() * Math.PI * 2;
      const r = Math.tan(spread * Math.sqrt(this.rng()));
      const cx = Math.cos(a) * r;
      const cy = Math.sin(a) * r;
      let dx = aim.x + rx * cx + ux * cy;
      let dy = aim.y + uy * cy;
      let dz = aim.z + rz * cx + uz * cy;
      const l = Math.hypot(dx, dy, dz);
      const dir = { x: dx / l, y: dy / l, z: dz / l };
      const wall = this.world.raycast(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, 120);
      let best = wall ? wall.t : 120;
      let victim = null;
      let zone = null;
      for (const s of this.soldiers) {
        if (!s.alive || s.air || s.team === shooter.team) continue;
        const h = hitSoldier(s, origin, dir);
        if (h && h.t < best) {
          best = h.t;
          victim = s;
          zone = h.zone;
        }
      }
      const end = { x: origin.x + dir.x * best, y: origin.y + dir.y * best, z: origin.z + dir.z * best };
      ends.push({
        ...end,
        flesh: !!victim,
        normal: !victim && wall ? { x: wall.nx, y: wall.ny, z: wall.nz } : null,
        mat: wall?.box?.mat,
      });
      if (victim) {
        const mult = zone === 'head' ? def.head : zone === 'legs' ? def.limb : 1;
        const h = hits.get(victim) || { amount: 0, headshot: false, dist: best, at: end };
        h.amount += damageAt(def, best) * mult;
        if (zone === 'head') h.headshot = true;
        hits.set(victim, h);
      } else {
        this.nearMiss(shooter, origin, dir, best);
      }
    }
    this.events.push({ type: 'shot', soldier: shooter, weapon: def.id, quiet: !!def.quiet, origin, ends });
    for (const [victim, h] of hits) {
      this.damage(victim, h.amount, shooter, { headshot: h.headshot, weapon: def.id, dist: h.dist, at: h.at });
    }
  }

  nearMiss(shooter, o, d, len) {
    for (const bot of this.bots) {
      const s = bot.soldier;
      if (!s.alive || s.air || s.team === shooter.team) continue;
      const c = s.chest();
      const k = (c.x - o.x) * d.x + (c.y - o.y) * d.y + (c.z - o.z) * d.z;
      if (k < 0 || k > len) continue;
      if (Math.hypot(o.x + d.x * k - c.x, o.y + d.y * k - c.y, o.z + d.z * k - c.z) < 1.3) bot.suppress(shooter);
    }
  }

  melee(attacker) {
    for (const s of this.soldiers) {
      if (!s.alive || s.air || s.team === attacker.team) continue;
      const d = dist3(attacker.pos, s.pos);
      if (d > MELEE.range) continue;
      const bearing = Math.atan2(-(s.pos.x - attacker.pos.x), -(s.pos.z - attacker.pos.z));
      if (Math.abs(wrapAngle(bearing - attacker.yaw)) > 0.9) continue;
      if (!this.world.lineOfSight(attacker.eye(), s.chest())) continue;
      this.damage(s, MELEE.damage, attacker, { weapon: 'knife', dist: d, at: s.chest() });
      return;
    }
  }

  damage(victim, amount, attacker, info = {}) {
    if (!victim.alive || victim.air || victim.protect > 0 || this.over || this.freeze > 0) return;
    if (this.mode.between > 0) return;
    let rest = amount;
    if (victim.armor > 0) {
      const soak = Math.min(victim.armor, amount * 0.65);
      victim.armor -= soak;
      rest -= soak;
    }
    victim.hp -= rest;
    victim.lastHurt = this.time;
    if (attacker && attacker !== victim) victim.damagers.set(attacker.id, (victim.damagers.get(attacker.id) || 0) + rest);
    const killed = victim.hp <= 0;
    const from = info.from || (attacker ? attacker.eye() : null);
    this.events.push({ type: 'hit', victim, attacker, amount: rest, headshot: !!info.headshot, killed, from, at: info.at });
    victim.brain?.hurt(attacker, from);
    if (killed) this.kill(victim, attacker, info);
  }

  kill(victim, attacker, info) {
    victim.alive = false;
    victim.hp = 0;
    victim.deaths++;
    victim.respawnT = RESPAWN;
    victim.streak = 0;
    victim.rewards = new Set();
    victim.killedBy = attacker;
    victim.diedAt = this.time;
    this.drop(victim);
    this.command.fallen(victim);
    const medals = [];
    const killer = attacker && attacker !== victim ? attacker : null;
    if (killer) {
      killer.kills++;
      killer.streak++;
      killer.multi = this.time - (killer.lastKillAt ?? -10) < 4 ? (killer.multi || 1) + 1 : 1;
      killer.lastKillAt = this.time;
      let points = 100;
      const medal = (name, bonus) => {
        medals.push(name);
        points += bonus;
      };
      if (info.headshot) medal('Headshot', 50);
      if (!this.firstBlood) medal('First Blood', 50);
      if (killer.multi === 2) medal('Double Kill', 50);
      else if (killer.multi === 3) medal('Triple Kill', 100);
      else if (killer.multi > 3) medal('Rampage', 150);
      if (info.weapon === 'knife') medal('Blade', 50);
      if ((info.dist || 0) > 32) medal('Long Shot', 50);
      if (killer.killedBy === victim) {
        medal('Payback', 25);
        killer.killedBy = null;
      }
      if (killer.hp < 30) medal('Survivor', 25);
      this.firstBlood = true;
      if (killer.perk === 'scavenger' && killer.alive) {
        const w = killer.weapons[0];
        w.reserve = Math.min(w.def.reserve, w.reserve + w.def.mag);
        if (killer.kills % 2 === 0) killer.grenades = Math.min(GRENADE.count, killer.grenades + 1);
      }
      this.award(killer, points);
      for (const s of STREAKS) {
        if (killer.streak !== s.kills) continue;
        (killer.rewards ||= new Set()).add(s.id);
        this.events.push({ type: 'streakReady', soldier: killer, streak: s });
      }
    }
    for (const [id, dmg] of victim.damagers) {
      const s = this.soldiers[id];
      if (s === killer || dmg < 25) continue;
      s.assists++;
      this.award(s, 40);
    }
    this.events.push({
      type: 'kill', killer, victim, weapon: info.weapon, headshot: !!info.headshot,
      dist: info.dist, medals, from: info.from || killer?.eye(),
    });
    this.mode.onKill(killer, victim);
  }

  // The dead leave their primary weapon behind.
  drop(s) {
    const w = s.weapons[0];
    this.drops.push({
      id: this.nextId++, x: s.pos.x, y: s.pos.y, z: s.pos.z, t: 0,
      weapon: w.def.id, attach: w.def.attach, mag: w.mag, reserve: Math.min(w.reserve, w.def.mag * 2),
    });
    if (this.drops.length > DROP_LIMIT) this.drops.shift();
  }

  // The nearest dropped weapon within reach, or null.
  dropNear(s) {
    let best = null;
    let bestD = 1.5;
    for (const d of this.drops) {
      const dx = d.x - s.pos.x;
      const dz = d.z - s.pos.z;
      // Nearly every gun is nowhere near.
      if (dx > bestD || dx < -bestD || dz > bestD || dz < -bestD) continue;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist < bestD && Math.abs(d.y - s.pos.y) < 1.2) {
        best = d;
        bestD = dist;
      }
    }
    return best;
  }

  touchDrops(s, cmd) {
    const drop = this.dropNear(s);
    if (!drop) return;
    const held = s.weapons.find((w) => w.def.id === drop.weapon);
    if (held) {
      // Same gun: walking over it takes the ammo.
      const room = held.def.reserve - held.reserve;
      const take = Math.min(room, drop.mag + drop.reserve);
      if (take <= 0) return;
      held.reserve += take;
      this.drops.splice(this.drops.indexOf(drop), 1);
      this.events.push({ type: 'ammo', soldier: s });
      return;
    }
    // Bots only swap when their primary has run dry.
    const dry = s.weapons[0].mag + s.weapons[0].reserve === 0;
    if (s.isBot ? !dry : !(cmd.use && !s.prev.use)) return;
    const old = s.weapons[0];
    const def = fitWeapon(drop.weapon, drop.attach, s.perk);
    s.weapons[0] = { def, mag: Math.min(drop.mag, def.mag), reserve: drop.reserve };
    Object.assign(drop, { weapon: old.def.id, attach: old.def.attach, mag: old.mag, reserve: old.reserve, t: 0 });
    s.current = 0;
    s.reloading = 0;
    s.adsT = 0;
    s.swapping = def.swap;
    this.events.push({ type: 'pickup', soldier: s, weapon: def.id });
  }

  award(soldier, points, label) {
    soldier.score += points;
    this.events.push({ type: 'score', soldier, points, label });
  }

  useStreak(s, id) {
    if (!s.alive || s.air || !s.rewards?.has(id) || this.freeze > 0) return false;
    if (id === 'recon') {
      this.recon[s.team] = 18;
    } else if (id === 'plate') {
      s.armor = 100;
    } else if (id === 'barrage') {
      let target = null;
      if (s.isBot) {
        target = s.brain.barrageTarget();
      } else {
        const o = s.eye();
        const d = dirFromAngles(s.yaw, s.pitch);
        const hit = this.world.raycast(o.x, o.y, o.z, d.x, d.y, d.z, 80);
        if (hit) target = { x: o.x + d.x * hit.t, z: o.z + d.z * hit.t };
      }
      if (!target) return false;
      this.barrages.push({ x: target.x, z: target.z, owner: s, shells: 9, t: 1.4 });
    }
    s.rewards.delete(id);
    this.events.push({ type: 'streakUsed', soldier: s, id });
    return true;
  }

  updateBarrages(dt) {
    for (const b of this.barrages) {
      b.t -= dt;
      if (b.t > 0) continue;
      b.t = 0.38;
      b.shells--;
      const x = b.x + (this.rng() - 0.5) * 8;
      const z = b.z + (this.rng() - 0.5) * 8;
      const hit = this.world.raycast(x, 30, z, 0, -1, 0, 40);
      const y = hit ? 30 - hit.t : 0;
      this.explode({ x, y: y + 0.15, z }, b.owner, 5.5, 110, 'barrage');
    }
    this.barrages = this.barrages.filter((b) => b.shells > 0);
  }

  throwGrenade(s, kind, cooked) {
    const dir = dirFromAngles(s.yaw, Math.min(1.4, s.pitch + 0.12));
    const eye = s.eye();
    const spec = kind === 'frag' ? GRENADE : TACTICALS[kind];
    const speed = GRENADE.speed;
    // Start just ahead of the face, unless that would be inside a wall.
    const ahead = this.world.raycast(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, 0.6);
    const off = ahead ? Math.max(0, ahead.t - 0.1) : 0.5;
    const g = {
      id: this.nextId++, kind, owner: s,
      x: eye.x + dir.x * off, y: eye.y + dir.y * off - 0.1, z: eye.z + dir.z * off,
      vx: dir.x * speed + s.vel.x * 0.5, vy: dir.y * speed + 1.5, vz: dir.z * speed + s.vel.z * 0.5,
      fuse: Math.max(0.05, spec.fuse - cooked),
    };
    this.projectiles.push(g);
    this.events.push({ type: 'throw', soldier: s, kind });
  }

  updateProjectiles(dt) {
    for (const g of this.projectiles) {
      g.fuse -= dt;
      g.vy -= 15 * dt;
      const len = Math.hypot(g.vx, g.vy, g.vz) * dt;
      if (len > 1e-5) {
        const d = { x: (g.vx * dt) / len, y: (g.vy * dt) / len, z: (g.vz * dt) / len };
        const hit = this.world.raycast(g.x, g.y - 0.07, g.z, d.x, d.y, d.z, len + 0.08);
        if (hit) {
          const t = Math.max(0, hit.t - 0.08);
          g.x += d.x * t;
          g.y += d.y * t;
          g.z += d.z * t;
          const speed = Math.hypot(g.vx, g.vy, g.vz);
          if (speed > 3) this.events.push({ type: 'bounce', at: { x: g.x, y: g.y, z: g.z } });
          if (hit.terrain) {
            // Bounce off the slope: reverse part of the speed into it.
            const into = g.vx * hit.nx + g.vy * hit.ny + g.vz * hit.nz;
            const back = into * (Math.abs(into) < 2 ? 1 : 1.4);
            g.vx = (g.vx - hit.nx * back) * 0.74;
            g.vy = (g.vy - hit.ny * back) * 0.74;
            g.vz = (g.vz - hit.nz * back) * 0.74;
          } else {
            if (hit.nx) g.vx *= -0.4;
            else g.vx *= 0.72;
            if (hit.ny) g.vy = Math.abs(g.vy) < 2 ? 0 : g.vy * -0.4;
            else g.vy *= 0.72;
            if (hit.nz) g.vz *= -0.4;
            else g.vz *= 0.72;
          }
        } else {
          g.x += g.vx * dt;
          g.y += g.vy * dt;
          g.z += g.vz * dt;
        }
        const floor = this.world.groundAt(g.x, g.z) + 0.08;
        if (g.y < floor) {
          g.y = floor;
          g.vy = Math.abs(g.vy) * 0.3;
        }
      }
      if (g.fuse <= 0) this.detonate(g);
    }
    this.projectiles = this.projectiles.filter((g) => g.fuse > 0);
  }

  detonate(g) {
    const at = { x: g.x, y: g.y + 0.1, z: g.z };
    if (g.kind === 'frag') {
      this.explode(at, g.owner, GRENADE.radius, GRENADE.damage, 'frag');
    } else if (g.kind === 'smoke') {
      const spec = TACTICALS.smoke;
      this.smokes.push({ id: g.id, x: at.x, y: at.y + 0.9, z: at.z, radius: spec.radius, duration: spec.duration, t: 0 });
      this.events.push({ type: 'smoke', at });
    } else {
      this.events.push({ type: 'flash', at });
      for (const s of this.soldiers) {
        if (!s.alive || s.air) continue;
        if (s.team === g.owner.team && s !== g.owner) continue;
        const eye = s.eye();
        const d = dist3(at, eye);
        if (d > TACTICALS.flash.radius || !this.canSee(eye, at)) continue;
        const look = dirFromAngles(s.yaw, s.pitch);
        const facing = (look.x * (at.x - eye.x) + look.y * (at.y - eye.y) + look.z * (at.z - eye.z)) / (d || 1);
        const power = (facing > 0.3 ? 3.2 : facing > -0.3 ? 1.6 : 0.6) * (1 - (d / TACTICALS.flash.radius) * 0.6);
        s.blind = Math.max(s.blind, power);
        this.events.push({ type: 'blinded', soldier: s, time: power, by: g.owner });
      }
    }
  }

  explode(at, owner, radius, damage, weapon) {
    this.events.push({ type: 'explosion', at, radius });
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      if (s.team === owner.team && s !== owner) continue;
      const c = s.chest();
      const d = dist3(at, c);
      if (d > radius) continue;
      if (!this.world.lineOfSight(at, c) && !this.world.lineOfSight(at, s.eye())) continue;
      let amount = damage * (1 - Math.pow(d / radius, 1.6));
      if (s.perk === 'flak') amount *= 0.5;
      if (s === owner) amount *= 0.6;
      this.damage(s, amount, owner, { weapon, from: at, dist: dist3(owner.pos, s.pos), at: c });
    }
  }

  end(winner) {
    if (this.over) return;
    this.over = true;
    this.winner = winner;
    this.events.push({ type: 'matchEnd', winner });
  }
}
