import { createMap } from '../mapkit.js';

// Coastal bazaar at noon: a fountain square, two-storey houses with roof access
// and a narrow stall alley on each flank.
export function saltmarket() {
  const k = createMap({
    id: 'saltmarket',
    name: 'Saltmarket',
    desc: 'Noon in a coastal bazaar. Tight alleys, rooftops and an open square.',
    halfW: 24,
    halfD: 26,
    theme: {
      sky: ['#2f6fc4', '#8ec3ee', '#f3ead2'],
      fog: '#dcd0b4',
      fogNear: 50,
      fogFar: 140,
      sun: { color: '#fff1d0', intensity: 2.9, dir: [0.45, 0.8, 0.35] },
      ambient: { sky: '#bcd8f5', ground: '#b09468', intensity: 1.15 },
      ground: 'cobble',
      dust: '#e0caa0',
      horizon: 'town',
      photoSky: 'noon',
      particles: 'dust',
    },
  });

  k.perimeter(6.5, 'plaster');

  // Fountain.
  k.box(0, 0, 0, 5, 0.9, 5, 'stone', { shape: 'cylinder' });
  k.box(0, 0.9, 0, 1.4, 2.4, 1.4, 'stone', { shape: 'cylinder' });
  k.deco('water', 0, 0.91, 0, { r: 2.3 });
  k.deco('finial', 0, 3.3, 0);

  k.sym(() => {
    // House: x 7..15, z 3..11, roof at 3.1.
    k.wall(7, 3, 7, 11, 2.8, 'plasterWarm', [
      { at: 2, width: 1.7 },
      { at: 5.8, width: 1.5, sill: 1.1, top: 2.1 },
    ]);
    k.wall(7, 3, 15, 3, 2.8, 'plasterWarm', [
      { at: 2.4, width: 1.5, sill: 1.1, top: 2.1 },
      { at: 5.8, width: 1.7 },
    ]);
    k.wall(7, 11, 15, 11, 2.8, 'plasterWarm', [{ at: 4.5, width: 1.8 }]);
    k.wall(15, 3, 15, 11, 2.8, 'plasterWarm', [{ at: 4, width: 1.7 }]);
    k.box(11, 2.8, 7, 8.35, 0.3, 8.35, 'roof');
    k.box(7, 3.1, 7, 0.35, 0.95, 8.35, 'plasterWarm');
    k.box(11, 3.1, 3, 7.65, 0.95, 0.35, 'plasterWarm');
    k.box(15, 3.1, 5, 0.35, 0.95, 4.3, 'plasterWarm');
    k.stairs(16.25, 14.4, '-z', 2.2, 3.1, 'stone');
    k.box(16.25, 0, 8.3, 2.2, 3.1, 3.3, 'stone');
    k.box(9.5, 0, 8.2, 2.4, 1, 0.8, 'wood');
    k.crate(13.9, 4.2, 0.9);
    k.light(11, 2.4, 7, '#ffcf8a', 6, 7);
    k.deco('awning', 7, 2.75, 5, { w: 2.6, d: 1.4, axis: 'x', dir: -1, color: '#b23a2e' });

    // Low walls and planters round the square.
    k.box(-4.8, 0, 5.6, 3.2, 1.15, 0.55, 'stone');
    k.box(4.4, 0, 7.8, 0.55, 1.15, 2.8, 'stone');
    k.box(-1, 0, 11.5, 2.4, 1.15, 0.9, 'stone');
    k.deco('plant', -1, 1.15, 11.5);

    // Market stalls.
    for (const [x, z, color] of [
      [-9, 8, '#2d6fa3'],
      [-9.5, 14.5, '#c98a24'],
      [-19, 5, '#3c8a5a'],
    ]) {
      k.box(x, 0, z, 2.6, 1, 1.1, 'wood');
      k.deco('stall', x, 0, z, { color });
      k.crate(x + 2.1, z - 0.4, 0.8);
    }

    // Alley wall with two passages.
    k.wall(-15, 2, -15, 19, 3.4, 'plaster', [
      { at: 3.5, width: 2.4 },
      { at: 13.5, width: 2.4 },
      { at: 8.5, width: 1.2, sill: 1.15, top: 2 },
    ]);
    k.box(-19.5, 3, 11, 9, 0.5, 1.2, 'wood', { noStand: true });
    k.barrel(-22.8, 9, 0, 'clay');
    k.barrel(-22.8, 9.9, 0, 'clay');
    k.barrel(-16, 16, 0, 'clay');
    k.crate(-22.5, 1, 1.2);

    // Spawn yard.
    k.wall(-8, 18, 1, 18, 3, 'plaster', [{ at: 4.5, width: 1.3, sill: 1.15, top: 1.9 }]);
    k.wall(5, 19.5, 13, 19.5, 3, 'plaster');
    k.crate(19.5, 17, 1.2);
    k.crate(20.7, 17, 1.2);
    k.crate(20, 17, 0.9, 1.2);

    k.deco('palm', -22, 0, 20);
    k.deco('palm', 22, 0, 2);
    k.deco('banner', -2, 4.4, 14, { len: 14 });

    k.spawn(-4, 22.5, 0);
    k.spawn(1, 23.5, 0);
    k.spawn(6, 22.5, 0);
    k.spawn(-11, 22, 0);
    k.spawn(15, 23, 0);
    k.spawn(-19, 22, 0);

    k.hotspot(-19, 7);
    k.hotspot(-9, 11);
    k.hotspot(11, 7);
    k.hotspot(4, 2);
    k.hotspot(11, 6, 3.1);
  });

  k.zone('A', -19, 0, 3);
  k.zone('B', 0, 4.4, 2.8);
  k.zone('C', 19, 0, 3);

  k.hill(0, 5, 4);
  k.hill(11, 7, 3.5);
  k.hill(-11, -7, 3.5);
  k.hill(-9, 11.5, 3.5);
  k.hill(9, -11.5, 3.5);

  return k.map;
}
