import { createMap } from '../mapkit.js';

// Arctic relay station: long sight lines, a raised relay deck and fuel tanks.
export function whiteout() {
  const k = createMap({
    id: 'whiteout',
    name: 'Whiteout',
    desc: 'An arctic relay station. Long sight lines reward a steady aim.',
    halfW: 26,
    halfD: 31,
    theme: {
      sky: ['#5a7796', '#a9bdd0', '#e9eef2'],
      fog: '#c3cfd9',
      fogNear: 28,
      fogFar: 105,
      sun: { color: '#e6f0ff', intensity: 2.2, dir: [0.6, 0.5, -0.4] },
      ambient: { sky: '#d5e4f5', ground: '#8795a8', intensity: 1.35 },
      ground: 'snow',
      dust: '#eef3f8',
      horizon: 'mountains',
      photoSky: 'overcast',
      snowfall: true,
    },
  });

  k.perimeter(5, 'concrete');

  // Relay deck on legs, reached by two stairs.
  k.box(0, 2.1, 0, 8, 0.3, 8, 'metal');
  k.box(0, 0, 0, 2.4, 2.1, 2.4, 'concrete');
  k.deco('antenna', 0, 2.4, 0, { h: 9 });
  k.box(0, 2.4, 0, 0.8, 1.4, 0.8, 'metal');

  k.sym(() => {
    k.box(-3.6, 0, 3.6, 0.4, 2.1, 0.4, 'metal');
    k.box(3.6, 0, 3.6, 0.4, 2.1, 0.4, 'metal');
    k.stairs(7.34, 1.8, '-x', 2.4, 2.4, 'metal');
    k.box(4, 2.4, -1.9, 0.25, 1, 4.2, 'hazard');
    k.box(-1.6, 2.4, 4, 4.8, 1, 0.25, 'hazard');

    // Huts: x -18..-10, z 5..12.
    k.wall(-18, 5, -10, 5, 2.7, 'hut', [{ at: 2, width: 1.6 }, { at: 6, width: 1.4, sill: 1.1, top: 2 }]);
    k.wall(-18, 12, -10, 12, 2.7, 'hut', [{ at: 6, width: 1.6 }]);
    k.wall(-10, 5, -10, 12, 2.7, 'hut', [{ at: 3.5, width: 1.7 }]);
    k.wall(-18, 5, -18, 12, 2.7, 'hut', [{ at: 3.5, width: 1.4, sill: 1.1, top: 2 }]);
    k.box(-14, 2.7, 8.5, 8.4, 0.3, 7.4, 'snow', { noStand: true });
    k.crate(-16.5, 10.5, 1.1, 0, 'crateMetal');
    k.box(-13, 0, 8.5, 1.8, 0.9, 0.9, 'wood');
    k.light(-14, 2.2, 8.5, '#ffd7a8', 10, 8);
    k.deco('lamp', -14, 2.65, 8.5);

    // Fuel tanks and pipe run.
    k.box(13.5, 0, 6, 4.2, 3.4, 4.2, 'tank', { shape: 'cylinder', noStand: true });
    k.box(18.5, 0, 12.5, 4.2, 3.4, 4.2, 'tank', { shape: 'cylinder', noStand: true });
    k.box(9.5, 0, 11, 0.6, 1.05, 6, 'rust');
    k.box(20, 0, 3, 5, 1.05, 0.6, 'rust');

    // Snow banks.
    k.box(-5, 0, 10, 4, 1.05, 1.1, 'snow');
    k.box(3.5, 0, 13.5, 3.2, 1.05, 1.1, 'snow');
    k.box(-21, 0, 1, 3.5, 1.05, 1.1, 'snow');
    k.box(1.5, 0, 8, 1.1, 1.05, 2.4, 'snow');
    k.box(22, 0, 19, 2.5, 1.05, 1.1, 'snow');

    k.container(-3, 17.5, 'x', 'containerOrange');
    k.container(12, 18, 'z', 'containerBlue');
    k.container(-20, 17, 'z', 'containerGreen');
    k.crate(7.5, 18, 1.2, 0, 'crateMetal');
    k.crate(-9.5, 18.5, 1.2, 0, 'crateMetal');

    // Spawn screens.
    k.wall(-16, 23, -7, 23, 2.8, 'concrete');
    k.wall(0, 23.5, 8, 23.5, 2.8, 'concrete');
    k.wall(14, 24, 20, 24, 2.8, 'concrete');

    k.deco('pine', -24, 0, 21);
    k.deco('pine', -24.5, 0, -2);
    k.deco('pine', 24, 0, 27);
    k.deco('pine', -23, 0, 28);

    k.spawn(-4, 27.5, 0);
    k.spawn(1, 28.5, 0);
    k.spawn(6, 27.5, 0);
    k.spawn(-12, 27, 0);
    k.spawn(12, 27.5, 0);
    k.spawn(-21, 26, 0);

    k.hotspot(-14, 8.5);
    k.hotspot(16, 9);
    k.hotspot(-5, 11.8);
    k.hotspot(-21, 3);
    k.hotspot(2, -2, 2.4);
  });

  k.zone('A', -19, 1.8, 2.8);
  k.zone('B', 0, -2.6, 2.6);
  k.zone('C', 19, -1.8, 2.8);

  k.hill(0, 0, 3.6, 2.4);
  k.hill(-14, 8.5, 3.4);
  k.hill(14, -8.5, 3.4);
  k.hill(5, 16, 3.5);
  k.hill(-5, -16, 3.5);

  return k.map;
}
