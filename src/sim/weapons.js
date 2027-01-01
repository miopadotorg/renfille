// Weapon table. Angles are radians, distances metres, times seconds.
const D = Math.PI / 180;

export const WEAPONS = {
  harrier: {
    id: 'harrier', name: 'Harrier AR', cls: 'Assault rifle', slot: 'primary',
    damage: 30, minDamage: 22, near: 22, far: 45, head: 1.5, limb: 0.85,
    rpm: 690, auto: true, mag: 30, reserve: 150, reload: 2.1, swap: 0.45,
    hip: 2.6 * D, ads: 0.28 * D, bloom: 0.32 * D, bloomMax: 2.4 * D,
    kickUp: 0.62 * D, kickSide: 0.28 * D, adsTime: 0.22, adsFov: 52, move: 1,
    sight: 'reflex', aiMin: 7, aiMax: 28,
  },
  sparrow: {
    id: 'sparrow', name: 'Sparrow SMG', cls: 'Submachine gun', slot: 'primary',
    damage: 25, minDamage: 16, near: 11, far: 26, head: 1.45, limb: 0.9,
    rpm: 900, auto: true, mag: 34, reserve: 170, reload: 1.65, swap: 0.35,
    hip: 1.7 * D, ads: 0.55 * D, bloom: 0.24 * D, bloomMax: 2.2 * D,
    kickUp: 0.45 * D, kickSide: 0.35 * D, adsTime: 0.16, adsFov: 58, move: 1.08,
    sight: 'iron', aiMin: 3, aiMax: 15,
  },
  mauler: {
    id: 'mauler', name: 'Mauler 12', cls: 'Shotgun', slot: 'primary',
    damage: 17, minDamage: 5, near: 7, far: 18, head: 1.25, limb: 0.9, pellets: 9,
    rpm: 80, auto: false, mag: 6, reserve: 36, reload: 0.48, shellReload: true, swap: 0.5,
    hip: 3.6 * D, ads: 2.6 * D, bloom: 0, bloomMax: 0,
    kickUp: 3.4 * D, kickSide: 0.8 * D, adsTime: 0.2, adsFov: 60, move: 1.02,
    sight: 'iron', aiMin: 1.5, aiMax: 7,
  },
  longbow: {
    id: 'longbow', name: 'Longbow .338', cls: 'Sniper rifle', slot: 'primary',
    damage: 105, minDamage: 92, near: 40, far: 80, head: 2, limb: 0.75,
    rpm: 46, auto: false, mag: 5, reserve: 30, reload: 2.8, swap: 0.65,
    hip: 7 * D, ads: 0.02 * D, bloom: 0, bloomMax: 0,
    kickUp: 4.2 * D, kickSide: 0.7 * D, adsTime: 0.36, adsFov: 18, move: 0.92,
    sight: 'scope', aiMin: 16, aiMax: 60,
  },
  bulwark: {
    id: 'bulwark', name: 'Bulwark LMG', cls: 'Light machine gun', slot: 'primary',
    damage: 31, minDamage: 24, near: 28, far: 55, head: 1.4, limb: 0.9,
    rpm: 620, auto: true, mag: 75, reserve: 150, reload: 4.2, swap: 0.75,
    hip: 4.2 * D, ads: 0.42 * D, bloom: 0.22 * D, bloomMax: 2 * D,
    kickUp: 0.58 * D, kickSide: 0.42 * D, adsTime: 0.34, adsFov: 50, move: 0.88,
    sight: 'reflex', aiMin: 9, aiMax: 40,
  },
  kite: {
    id: 'kite', name: 'Kite DMR', cls: 'Marksman rifle', slot: 'primary',
    damage: 47, minDamage: 38, near: 30, far: 60, head: 1.8, limb: 0.85,
    rpm: 320, auto: false, mag: 15, reserve: 75, reload: 2.2, swap: 0.5,
    hip: 3.4 * D, ads: 0.08 * D, bloom: 0.9 * D, bloomMax: 2.6 * D,
    kickUp: 1.6 * D, kickSide: 0.4 * D, adsTime: 0.26, adsFov: 34, move: 0.97,
    sight: 'scope4', aiMin: 12, aiMax: 45,
  },
  pike: {
    id: 'pike', name: 'Pike .45', cls: 'Pistol', slot: 'secondary',
    damage: 34, minDamage: 22, near: 12, far: 30, head: 1.5, limb: 0.85,
    rpm: 400, auto: false, mag: 12, reserve: 72, reload: 1.35, swap: 0.28,
    hip: 1.9 * D, ads: 0.45 * D, bloom: 0.7 * D, bloomMax: 2.6 * D,
    kickUp: 1.25 * D, kickSide: 0.4 * D, adsTime: 0.14, adsFov: 60, move: 1.1,
    sight: 'iron', aiMin: 1, aiMax: 22,
  },
};

