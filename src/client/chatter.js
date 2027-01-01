// Short radio calls from the two squad bots, built from match events.
import { wrapAngle } from '../core/math.js';

const pick = (list) => list[Math.floor(Math.random() * list.length)];

function bearing(me, yaw, target) {
  const rel = wrapAngle(Math.atan2(-(target.x - me.x), -(target.z - me.z)) - yaw);
  if (Math.abs(rel) < 0.8) return 'ahead of you';
  if (Math.abs(rel) > 2.35) return 'behind you';
  return rel > 0 ? 'on your left' : 'on your right';
}

export class Chatter {
  constructor() {
    this.reset();
  }

  reset() {
    this.next = 0;
    this.each = new Map();
  }

  // Returns {name, text} or null.
  hear(e, match, me, yaw) {
    const who = e.soldier || e.killer || e.victim;
    const ally = (s) => s && s !== me && s.team === me.team && s.alive;
    let speaker = null;
    let text = null;
    let chance = 1;
    if (e.type === 'contact' && ally(e.soldier)) {
      speaker = e.soldier;
      text = me.alive ? `Contact ${bearing(me.pos, yaw, e.enemy.pos)}!` : pick(['Contact!', 'I see one!']);
      chance = 0.7;
    } else if (e.type === 'kill' && ally(e.killer)) {
      speaker = e.killer;
      text = pick(['Enemy down.', 'Got one.', 'Target dropped.', 'Clear.']);
      chance = 0.55;
    } else if (e.type === 'kill' && e.victim !== me && e.victim.team === me.team) {
      speaker = match.soldiers.find(ally);
      text = `${e.victim.name} is down!`;
      chance = 0.5;
    } else if (e.type === 'reload' && ally(who) && match.time - who.lastShot < 1.5) {
      speaker = who;
      text = pick(['Reloading!', 'Cover me, reloading.', 'Swapping mags.']);
      chance = 0.45;
    } else if (e.type === 'pin' && ally(who)) {
      speaker = who;
      text = e.kind === 'frag' ? 'Frag out!' : e.kind === 'smoke' ? 'Smoke out.' : 'Flash out!';
    } else if (e.type === 'hit' && ally(e.victim) && e.victim.hp < 40) {
      speaker = e.victim;
      text = pick(["I'm hit!", 'Taking fire!', 'Need a hand here!']);
      chance = 0.6;
    } else if (e.type === 'capture' && e.team === me.team && e.zone.name !== 'H') {
      speaker = match.soldiers.find((s) => ally(s) && Math.hypot(s.pos.x - e.zone.x, s.pos.z - e.zone.z) <= e.zone.r + 0.5);
      text = `${e.zone.name} is ours.`;
    }
    if (!speaker || !text || Math.random() > chance) return null;
    if (match.time < this.next && this.next - match.time < 10) return null;
    if (match.time - (this.each.get(speaker.id) ?? -10) < 5) return null;
    this.next = match.time + 1.8;
    this.each.set(speaker.id, match.time);
    return { name: speaker.name, text };
  }
}
