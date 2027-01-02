// Settings and career progress, kept in localStorage.
const KEY = 'renfille.v2';

export const DEFAULT_SETTINGS = {
  sensitivity: 1, adsSensitivity: 0.8, fov: 92, invertY: false, volume: 0.8, sfx: 1, music: 0.6,
  announcer: true, hrtf: true, quality: 'auto', dynamicRes: true, motionBlur: true, showFps: false, killcam: true, zoneMap: true, autoFire: true, toggleAds: false, toggleCrouch: false,
};

export const DEFAULT_CHOICE = {
  mode: 'tdm', teamSize: 'random', map: 'foundry', difficulty: 'regular', ally: 'match', primary: 'harrier', tactical: 'flash', attach: {}, perk: 'quickhands',
};

const EMPTY_CAREER = { xp: 0, kills: 0, deaths: 0, wins: 0, losses: 0, draws: 0, matches: 0, headshots: 0, bestStreak: 0 };

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    return {};
  }
}

const saved = read();
export const store = {
  settings: { ...DEFAULT_SETTINGS, ...saved.settings },
  choice: { ...DEFAULT_CHOICE, mapSeed: 1 + Math.floor(Math.random() * 99999), ...saved.choice },
  career: { ...EMPTY_CAREER, ...saved.career },
  touchTuned: !!saved.touchTuned,
  // Named anew so that a level remembered under the old, heavier rules is dropped.
  gfxLevel: saved.gfxLevel,
};

export function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    // Private windows may refuse storage; the game still works.
  }
}

const RANKS = [
  'Recruit', 'Private', 'Corporal', 'Sergeant', 'Staff Sergeant', 'Warden', 'Lieutenant', 'Captain',
  'Major', 'Colonel', 'Commander', 'Vanguard', 'Marshal', 'Legend',
];

// Level n starts at 500·n·(n+1)/2 XP.
export function levelInfo(xp) {
  let level = 1;
  let floor = 0;
  let need = 800;
  while (xp >= floor + need) {
    floor += need;
    level++;
    need = 800 + (level - 1) * 400;
  }
  return { level, rank: RANKS[Math.min(RANKS.length - 1, Math.floor((level - 1) / 2))], into: xp - floor, need };
}
