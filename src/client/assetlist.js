// Which photographed asset dresses which game material, and which files a map
// needs at each texture size. No browser code, so the tests can check it.

// game material: [asset, tint or null, metres per tile]
export const SURFACES = {
  concrete: ['concrete', null, 3.2],
  tank: ['concrete_dark', '#b9cbd8', 3.4],
  asphalt: ['asphalt', null, 4],
  snow: ['snow', null, 4],
  cobble: ['cobble', null, 2.8],
  stone: ['sandstone', null, 2.4],
  brick: ['brick', null, 2.4],
  plaster: ['plaster', '#efdbb2', 3],
  plasterWarm: ['plaster', '#dc9b6b', 3],
  clay: ['roughplaster', '#e59a72', 2],
  roof: ['roof', null, 2],
  metal: ['plate', null, 1.6],
  metalwall: ['corrugated', '#a9b4bc', 2.6],
  hut: ['corrugated', '#cf5f38', 2.4],
  rust: ['rust', null, 1.8],
  hazard: ['hazard', null, 1.4],
  wood: ['crate', null, 2],
  crateMetal: ['crate', '#8fb5a6', 2],
  containerRed: ['container', '#b4423a', 2.6],
  containerBlue: ['container', '#3f76aa', 2.6],
  containerGreen: ['container', '#5f8a58', 2.6],
  containerOrange: ['container', '#dd7d28', 2.6],
  barrel: ['paintrust', '#c07c54', 1.1],
  rock: ['rock', null, 3.2],
  sand: ['sand', null, 2.6],
  grass: ['grass', null, 3.4],
};

// Photographed skies. `target` is the brightness the open sky is exposed to,
// `ambient` how strongly it lights the level.
export const SKIES = {
  dusk: { target: 0.34, ambient: 1.1 },
  dusk2: { target: 0.3, ambient: 1.15 },
  noon: { target: 0.46, ambient: 0.5 },
  noon2: { target: 0.46, ambient: 0.5 },
  overcast: { target: 0.62, ambient: 0.62 },
  snow: { target: 0.6, ambient: 0.62 },
  night: { target: 0.07, ambient: 2.6 },
};

// Texture sizes: '1k' for phones and low settings, '2k' normally, '4k' when
// Ultra is chosen by hand.
export function textureFile(asset, tier, kind, has) {
  // Roughness and occlusion are smooth enough to travel at half size.
  const size = tier === '1k' ? '1k' : kind === 'o' ? (tier === '4k' ? '2k' : '1k') : tier;
  const name = (s) => `tex/${asset}_${s}_${kind}.jpg`;
  if (!has) return name(size);
  // Not every surface exists at every size: take the largest one that does.
  const sizes = ['4k', '2k', '1k'];
  return name(sizes.slice(sizes.indexOf(size)).find((s) => has(name(s))) || size);
}

export function materialsOf(map) {
  const names = new Set(map.boxes.map((b) => b.mat));
  names.add(map.theme.ground);
  // Scenery such as chimneys is always rusty steel.
  names.add('rust');
  // Mountains and hills are faced with rock.
  if (map.terrain || map.theme.horizon === 'mountains') names.add('rock');
  return [...names].filter((n) => SURFACES[n]);
}

export function filesFor(map, tier, has) {
  const files = new Set();
  for (const name of materialsOf(map)) {
    const [asset] = SURFACES[name];
    for (const kind of ['c', 'n', 'o']) files.add(textureFile(asset, tier, kind, has));
  }
  if (map.theme.photoSky) files.add(`sky/${map.theme.photoSky}.hdr`);
  return [...files];
}
