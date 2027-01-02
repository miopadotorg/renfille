// Who leads. Each side has one commander and everyone else stays with them: a
// person commands their own side, and the other side picks one of its bots.

// Between one follower's place and the next, in radians.
const TURN = 2.39996;

// A follower's own place round `at`, further out the bigger the squad is.
export function slot(match, s, at) {
  const k = s.id % match.teamSize;
  const r = 2 + 2 * Math.sqrt(k);
  return { x: at.x + Math.cos(k * TURN) * r, y: at.y, z: at.z + Math.sin(k * TURN) * r };
}

export class Command {
  constructor(match) {
    this.match = match;
    this.leader = [null, null];
  }

  of(team) {
    return this.leader[team];
  }

  // A new round: a person takes their side back, and a side of bots keeps the
  // commander it has.
  reset() {
    const { match } = this;
    for (let team = 0; team < 2; team++) {
      if (match.player?.team === team) this.leader[team] = match.player;
      else this.leader[team] ||= this.choose(team);
    }
  }

  // One of the side's bots, among those still standing.
  choose(team) {
    const bots = this.match.soldiers.filter((s) => s.team === team && s.isBot && s.alive !== false);
    return bots.length ? bots[this.match.rng.int(bots.length)] : null;
  }

  appoint(s) {
    this.leader[s.team] = s;
    this.rally(s.team);
    this.match.events.push({ type: 'commander', soldier: s });
  }

  // Someone has died. A commander keeps command for as long as they can come
  // back; in a mode with one life, someone still standing takes over.
  fallen(victim) {
    if (victim !== this.leader[victim.team] || this.match.mode.respawn) return;
    const next = this.choose(victim.team);
    if (next) this.appoint(next);
  }

  // Has the side's bots think again at once about where to be.
  rally(team) {
    for (const b of this.match.bots) if (b.soldier.team === team) b.objectiveT = 0;
  }

  // Where the side is to gather: on its commander, or where they are bound.
  anchor(team) {
    const c = this.leader[team];
    if (!c) return null;
    if (c.alive) return c.air ? c.air.to : c.pos;
    // A commander who is down: the spot they chose, else where they fell.
    return c.pick || c.pos;
  }
}
