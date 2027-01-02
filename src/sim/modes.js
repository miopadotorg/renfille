// Match rules. Each mode owns its score and tells bots where to go.
import { dist2D } from '../core/math.js';

export const MODES = [
  { id: 'tdm', name: 'Team Deathmatch', desc: 'Kills and held ground score. The target grows with team size.', limit: 40, time: 540 },
  { id: 'dom', name: 'Domination', desc: 'Hold flags A, B and C. Ground scores too. First to 200.', limit: 200, time: 600 },
  { id: 'hill', name: 'Hotzone', desc: 'Hold the moving zone. Ground scores too. First to 120.', limit: 120, time: 480 },
  { id: 'elim', name: 'Last Squad', desc: 'One life per round. Ground wins a timeout. First to 5 rounds.', limit: 5, time: 90 },
];

// Ground points: the side holding more of the field earns this share of the
// score target each second, times its lead (1 would be the whole field to none).
// At 60% against 40% that is about half the target in five minutes.
const GROUND_RATE = 0.008;
const GROUND_EVERY = 10;

const inside = (s, z) => s.alive && !s.air && dist2D(s.pos, z) <= z.r && s.pos.y - z.y > -0.6 && s.pos.y - z.y < 1.6;

function presence(match, zone) {
  const n = [0, 0];
  for (const s of match.soldiers) if (inside(s, zone)) n[s.team]++;
  return n;
}

// Shared capture logic for flags and the overtime zone.
function capture(match, zone, dt, seconds) {
  const n = presence(match, zone);
  zone.contested = n[0] > 0 && n[1] > 0;
  if (zone.contested) return;
  const team = n[0] ? 0 : n[1] ? 1 : -1;
  if (team < 0 || team === zone.owner) {
    zone.cap = Math.max(0, zone.cap - dt / (seconds * 1.5));
    return;
  }
  // Past three on the point, extra bodies stop helping.
  const rate = (dt / seconds) * (1 + 0.5 * (Math.min(3, n[team]) - 1));
  if (zone.capTeam !== team && zone.cap > 0) {
    zone.cap -= rate;
    return;
  }
  zone.capTeam = team;
  zone.cap += rate;
  if (zone.cap >= 1) {
    zone.cap = 0;
    zone.owner = team;
    match.events.push({ type: 'capture', team, zone });
    for (const s of match.soldiers) if (inside(s, zone) && s.team === team) match.award(s, 150, 'Captured ' + zone.name);
  }
}

const newZone = (z) => ({ ...z, owner: -1, cap: 0, capTeam: -1, contested: false });

class Mode {
  constructor(match, def) {
    this.match = match;
    this.def = def;
    this.limit = def.limit;
    this.score = [0, 0];
    this.time = def.time * (match.map.timeScale || 1);
    this.timeLeft = this.time;
    this.zones = [];
    this.respawn = true;
    // How much of each score came from holding ground.
    this.ground = [0, 0];
    this.groundOwed = [0, 0];
    this.groundT = 0;
  }

  scoreGround(dt) {
    this.groundT += dt;
    if (this.groundT < GROUND_EVERY) return;
    const lead = this.match.territory.lead();
    const team = lead > 0 ? 0 : 1;
    // Fractions are carried over, so small matches are not rounded to nothing.
    this.groundOwed[team] += this.limit * Math.abs(lead) * GROUND_RATE * this.groundT;
    this.groundT = 0;
    const points = Math.floor(this.groundOwed[team]);
    if (!points) return;
    this.groundOwed[team] -= points;
    this.ground[team] += points;
    this.score[team] += points;
    this.match.events.push({ type: 'ground', team, points });
  }

  update(dt) {
    this.timeLeft -= dt;
    this.tick(dt);
    this.scoreGround(dt);
    const lead = this.score[0] === this.score[1] ? -1 : this.score[0] > this.score[1] ? 0 : 1;
    if (this.score[0] >= this.limit || this.score[1] >= this.limit) this.match.end(lead);
    else if (this.timeLeft <= 0) this.match.end(lead);
  }

  tick() {}
  onKill() {}
  objective() {
    return null;
  }
}

class Tdm extends Mode {
  onKill(killer, victim) {
    this.score[1 - victim.team]++;
  }
}

class Domination extends Mode {
  constructor(match, def) {
    super(match, def);
    this.zones = match.map.zones.map(newZone);
    this.pointT = 0;
  }

  tick(dt) {
    for (const z of this.zones) capture(this.match, z, dt, 6);
    this.pointT += dt;
    while (this.pointT >= 1.5) {
      this.pointT -= 1.5;
      for (const z of this.zones) if (z.owner >= 0) this.score[z.owner]++;
    }
  }

  objective(bot) {
    const team = bot.soldier.team;
    const me = bot.soldier.pos;
    let best = null;
    let bestScore = -Infinity;
    for (const z of this.zones) {
      let s = -dist2D(me, z) * 0.5;
      if (z.owner !== team) s += 22;
      else if (z.contested || z.cap > 0) s += 30;
      if (z.name === 'B') s += 4;
      // Spread out: penalise flags other squad members already chose.
      for (const other of this.match.bots) {
        if (other !== bot && other.soldier.team === team && other.goalZone === z.name) s -= 11;
      }
      if (bot.goalZone === z.name) s += 6;
      if (s > bestScore) {
        bestScore = s;
        best = z;
      }
    }
    return best && { x: best.x, y: best.y, z: best.z, r: best.r * 0.75, zone: best.name, kind: 'capture' };
  }
}

