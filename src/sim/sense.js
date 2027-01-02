// What an eye can see of a soldier. Pure functions of the level and the smoke,
// so that they give the same answers on the main thread and on a worker.
import { STAND_H } from './soldier.js';

// What of a soldier can show: height as a share of their own, metres to the
// side, and how much seeing it gives away. Adds up to 1.
const BODY = [[0.9, 0, 0.2], [0.68, 0, 0.25], [0.72, 0.2, 0.15], [0.72, -0.2, 0.15], [0.48, 0, 0.15], [0.2, 0, 0.1]];

// How sight questions and their answers are packed for a worker thread.
export const LOOK = 9; // bot, enemy, eye x y z, enemy x y z, enemy height
export const SEEN = 4; // bot, enemy, part, share
export const PARTS = [null, 'chest', 'head'];

// Clear line of sight, including smoke clouds.
export function canSee(world, smokes, a, b) {
  for (const s of smokes) {
    const grown = s.radius * Math.min(1, s.t / 1.2);
    if (s.t > s.duration - 1) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const len2 = dx * dx + dy * dy + dz * dz || 1;
    const k = Math.max(0, Math.min(1, ((s.x - a.x) * dx + (s.y - a.y) * dy + (s.z - a.z) * dz) / len2));
    if (Math.hypot(a.x + dx * k - s.x, a.y + dy * k - s.y, a.z + dz * k - s.z) < grown * 0.9) return false;
  }
  return world.lineOfSight(a, b);
}

// Which part of a soldier standing at `pos` is in sight: 'chest', 'head' or null.
export function partInSight(world, smokes, eye, pos, height) {
  if (canSee(world, smokes, eye, { x: pos.x, y: pos.y + height * 0.68, z: pos.z })) return 'chest';
  if (canSee(world, smokes, eye, { x: pos.x, y: pos.y + height - 0.18, z: pos.z })) return 'head';
  return null;
}

// How plainly a soldier shows from `eye`, from 0 to 1: the share of the body in
// sight, less when it is framed by a window, a doorway or a crack rather than
// standing clear, and less again under a roof. `part` is the part already known to be in sight.
export function exposure(world, eye, pos, height = STAND_H, part) {
  const { x, y, z } = pos;
  const dx = x - eye.x;
  const dz = z - eye.z;
  const d = Math.hypot(dx, dz) || 1;
  const sees = (up, side) => world.lineOfSight(eye, { x: x - (dz / d) * side, y: y + up, z: z + (dx / d) * side });
  let share = 0;
  for (const [up, side, weight] of BODY) if (sees(height * up, side)) share += weight;
  const beside = height * (part === 'head' ? 0.9 : 0.68);
  const clear = (sees(beside, 1.1) ? 1 : 0) + (sees(beside, -1.1) ? 1 : 0);
  // Indoors is dim to someone looking in from outside.
  const roofed = (p, up) => world.raycast(p.x, p.y + up, p.z, 0, 1, 0, 6) !== null;
  const dim = roofed(pos, height) && !roofed(eye, 0.2) ? 0.65 : 1;
  return Math.max(0.1, share) * (clear === 2 ? 1 : clear ? 0.75 : 0.35) * dim;
}

// Teammates favour different routes so the squad does not bunch up.
export const laneCost = (lane) => (n) => (lane && Math.abs(n.x - lane) < 4 ? -0.15 : 0);
