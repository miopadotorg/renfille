// Dropping in. A plane crosses the field and everyone jumps from it towards the
// spot they chose, freefalls and then comes down on a parachute. While in the
// air a soldier cannot be hit, cannot shoot and holds no ground.
import { clamp } from '../core/math.js';

// Seconds to choose at the start of a round, and what is left once you have.
export const PLAN_TIME = 15;
export const READY_TIME = 2;
// How long after respawning is due that a person may still be choosing.
export const WAIT_TIME = 12;
// Seconds the plane takes to cross the field.
const CROSS = 3;
const ALTITUDE = 42;
// Parachute height and rate of sinking. Coming back is quicker than arriving.
const ARRIVE = { height: 15, sink: 6.5 };
const RETURN = { height: 10, sink: 8 };

// The run the plane makes: across the line between the two sides, so that
// neither has a head start. `at` is set to the moment it reaches the field.
export function flightPath(match) {
  const [a, b] = match.territory.home;
  const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const way = match.rng.chance(0.5) ? 1 : -1;
  const dx = (-(b.z - a.z) / len) * way;
  const dz = ((b.x - a.x) / len) * way;
  const reach = Math.max(match.map.halfW, match.map.halfD) * 1.15;
  let top = 0;
  for (let x = -1; x <= 1; x += 0.25) {
    for (let z = -1; z <= 1; z += 0.25) top = Math.max(top, match.world.groundAt(x * match.map.halfW, z * match.map.halfD));
  }
  return { x: -dx * reach, z: -dz * reach, dx, dz, y: top + ALTITUDE, length: reach * 2, speed: (reach * 2) / CROSS, at: 0 };
}

// Nothing overhead to fall through.
export const openSky = (match, p) => !match.world.raycast(p.x, p.y + 0.4, p.z, 0, 1, 0, 60);

// The nearest place to (x, z) where someone can stand under the open sky.
export function landingSpot(match, x, z) {
  const { halfW, halfD } = match.map;
  x = clamp(x, -halfW + 1, halfW - 1);
  z = clamp(z, -halfD + 1, halfD - 1);
  const y = match.world.groundAt(x, z);
  const first = match.nav.nearest({ x, y, z }, 14);
  if (first && openSky(match, first)) return { x: first.x, y: first.y, z: first.z };
  for (const r of [2, 4, 7, 11, 16, 24]) {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const n = match.nav.nearest({ x: x + Math.cos(a) * r, y, z: z + Math.sin(a) * r }, 3);
      if (n && openSky(match, n)) return { x: n.x, y: n.y, z: n.z };
    }
  }
  const p = first || match.map.spawns[0][0];
  return { x: p.x, y: p.y, z: p.z };
}

// Where a bot jumps to: its own side of the field, or by a squadmate or an
// objective, further forward for the ones that like to push, away from enemies
// already on the ground and not on top of each other.
export function chooseSpot(match, s) {
  const { rng, territory, map, nav } = match;
  const home = territory.home[s.team];
  const away = territory.home[1 - s.team];
  const ax = away.x - home.x;
  const az = away.z - home.z;
  const span = ax * ax + az * az || 1;
  const want = [0.42, 0.3, 0.16][s.brain?.role ?? 1];
  const planning = match.freeze > 0;
  const mates = [];
  const foes = [];
  for (const o of match.soldiers) {
    if (o === s || !o.alive) continue;
    if (o.team === s.team) {
      // Where a mate is, or is heading.
      if (o.air) mates.push(o.air.to);
      else if (!planning) mates.push(o.pos);
    } else if (!planning && !o.air) foes.push(o.pos);
  }
  const places = match.mode.zones.length ? match.mode.zones : map.core || map.hotspots || [];
  let best = null;
  let most = -Infinity;
  for (let i = 0; i < 14; i++) {
    const kind = rng();
    let p;
    if (kind < 0.3 && !planning && mates.length) p = mates[rng.int(mates.length)];
    else if (kind < 0.5 && places.length) p = places[rng.int(places.length)];
    else {
      const f = rng() * 0.5;
      const side = rng() - 0.5;
      p = { x: home.x + ax * f - (az / Math.sqrt(span)) * side * map.halfW * 1.6, z: home.z + az * f + (ax / Math.sqrt(span)) * side * map.halfD * 1.6 };
    }
    const x = clamp(p.x + rng.range(-7, 7), -map.halfW + 1, map.halfW - 1);
    const z = clamp(p.z + rng.range(-7, 7), -map.halfD + 1, map.halfD - 1);
    const n = nav.nearest({ x, y: match.world.groundAt(x, z), z }, 6);
    if (!n || !openSky(match, n)) continue;
    const forward = ((n.x - home.x) * ax + (n.z - home.z) * az) / span;
    let value = rng() * 18 - Math.abs(forward - want) * 45;
    if (territory.owner[territory.index(n.x, n.z)] !== s.team) value -= 18;
    let near = Infinity;
    for (const f of foes) near = Math.min(near, (f.x - n.x) ** 2 + (f.z - n.z) ** 2);
    if (near < 14 * 14) value -= 60;
    else if (near < 28 * 28) value -= 20;
    // At the start the squads fan out. Later, only stay off a mate's head.
    const room = planning ? 15 : 4;
    for (const m of mates) if ((m.x - n.x) ** 2 + (m.z - n.z) ** 2 < room * room) value -= 14;
    if (value > most) {
      most = value;
      best = n;
    }
  }
  if (best) return { x: best.x, y: best.y, z: best.z };
  const spawn = map.spawns[s.team][rng.int(map.spawns[s.team].length)];
  return landingSpot(match, spawn.x, spawn.z);
}

