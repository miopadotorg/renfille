// Shares the bots' costly questions, what they can see and which way to walk,
// among worker threads. Answers arrive a frame or so later, which is well inside
// a bot's reaction time. If the workers are missing or stop answering, the match
// goes back to working everything out itself.
import { SEEN, PARTS } from './sense.js';

export const THREADS = 4;
// Seconds of match time.
const STALE = 0.5;
const GIVE_UP = 2;

export class Planner {
  // `ports` are workers: anything with postMessage and an onmessage to set.
  constructor(ports) {
    this.ports = ports;
    this.token = 0;
    this.match = null;
    this.dead = !ports.length;
    ports.forEach((port, i) => {
      port.onmessage = (e) => this.receive(i, e.data);
      port.onerror = (e) => {
        e?.preventDefault?.();
        this.fail();
      };
    });
  }

  // Points the workers at a new match. It uses them once all have its level.
  use(match) {
    if (this.match) this.match.senses = null;
    this.match = match;
    this.token++;
    if (this.dead) return;
    this.ready = new Set();
    this.seen = new Map();
    this.queue = this.ports.map(() => ({ looks: [], paths: [] }));
    this.waiting = new Map(); // batch -> match time sent
    this.batch = 0;
    const { mapId, mapSeed } = match.opts;
    for (const port of this.ports) port.postMessage({ type: 'level', token: this.token, mapId, mapSeed });
  }

  fail() {
    this.dead = true;
    if (this.match) {
      this.match.senses = null;
      for (const b of this.match.bots) b.waiting = false;
    }
  }

  // The last answer about what this bot sees of that enemy, or undefined if
  // there is none yet. Asks again either way.
  look(bot, enemy, eye) {
    const s = bot.soldier;
    const p = enemy.pos;
    this.queue[s.id % this.ports.length].looks.push(s.id, enemy.id, eye.x, eye.y, eye.z, p.x, p.y, p.z, enemy.height);
    const a = this.seen.get(s.id * 4096 + enemy.id);
    return a && this.match.time - a.at <= STALE ? a : undefined;
  }

  // Asks for a route. It is handed to the bot when it arrives.
  path(bot, from, to, lane) {
    const id = bot.soldier.id;
    bot.waiting = true;
    this.queue[id % this.ports.length].paths.push({
      bot: id, seq: ++bot.pathSeq, lane,
      from: { x: from.x, y: from.y, z: from.z }, to: { x: to.x, y: to.y, z: to.z },
    });
  }

  // Sends what the last step asked.
  flush() {
    const { match } = this;
    const oldest = this.waiting.values().next().value;
    if (oldest !== undefined && match.time - oldest > GIVE_UP) return this.fail();
    let smokes = null;
    this.queue.forEach((q, i) => {
      if (!q.looks.length && !q.paths.length) return;
      smokes ||= match.smokes.map(({ x, y, z, radius, t, duration }) => ({ x, y, z, radius, t, duration }));
      const looks = Float64Array.from(q.looks);
      this.waiting.set(++this.batch, match.time);
      this.ports[i].postMessage({ type: 'work', token: this.token, batch: this.batch, smokes, looks, paths: q.paths }, [looks.buffer]);
      q.looks.length = 0;
      q.paths = [];
    });
  }

  receive(port, msg) {
    if (msg.token !== this.token || this.dead) return;
    if (msg.type === 'ready') {
      this.ready.add(port);
      if (this.ready.size === this.ports.length) this.match.senses = this;
      return;
    }
    this.waiting.delete(msg.batch);
    const { seen } = msg;
    for (let i = 0; i < seen.length; i += SEEN) {
      this.seen.set(seen[i] * 4096 + seen[i + 1], { part: PARTS[seen[i + 2]], share: seen[i + 3], at: this.match.time });
    }
    for (const { bot, seq, path } of msg.paths) {
      const brain = this.match.soldiers[bot]?.brain;
      if (!brain || brain.pathSeq !== seq) continue;
      brain.waiting = false;
      brain.path = path;
      brain.pathIdx = 1;
    }
  }
}
