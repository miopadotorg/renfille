import { createMap } from '../mapkit.js';

// Industrial yard at dusk: a furnace platform in the middle, two sheds with
// walkable roofs and container lanes on the flanks.
export function foundry() {
  const k = createMap({
    id: 'foundry',
    name: 'Foundry',
    desc: 'Dusk over a steel works. Fight for the furnace deck and the shed roofs.',
    halfW: 22,
    halfD: 28,
    theme: {
      sky: ['#1b2338', '#a4516a', '#ffb070'],
      fog: '#6d4a55',
      fogNear: 35,
      fogFar: 110,
      sun: { color: '#ffb487', intensity: 2.6, dir: [-0.5, 0.55, 0.65] },
      ambient: { sky: '#bcc2ee', ground: '#96705a', intensity: 2.1 },
      ground: 'asphalt',
      dust: '#c9a58a',
      horizon: 'industry',
      photoSky: 'dusk',
      particles: 'embers',
    },
  });

  k.perimeter(6, 'brick');

  // Furnace deck.
  k.box(0, 0, 0, 9, 1.5, 7, 'concrete');
  k.box(0, 1.5, 0, 2, 2.4, 2, 'rust');
  k.deco('chimney', 0, 3.9, 0, { h: 5 });
  k.light(0, 2.6, 1.4, '#ff7a30', 14, 9);

  k.sym(() => {
    k.stairs(6.6, 0, '-x', 3, 1.5, 'metal');
    k.crate(2.9, 2.6, 1, 1.5, 'wood');
    k.box(-2.6, 1.5, 3.2, 2.4, 0.9, 0.35, 'hazard');
    k.box(0, 1.5, -1.25, 2.1, 0.25, 0.5, 'rust');

    // Midfield cover on each half.
    k.container(-6.5, 9.5, 'x', 'containerBlue');
    k.container(7, 13, 'z', 'containerRed');
    k.crate(0.4, 10.5, 1.2);
    k.crate(1.65, 10.5, 1.2);
    k.crate(0.9, 10.5, 0.9, 1.2);
    k.barrel(-1.6, 6.2);
    k.barrel(-0.8, 6.5);
    k.box(3.2, 0, 6.5, 2.6, 1.1, 0.6, 'concrete');
    k.box(-9, 0, 2.6, 0.6, 1.2, 3.4, 'concrete');

    // Shed with a walkable roof: x 12..20, z 3..11.
    k.wall(12, 3, 12, 11, 2.5, 'metalwall', [
      { at: 1.8, width: 1.4, sill: 1.1, top: 2.1 },
      { at: 5.4, width: 1.8 },
    ]);
    k.wall(12, 3, 20, 3, 2.5, 'metalwall', [{ at: 2.2, width: 1.8 }, { at: 6, width: 1.6, sill: 1.1, top: 2.1 }]);
    k.wall(12, 11, 20, 11, 2.5, 'metalwall', [{ at: 5.8, width: 1.8 }]);
    k.wall(20, 3, 20, 11, 2.5, 'metalwall', [{ at: 4, width: 1.6 }]);
    k.box(16, 2.5, 7, 8.35, 0.3, 8.35, 'metal');
    k.box(12, 2.8, 5.4, 0.3, 1, 4.8, 'hazard');
    k.box(16, 2.8, 3, 7.7, 1, 0.3, 'hazard');
    k.box(20, 2.8, 7, 0.3, 1, 7.7, 'hazard');
    k.stairs(13.6, 15.25, '-z', 2.2, 2.8, 'metal');
    k.crate(18.6, 5, 1, 0, 'wood');
    k.crate(15, 8.6, 1.1);
    k.light(16, 2.1, 7, '#ffd9a0', 8, 8);
    k.deco('lamp', 16, 2.45, 7);

    // Far flank.
    k.container(-16.5, 8, 'z', 'containerGreen');
    k.container(-13, 15.5, 'x', 'containerRed');
    k.container(-16.5, 8, 'z', 'containerBlue', 2.6);
    k.barrel(-20.5, 13);
    k.barrel(-20.5, 13.9);
    k.crate(-19.8, 2, 1.2);

    // Spawn screens.
    k.wall(-14, 20, -5, 20, 3, 'concrete');
    k.wall(-1.5, 19, 5.5, 19, 2.4, 'concrete', [{ at: 3.5, width: 1.4, sill: 1.15, top: 1.9 }]);
    k.wall(9.5, 20.5, 16, 20.5, 3, 'concrete');
    k.crate(18, 18, 1.2);

    k.deco('pipe', -21.6, 4.2, 12, { axis: 'z', len: 24, r: 0.25 });
    k.deco('pipe', -21.6, 3.5, 12, { axis: 'z', len: 24, r: 0.15 });
    k.deco('sign', 0, 1.9, 19.19, { text: 'SECTOR 7', w: 2 });
    k.deco('stripe', 0, 0.012, 16, { w: 12, d: 0.25 });
    k.deco('puddle', -11, 0.01, 12, { r: 1.6 });
    k.deco('puddle', 9, 0.01, 4, { r: 1.1 });

    k.spawn(-4, 24.5, 0);
    k.spawn(1, 25.5, 0);
    k.spawn(6, 24.5, 0);
    k.spawn(-10, 24, 0);
    k.spawn(14, 24.5, 0);
    k.spawn(-18, 23, 0);

    k.hotspot(-14, 2);
    k.hotspot(9, 7);
    k.hotspot(-6, 13.5);
    k.hotspot(16, 7);
    k.hotspot(3, 0, 1.5);
  });

  k.zone('A', -15, 2, 3);
  k.zone('B', 0, 2.2, 2.6, 1.5);
  k.zone('C', 15, -2, 3);

  k.hill(0, 0, 4, 1.5);
  k.hill(16, 7, 3.5);
  k.hill(-16, -7, 3.5);
  k.hill(-9, 13, 3.5);
  k.hill(9, -13, 3.5);

  return k.map;
}
