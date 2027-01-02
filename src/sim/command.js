// Who leads. Each side is split into up to three squads, each with a commander
// its soldiers stay with. A person commands one squad of their own side; bots
// command all the others.

// Commanders a side, when it has the soldiers for it.
export const SQUADS = 3;

// Between one follower's place and the next, in radians.
const TURN = 2.39996;

// A follower's own place round `at`, further out the bigger the squad is.
export function slot(match, s, at) {
  const k = Math.floor((s.id % match.teamSize) / match.command.squads);
  // A very large squad spreads wider, so its commander is not walled in.
  const r = 2 + (match.teamSize > 60 ? 3.5 : 2) * Math.sqrt(k);
  const a = k * TURN + s.squad * 2;
  return { x: at.x + Math.cos(a) * r, y: at.y, z: at.z + Math.sin(a) * r };
}

export class Command {
  constructor(match) {
    this.match = match;
    this.squads = Math.min(SQUADS, match.teamSize);
    // [team][squad]
    this.leader = [[], []];
    // The first of each side command, and the rest are dealt round the squads.
    for (const s of match.soldiers) s.squad = (s.id % match.teamSize) % this.squads;
  }

  // The commander of this soldier's squad.
  of(s) {
    return this.leader[s.team][s.squad];
  }

  leads(s) {
    return this.of(s) === s;
  }

  // A side's commanders, squad by squad.
  leaders(team) {
    return this.leader[team];
  }

  // Whether a person is among a side's commanders.
  person(team) {
    return this.leader[team].some((c) => !c.isBot);
  }

  squad(team, index) {
    return this.match.soldiers.filter((s) => s.team === team && s.squad === index);
  }

  // A new round: everyone is back, and so is whoever commanded at the start.
  reset() {
    const { soldiers, teamSize } = this.match;
    for (let team = 0; team < 2; team++) {
      for (let i = 0; i < this.squads; i++) this.leader[team][i] = soldiers[team * teamSize + i];
    }
  }

  appoint(s) {
    this.leader[s.team][s.squad] = s;
    this.rally(s);
    this.match.events.push({ type: 'commander', soldier: s });
  }

  // Someone has died. A commander keeps command for as long as they can come
  // back; in a mode with one life, one of their squad takes over.
  fallen(victim) {
    if (!this.leads(victim) || this.match.mode.respawn) return;
    const left = this.squad(victim.team, victim.squad).filter((s) => s.alive);
    if (left.length) this.appoint(left[this.match.rng.int(left.length)]);
  }

  // Has the bots of this soldier's squad think again at once about where to be.
  rally(s) {
    for (const b of this.match.bots) {
      if (b.soldier.team === s.team && b.soldier.squad === s.squad) b.objectiveT = 0;
    }
  }

  // Where a squad is to gather: on its commander, or where they are bound.
  anchor(s) {
    const c = this.of(s);
    if (c.alive) return c.air ? c.air.to : c.pos;
    // A commander who is down: the spot they chose, else where they fell.
    return c.pick || c.pos;
  }
}
