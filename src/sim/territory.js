// The zone war. Each side starts holding half the field. Every soldier claims
// the 5 m circle around them; ground both sides stand on is contested. Battle
// zones, dragged out by a commander or raised where the two sides meet, are
// fought over and won whole.
import { clamp } from '../core/math.js';

// Across, in metres: the patch of ground each soldier claims.
export const ZONE_DIAMETER = 5;
const REACH = ZONE_DIAMETER / 2;
// Seconds of holding the majority that wins a battle zone.
const TAKE = 8;
const BATTLE_TIME = 60;
// How close the two sides must be to count as meeting.
const MEET = 14;

const toSegment = (x, z, b) => {
  const dx = b.x1 - b.x0;
  const dz = b.z1 - b.z0;
  const len = dx * dx + dz * dz;
  const t = len ? clamp(((x - b.x0) * dx + (z - b.z0) * dz) / len, 0, 1) : 0;
  return Math.hypot(x - b.x0 - dx * t, z - b.z0 - dz * t);
};

export class Territory {
  constructor(match) {
    this.match = match;
    const map = match.map;
    this.halfW = map.halfW;
    this.halfD = map.halfD;
    this.cell = map.big ? 2.5 : 1.25;
    this.cols = Math.ceil((map.halfW * 2) / this.cell);
    this.rows = Math.ceil((map.halfD * 2) / this.cell);
    const size = this.cols * this.rows;
    this.owner = new Uint8Array(size);
    // Which teams stand on each cell right now, as bits.
    this.standing = new Uint8Array(size);
    this.stood = [];
    this.held = [0, 0];
    this.radius = clamp(map.halfW * 0.24, 6, 24);
    this.battles = [];
    this.nextId = 1;
    this.tickT = 0;
    this.autoWait = 6;
    // Seconds until each side's commander next drags a zone of their own accord.
    this.callWait = [18, 25];
    // Changes whenever the picture does, so the map knows to redraw.
    this.version = 1;

    const centre = (list) => list.reduce((a, p) => ({ x: a.x + p.x / list.length, z: a.z + p.z / list.length }), { x: 0, z: 0 });
    // On an arena the first few spawn points are the ones its maker chose. The
    // rest are added for big teams and must not tilt the line between the halves.
    const chosen = (list) => (map.big ? list : list.slice(0, 10));
    this.home = [centre(chosen(map.spawns[0])), centre(chosen(map.spawns[1]))];
    const [a, b] = this.home;
    for (let i = 0; i < size; i++) {
      const p = this.centreOf(i);
      const side = (p.x - (a.x + b.x) / 2) * (b.x - a.x) + (p.z - (a.z + b.z) / 2) * (b.z - a.z);
      // Dead on the middle line, alternate, so that the halves come out equal.
      const team = side < -1e-6 ? 0 : side > 1e-6 ? 1 : (i % this.cols) % 2;
      this.owner[i] = team;
      this.held[team]++;
    }
    this.start = this.share(0);
  }

  // How far ahead team 0 is on ground, from -1 to 1. Measured from the opening
  // split, which is not exactly even on every map.
  lead() {
    return (this.share(0) - this.start) * 2;
  }

  centreOf(i) {
    return {
      x: -this.halfW + ((i % this.cols) + 0.5) * this.cell,
      z: -this.halfD + (Math.floor(i / this.cols) + 0.5) * this.cell,
    };
  }

  index(x, z) {
    const c = clamp(Math.floor((x + this.halfW) / this.cell), 0, this.cols - 1);
    const r = clamp(Math.floor((z + this.halfD) / this.cell), 0, this.rows - 1);
    return r * this.cols + c;
  }

  // Share of the field a team holds, 0 to 1.
  share(team) {
    return this.held[team] / this.owner.length;
  }

  set(i, team) {
    const was = this.owner[i];
    if (was === team) return;
    this.held[was]--;
    this.held[team]++;
    this.owner[i] = team;
  }

