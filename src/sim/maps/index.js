import { foundry } from './foundry.js';
import { saltmarket } from './saltmarket.js';
import { whiteout } from './whiteout.js';
import { generateMap } from './generate.js';
import { generateWildlands } from './wildlands.js';
import { generateOpenWorld } from './openworld.js';

export const MAPS = { foundry, saltmarket, whiteout, random: (seed) => generateMap(seed), wildlands: (seed) => generateWildlands(seed), openworld: (seed) => generateOpenWorld(seed) };
// Maps that are rebuilt from a seed.
export const SEEDED = new Set(['random', 'wildlands', 'openworld']);
export const MAP_LIST = [
  { id: 'foundry', name: 'Foundry', desc: 'Dusk steel works. Furnace deck and shed roofs.' },
  { id: 'saltmarket', name: 'Saltmarket', desc: 'Noon bazaar. Alleys, rooftops, open square.' },
  { id: 'whiteout', name: 'Whiteout', desc: 'Arctic relay station. Long sight lines.' },
  { id: 'wildlands', name: 'Wildlands', desc: 'Hills from every seed: dunes, tundra or moor.' },
  { id: 'random', name: 'Random', desc: 'A new arena from every seed.' },
  { id: 'openworld', name: 'Open World', desc: 'A whole district from every seed. Up to 125 v 125.', maxTeam: 125 },
];