function aboard(s, air) {
  const chute = air.round ? ARRIVE : RETURN;
  air.open = Math.max(air.to.y + 4, Math.min(air.from.y - 4, air.to.y + chute.height));
  air.sink = chute.sink;
  // Further to travel, longer in freefall.
  air.fall = clamp(Math.hypot(air.to.x - air.from.x, air.to.z - air.from.z) / 30, air.round ? 1.8 : 1.4, 3.4);
  air.out = false;
  air.chute = false;
  s.air = air;
  s.onGround = false;
  s.pos.x = air.from.x;
  s.pos.y = air.from.y;
  s.pos.z = air.from.z;
}

// Aboard the round's plane, to jump as it passes closest to the spot.
export function jump(match, s, to) {
  const path = match.flight;
  const along = clamp((to.x - path.x) * path.dx + (to.z - path.z) * path.dz, 0, path.length);
  aboard(s, {
    round: true, to: { x: to.x, y: to.y, z: to.z },
    from: { x: path.x + path.dx * along, y: path.y, z: path.z + path.dz * along },
    dx: path.dx, dz: path.dz, speed: path.speed, at: path.at + along / path.speed,
  });
}

// A quick pass for one who is coming back: the plane is all but overhead.
export function hop(match, s, to) {
  const { dx, dz } = match.flight;
  aboard(s, {
    round: false, to: { x: to.x, y: to.y, z: to.z },
    from: { x: to.x - dx * 12, y: to.y + ALTITUDE * 0.65, z: to.z - dz * 12 },
    dx, dz, speed: 35, at: match.time + 0.6,
  });
}

// One step of the way down.
export function fall(match, s, dt, cmd) {
  const a = s.air;
  const p = s.pos;
  const t = match.time - a.at;
  const { x, y, z } = p;
  if (cmd) {
    s.yaw = cmd.yaw;
    s.pitch = cmd.pitch;
  } else s.yaw = Math.atan2(-(a.to.x - a.from.x), -(a.to.z - a.from.z));
  if (t < 0) {
    const back = Math.max(t, -2) * a.speed;
    p.x = a.from.x + a.dx * back;
    p.y = a.from.y;
    p.z = a.from.z + a.dz * back;
  } else {
    if (!a.out) {
      a.out = true;
      match.events.push({ type: 'bailOut', soldier: s });
    }
    if (t <= a.fall) {
      const k = t / a.fall;
      const across = k * (2 - k);
      p.x = a.from.x + (a.to.x - a.from.x) * across;
      p.z = a.from.z + (a.to.z - a.from.z) * across;
      p.y = a.from.y + (a.open - a.from.y) * k * (0.5 + 0.5 * k);
    } else {
      if (!a.chute) {
        a.chute = true;
        match.events.push({ type: 'chute', soldier: s });
      }
      p.x = a.to.x;
      p.z = a.to.z;
      p.y = a.open - a.sink * (t - a.fall);
    }
  }
  s.vel.x = (p.x - x) / dt;
  s.vel.y = (p.y - y) / dt;
  s.vel.z = (p.z - z) / dt;
  if (t > 0 && p.y <= a.to.y) land(match, s);
}

function land(match, s) {
  const { to } = s.air;
  s.pos.x = to.x;
  s.pos.y = to.y;
  s.pos.z = to.z;
  s.vel.x = s.vel.y = s.vel.z = 0;
  s.onGround = true;
  s.air = null;
  s.protect = 1.8;
  if (s.brain) {
    // Face the other side.
    const away = match.territory.home[1 - s.team];
    s.yaw = Math.atan2(-(away.x - to.x), -(away.z - to.z));
    s.brain.reset();
  }
  match.events.push({ type: 'touchdown', soldier: s });
}
