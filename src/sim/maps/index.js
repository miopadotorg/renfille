import { foundry } from './foundry.js';
import { saltmarket } from './saltmarket.js';
import { whiteout } from './whiteout.js';

export const MAPS = { foundry, saltmarket, whiteout };
export const MAP_LIST = [
  { id: 'foundry', name: 'Foundry', desc: 'Dusk steel works. Furnace deck and shed roofs.' },
  { id: 'saltmarket', name: 'Saltmarket', desc: 'Noon bazaar. Alleys, rooftops, open square.' },
  { id: 'whiteout', name: 'Whiteout', desc: 'Arctic relay station. Long sight lines.' },
];
