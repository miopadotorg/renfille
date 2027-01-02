// Headless bot-vs-bot matches for balance and sanity checks.
//   node tools/sim.mjs [map] [mode] [difficulty] [matches]
import { Match } from '../src/sim/match.js';
import { MAPS } from '../src/sim/maps/index.js';
import { MODES } from '../src/sim/modes.js';

const [mapArg = 'all', modeArg = 'all', diff = 'regular', runs = '1'] = process.argv.slice(2);
const maps = mapArg === 'all' ? Object.keys(MAPS) : [mapArg];
const modes = modeArg === 'all' ? MODES.map((m) => m.id) : [modeArg];

export function run(mapId, modeId, difficulty, seed, maxTime = 900, extra = {}) {
  const match = new Match({ mapId, modeId, difficulty, seed, human: false, mapSeed: seed, ...extra });
  const stats = {
    kills: 0, shots: 0, hits: 0, grenades: 0, captures: 0, weapons: {}, stuck: 0,
    travelled: [0, 0, 0, 0, 0, 0], teamKills: [0, 0], spawnDeaths: 0,
  };
  const last = match.soldiers.map((s) => ({ ...s.pos }));
  const window = match.soldiers.map((s) => ({ ...s.pos, t: 0 }));
  const dt = 1 / 60;
  let ticks = 0;
  const started = Date.now();
  while (!match.over && match.time < maxTime) {
    match.step(dt);
    ticks++;
    for (const e of match.takeEvents()) {
      if (e.type === 'shot') {
        stats.shots++;
        if (e.ends.some((x) => x.flesh)) stats.hits++;
      } else if (e.type === 'kill') {
        stats.kills++;
        stats.weapons[e.weapon] = (stats.weapons[e.weapon] || 0) + 1;
        if (e.killer) stats.teamKills[e.killer.team]++;
      } else if (e.type === 'throw') stats.grenades++;
      else if (e.type === 'capture') stats.captures++;
    }
    for (const s of match.soldiers) {
      const p = s.pos;
      if (![p.x, p.y, p.z, s.yaw, s.pitch].every(Number.isFinite)) throw new Error('NaN state for soldier ' + s.id);
      if (Math.abs(p.x) > match.map.halfW || Math.abs(p.z) > match.map.halfD || p.y < -0.5 || p.y > match.world.groundAt(p.x, p.z) + 12)
        throw new Error(`soldier ${s.id} left the map: ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)}`);
      if (s.alive) stats.travelled[s.id] += Math.min(1, Math.hypot(p.x - last[s.id].x, p.z - last[s.id].z));
      last[s.id] = { ...p };
      const w = window[s.id];
      if (!s.alive || match.freeze > 0 || match.mode.between > 0) Object.assign(w, p, { t: 0 });
      else if ((w.t += dt) > 12) {
        // Standing inside an objective or watching an angle is fine; not moving at all is not.
        if (Math.hypot(p.x - w.x, p.z - w.z) < 0.25) {
          stats.stuck++;
          if (process.env.STUCK) console.log('stuck', s.id, p.x.toFixed(1), p.y.toFixed(1), p.z.toFixed(1), match.bots[s.id]?.goal);
        }
        Object.assign(w, p, { t: 0 });
      }
    }
  }
  stats.time = match.time;
  stats.score = match.mode.score;
  stats.winner = match.winner;
  stats.over = match.over;
  stats.msPerTick = (Date.now() - started) / ticks;
  return stats;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const map of maps) {
    for (const mode of modes) {
      for (let i = 0; i < Number(runs); i++) {
        const r = run(map, mode, diff, 11 + i * 97);
        console.log(
          `${map.padEnd(10)} ${mode.padEnd(4)} score ${r.score.join('-')} over=${r.over} t=${r.time.toFixed(0)}s kills=${r.kills} ` +
            `acc=${((100 * r.hits) / Math.max(1, r.shots)).toFixed(0)}% nades=${r.grenades} caps=${r.captures} stuck=${r.stuck} ` +
            `move=${Math.min(...r.travelled).toFixed(0)}..${Math.max(...r.travelled).toFixed(0)}m ${r.msPerTick.toFixed(2)}ms/tick ${JSON.stringify(r.weapons)}`,
        );
      }
    }
  }
}