export const PRIMARIES = ['harrier', 'sparrow', 'mauler', 'kite', 'longbow', 'bulwark'];

export const GRENADE = { fuse: 2.6, speed: 19, radius: 6.5, damage: 140, count: 2 };
export const TACTICALS = {
  smoke: { id: 'smoke', name: 'Smoke', fuse: 1.5, count: 1, radius: 3.6, duration: 12 },
  flash: { id: 'flash', name: 'Flash', fuse: 1.4, count: 2, radius: 16 },
};
export const MELEE = { damage: 120, range: 2.1, cooldown: 0.75, windup: 0.12 };

export function damageAt(def, dist) {
  if (dist <= def.near) return def.damage;
  if (dist >= def.far) return def.minDamage;
  return def.damage + ((def.minDamage - def.damage) * (dist - def.near)) / (def.far - def.near);
}

// Gunsmith. Each slot takes one attachment.
export const ATTACHMENTS = {
  optic: {
    name: 'Optic',
    options: {
      stock: { name: 'Standard', desc: 'The sight it ships with.' },
      reflex: { name: 'Reflex', desc: 'Open red dot.', mod: { sight: 'reflex' } },
      x4: { name: '4× scope', desc: 'Long range zoom, slower to aim.', mod: { sight: 'scope4', adsFov: 30 }, mul: { adsTime: 1.15 } },
    },
  },
  muzzle: {
    name: 'Muzzle',
    options: {
      none: { name: 'None', desc: 'No change.' },
      suppressor: { name: 'Suppressor', desc: 'Quiet, off enemy radar, shorter range.', mod: { quiet: true }, mul: { near: 0.8, far: 0.85 } },
      compensator: { name: 'Compensator', desc: 'Less climb, wider hip fire.', mul: { kickUp: 0.74, hip: 1.12 } },
    },
  },
  mag: {
    name: 'Magazine',
    options: {
      none: { name: 'Standard', desc: 'No change.' },
      extended: { name: 'Extended', desc: 'Half again as many rounds, slower.', mul: { mag: 1.5, reserve: 1.25, reload: 1.12, adsTime: 1.08 } },
      fast: { name: 'Quick mag', desc: 'Much faster reloads.', mul: { reload: 0.72 } },
    },
  },
  grip: {
    name: 'Grip and stock',
    options: {
      none: { name: 'Standard', desc: 'No change.' },
      foregrip: { name: 'Foregrip', desc: 'Steadier, slower to aim.', mul: { kickSide: 0.55, kickUp: 0.9, adsTime: 1.1 } },
      light: { name: 'Light stock', desc: 'Aim and move faster, kicks more.', mul: { adsTime: 0.74, move: 1.05, kickUp: 1.14 } },
    },
  },
};

export const PERKS = {
  quickhands: { name: 'Quick Hands', desc: 'Reload and switch weapons 30% faster.' },
  flak: { name: 'Blast Vest', desc: 'Take half damage from explosions.' },
  ghost: { name: 'Ghost', desc: 'Hidden from Recon Sweep and enemy radar.' },
  lightfoot: { name: 'Light Foot', desc: 'Silent footsteps and faster sprint.' },
  medic: { name: 'Field Medic', desc: 'Health starts returning much sooner.' },
  scavenger: { name: 'Scavenger', desc: 'Kills give back ammo and grenades.' },
};

// The weapon as fitted: a copy of the base stats with attachments applied.
export function fitWeapon(id, attach = {}, perk) {
  const def = { ...WEAPONS[id], attach: {} };
  for (const [slot, group] of Object.entries(ATTACHMENTS)) {
    let pick = attach[slot];
    const fixedOptic = slot === 'optic' && (id === 'longbow' || id === 'pike');
    if (!group.options[pick] || fixedOptic || (slot === 'grip' && id === 'pike')) pick = Object.keys(group.options)[0];
    def.attach[slot] = pick;
    const a = group.options[pick];
    Object.assign(def, a.mod);
    for (const [k, v] of Object.entries(a.mul || {})) def[k] *= v;
  }
  def.mag = Math.round(def.mag);
  def.reserve = Math.round(def.reserve);
  if (perk === 'quickhands') {
    def.reload *= 0.7;
    def.swap *= 0.7;
  }
  return def;
}
