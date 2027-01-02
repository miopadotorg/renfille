// The worker's half of the planner: holds its own copy of the level and answers
// batches of sight and route questions. `post` sends a reply back.
import { loadLevel } from './match.js';
import { partInSight, exposure, laneCost, LOOK, SEEN, PARTS } from './sense.js';

export function serve(post) {
  let level = null;
  let token = 0;
  return (msg) => {
    if (msg.type === 'level') {
      token = msg.token;
      level = loadLevel(msg.mapId, msg.mapSeed);
      post({ type: 'ready', token });
      return;
    }
    if (msg.type !== 'work' || msg.token !== token) return;
    const { looks, smokes } = msg;
    const seen = new Float32Array((looks.length / LOOK) * SEEN);
    for (let i = 0, o = 0; i < looks.length; i += LOOK, o += SEEN) {
      const eye = { x: looks[i + 2], y: looks[i + 3], z: looks[i + 4] };
      const pos = { x: looks[i + 5], y: looks[i + 6], z: looks[i + 7] };
      const height = looks[i + 8];
      const part = partInSight(level.world, smokes, eye, pos, height);
      seen[o] = looks[i];
      seen[o + 1] = looks[i + 1];
      seen[o + 2] = PARTS.indexOf(part);
      seen[o + 3] = part ? exposure(level.world, eye, pos, height, part) : 0;
    }
    const paths = msg.paths.map(({ bot, seq, from, to, lane }) => {
      const path = level.nav.findPath(from, to, laneCost(lane));
      return { bot, seq, path: path && path.map(({ x, y, z }) => ({ x, y, z })) };
    });
    post({ type: 'done', token, batch: msg.batch, seen, paths }, [seen.buffer]);
  };
}