  // Calls fn for every cell whose centre is inside the zone.
  eachCell(b, fn) {
    const c0 = Math.max(0, Math.floor((Math.min(b.x0, b.x1) - b.r + this.halfW) / this.cell));
    const c1 = Math.min(this.cols - 1, Math.floor((Math.max(b.x0, b.x1) + b.r + this.halfW) / this.cell));
    const r0 = Math.max(0, Math.floor((Math.min(b.z0, b.z1) - b.r + this.halfD) / this.cell));
    const r1 = Math.min(this.rows - 1, Math.floor((Math.max(b.z0, b.z1) + b.r + this.halfD) / this.cell));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const i = r * this.cols + c;
        const p = this.centreOf(i);
        if (toSegment(p.x, p.z, b) <= b.r) fn(i);
      }
    }
  }

  inside(b, x, z) {
    return toSegment(x, z, b) <= b.r;
  }

  // The zone a drag from one point to another would mark out.
  shape(from, to) {
    const edge = (v, half) => clamp(v, -half + 1, half - 1);
    const x1 = edge(to.x, this.halfW);
    const z1 = edge(to.z, this.halfD);
    let x0 = edge(from.x, this.halfW);
    let z0 = edge(from.z, this.halfD);
    // A long drag keeps its far end.
    const most = this.radius * 3;
    const len = Math.hypot(x0 - x1, z0 - z1);
    if (len > most) {
      x0 = x1 + ((x0 - x1) * most) / len;
      z0 = z1 + ((z0 - z1) * most) / len;
    }
    return { x0, z0, x1, z1, r: this.radius };
  }

  // A commander drags a zone into ground they do not hold. Returns it, or null
  // if all of that ground is theirs already.
  call(team, from, to) {
    const zone = this.shape(from, to);
    let foreign = 0;
    this.eachCell(zone, (i) => {
      if (this.owner[i] !== team) foreign++;
    });
    if (!foreign) return null;
    // Each side fights for one zone of its own, which replaces any spontaneous one.
    this.battles = this.battles.filter((b) => b.by !== team && b.by !== -1);
    this.callWait[team] = 25 + this.match.rng() * 20;
    // A person's newest order is the one their squad follows.
    if (this.match.command.person(team)) this.match.order = 'follow';
    return this.raise(team, zone);
  }

  raise(by, zone) {
    const battle = { ...zone, id: this.nextId++, by, progress: 0, left: BATTLE_TIME };
    this.battles.push(battle);
    this.version++;
    this.match.events.push({ type: 'battle', zone: battle, by });
    for (const bot of this.match.bots) bot.objectiveT = 0;
    return battle;
  }

  finish(battle, winner) {
    this.battles = this.battles.filter((b) => b !== battle);
    this.version++;
    if (winner >= 0) this.eachCell(battle, (i) => this.set(i, winner));
    this.match.events.push({ type: 'battleEnd', zone: battle, team: winner });
    for (const bot of this.match.bots) bot.objectiveT = 0;
    if (battle.by >= 0) this.callWait[battle.by] = 25 + this.match.rng() * 20;
    this.autoWait = 20;
  }

  reset() {
    this.battles.length = 0;
    this.version++;
  }

  update(dt) {
    this.tickT += dt;
    if (this.tickT < 0.2) return;
    const step = this.tickT;
    this.tickT = 0;
    this.claim();
    for (const battle of [...this.battles]) this.fight(battle, step);
    this.command(step);
    this.meet(step);
  }

  claim() {
    for (const i of this.stood) this.standing[i] = 0;
    this.stood.length = 0;
    const mark = (i, bit) => {
      if (!this.standing[i]) this.stood.push(i);
      this.standing[i] |= bit;
    };
    const span = Math.ceil(REACH / this.cell);
    for (const s of this.match.soldiers) {
      if (!s.alive || s.air) continue;
      const bit = 1 << s.team;
      const here = this.index(s.pos.x, s.pos.z);
      mark(here, bit);
      const c = here % this.cols;
      const r = Math.floor(here / this.cols);
      for (let y = Math.max(0, r - span); y <= Math.min(this.rows - 1, r + span); y++) {
        for (let x = Math.max(0, c - span); x <= Math.min(this.cols - 1, c + span); x++) {
          const i = y * this.cols + x;
          const p = this.centreOf(i);
          if (Math.hypot(p.x - s.pos.x, p.z - s.pos.z) <= REACH) mark(i, bit);
        }
      }
    }
    for (const i of this.stood) if (this.standing[i] !== 3) this.set(i, this.standing[i] - 1);
    this.version++;
  }

  // Soldiers of each team alive inside a zone.
  count(battle) {
    const n = [0, 0];
    for (const s of this.match.soldiers) if (s.alive && !s.air && this.inside(battle, s.pos.x, s.pos.z)) n[s.team]++;
    return n;
  }

  fight(battle, dt) {
    const n = this.count(battle);
    battle.count = n;
    // Progress runs from -1 (the enemy's) to 1 (team 0's).
    const lead = Math.sign(n[0] - n[1]);
    if (lead) battle.progress = clamp(battle.progress + (lead * dt) / TAKE, -1, 1);
    else battle.progress -= Math.sign(battle.progress) * Math.min(Math.abs(battle.progress), dt / (TAKE * 3));
    battle.left -= dt;
    if (Math.abs(battle.progress) >= 1) this.finish(battle, battle.progress > 0 ? 0 : 1);
    else if (battle.left <= 0) this.finish(battle, -1);
  }

  // A side commanded by bots drags zones of its own. Where a person is among the
  // commanders, dragging them is left to that person.
  command(dt) {
    for (let team = 0; team < 2; team++) {
      if (this.match.command.person(team)) continue;
      if (this.battles.some((b) => b.by === team)) continue;
      if ((this.callWait[team] -= dt) > 0) continue;
      this.callWait[team] = 10;
      const target = this.front(team);
      if (!target) continue;
      const home = this.home[team];
      const len = Math.hypot(home.x - target.x, home.z - target.z) || 1;
      const back = this.radius * 2;
      this.call(team, { x: target.x + ((home.x - target.x) * back) / len, z: target.z + ((home.z - target.z) * back) / len }, target);
    }
  }

  // A spot just over the line: held by the other side, next to ground `team` has.
  front(team) {
    const found = [];
    const { cols, rows, owner } = this;
    for (let i = 0; i < owner.length; i++) {
      if (owner[i] === team) continue;
      const c = i % cols;
      const r = Math.floor(i / cols);
      if ((c > 0 && owner[i - 1] === team) || (c < cols - 1 && owner[i + 1] === team)
        || (r > 0 && owner[i - cols] === team) || (r < rows - 1 && owner[i + cols] === team)) found.push(i);
    }
    if (!found.length) return null;
    const p = this.centreOf(found[this.match.rng.int(found.length)]);
    const home = this.home[1 - team];
    const len = Math.hypot(home.x - p.x, home.z - p.z) || 1;
    return { x: p.x + ((home.x - p.x) * this.radius * 0.6) / len, z: p.z + ((home.z - p.z) * this.radius * 0.6) / len };
  }

  // Where the two sides run into each other, the ground becomes a battle zone.
  meet(dt) {
    if (this.battles.length || (this.autoWait -= dt) > 0) return;
    this.autoWait = 1;
    const [ours, theirs] = this.match.crowd.up;
    const within = (list, p) => list.filter((o) => (o.pos.x - p.x) ** 2 + (o.pos.z - p.z) ** 2 < MEET * MEET);
    // In a very large battle a sample of places is enough.
    const step = this.match.thinned ? 5 : 1;
    const need = clamp(Math.round(this.match.teamSize / 10), 1, 4);
    let best = null;
    let most = need - 1;
    for (let i = 0; i < ours.length; i += step) {
      const foes = within(theirs, ours[i].pos);
      if (foes.length <= most) continue;
      const friends = within(ours, ours[i].pos);
      const heat = Math.min(foes.length, friends.length);
      if (heat > most) {
        most = heat;
        best = friends.concat(foes);
      }
    }
    if (!best) return;
    const x = best.reduce((a, s) => a + s.pos.x, 0) / best.length;
    const z = best.reduce((a, s) => a + s.pos.z, 0) / best.length;
    this.raise(-1, { x0: x, z0: z, x1: x, z1: z, r: this.radius });
  }

  // Where this bot should head to join a battle, or null. With `own`, only a
  // zone its side dragged counts.
  goalFor(bot, own = false) {
    if (!this.battles.length) return null;
    const s = bot.soldier;
    const battle = this.battles.find((b) => b.by === s.team) || (own ? null : this.battles[0]);
    if (!battle) return null;
    if (bot.post?.id !== battle.id) {
      // A place of their own inside it, so that the team does not pile up.
      const along = (s.id * 0.618) % 1;
      const turn = s.id * 2.4;
      const out = Math.sqrt((s.id * 0.377) % 1) * battle.r * 0.75;
      const p = {
        x: battle.x0 + (battle.x1 - battle.x0) * (0.4 + along * 0.6) + Math.cos(turn) * out,
        z: battle.z0 + (battle.z1 - battle.z0) * (0.4 + along * 0.6) + Math.sin(turn) * out,
      };
      const node = this.match.nav.nearest({ ...p, y: this.match.world.groundAt(p.x, p.z) }, 8);
      bot.post = { id: battle.id, x: node ? node.x : p.x, y: node ? node.y : 0, z: node ? node.z : p.z, r: 3, kind: 'battle' };
    }
    return bot.post;
  }
}