class Hotzone extends Mode {
  constructor(match, def) {
    super(match, def);
    this.index = 0;
    this.rotateT = 50;
    this.pointT = 0;
    this.zones = [this.make(0)];
  }

  make(i) {
    const h = this.match.map.hills[i % this.match.map.hills.length];
    return { ...newZone(h), name: 'H' };
  }

  tick(dt) {
    this.rotateT -= dt;
    if (this.rotateT <= 0) {
      this.index++;
      this.rotateT = 50;
      this.zones = [this.make(this.index)];
      this.match.events.push({ type: 'hillMoved', zone: this.zones[0] });
    }
    const z = this.zones[0];
    const n = presence(this.match, z);
    z.contested = n[0] > 0 && n[1] > 0;
    const holder = z.contested ? -1 : n[0] ? 0 : n[1] ? 1 : -1;
    if (holder >= 0 && holder !== z.owner) this.match.events.push({ type: 'capture', team: holder, zone: z });
    z.owner = holder;
    if (holder < 0) return;
    this.pointT += dt;
    while (this.pointT >= 1) {
      this.pointT -= 1;
      this.score[holder]++;
      for (const s of this.match.soldiers) if (s.team === holder && inside(s, z)) this.match.award(s, 15);
    }
  }

  objective() {
    const z = this.zones[0];
    return { x: z.x, y: z.y, z: z.z, r: z.r * 0.8, zone: 'H', kind: 'capture' };
  }
}

class Elimination extends Mode {
  constructor(match, def) {
    super(match, def);
    this.respawn = false;
    this.round = 1;
    this.overtime = false;
    this.between = 0;
  }

  update(dt) {
    const match = this.match;
    if (this.between > 0) {
      this.between -= dt;
      if (this.between <= 0) {
        if (this.score[0] >= this.limit) match.end(0);
        else if (this.score[1] >= this.limit) match.end(1);
        else this.nextRound();
      }
      return;
    }
    this.timeLeft -= dt;
    const alive = [0, 0];
    const hp = [0, 0];
    for (const s of match.soldiers) {
      if (!s.alive) continue;
      alive[s.team]++;
      hp[s.team] += s.hp;
    }
    if (!alive[0] || !alive[1]) return this.finishRound(alive[0] ? 0 : alive[1] ? 1 : -1);
    if (this.timeLeft <= 0) {
      if (!this.overtime) {
        this.overtime = true;
        this.timeLeft = 30;
        const b = match.map.zones.find((z) => z.name === 'B');
        this.zones = [{ ...newZone(b), name: 'B' }];
        match.events.push({ type: 'overtime' });
      } else {
        // Out of time: the side holding more ground takes the round.
        const held = match.territory.lead();
        if (Math.abs(held) >= 0.02) return this.finishRound(held > 0 ? 0 : 1);
        const a = alive[0] * 1000 + hp[0];
        const b = alive[1] * 1000 + hp[1];
        return this.finishRound(a === b ? -1 : a > b ? 0 : 1);
      }
    }
    if (this.overtime) {
      capture(match, this.zones[0], dt, 4);
      if (this.zones[0].owner >= 0) this.finishRound(this.zones[0].owner);
    }
  }

  finishRound(winner) {
    if (winner >= 0) this.score[winner]++;
    this.between = 4.5;
    this.match.events.push({ type: 'roundEnd', winner, round: this.round });
  }

  nextRound() {
    this.round++;
    this.overtime = false;
    this.zones = [];
    this.timeLeft = this.time;
    this.match.startRound();
  }

  objective(bot) {
    if (this.overtime) {
      const z = this.zones[0];
      return { x: z.x, y: z.y, z: z.z, r: z.r * 0.7, zone: 'B', kind: 'capture' };
    }
    // Push as a loose squad through shared waypoints.
    const team = bot.soldier.team;
    this.rally ||= [null, null];
    const r = this.rally[team];
    const now = this.match.time;
    const big = this.match.map.big;
    if (!r || r.round !== this.round || now > r.until || dist2D(bot.soldier.pos, r.point) < (big ? 8 : 2.5)) {
      // On a big map the squads head for the middle, or they would never meet.
      const spots = this.match.map.core || this.match.map.hotspots;
      const point = spots[this.match.rng.int(spots.length)];
      this.rally[team] = { point, round: this.round, until: now + (big ? 30 : 14) };
    }
    const p = this.rally[team].point;
    return { x: p.x, y: p.y, z: p.z, r: 2.5, kind: 'patrol' };
  }
}

const CLASSES = { tdm: Tdm, dom: Domination, hill: Hotzone, elim: Elimination };

// Team Deathmatch is scored in kills, so its target grows with the squads.
export function scoreLimit(def, teamSize) {
  return def.id === 'tdm' ? Math.max(15, Math.round((def.limit * teamSize) / 15) * 5) : def.limit;
}

export function createMode(match, id, limit) {
  const def = MODES.find((m) => m.id === id) || MODES[0];
  const mode = new CLASSES[def.id](match, def);
  mode.limit = limit || scoreLimit(def, match.teamSize);
  return mode;
}
