// Main menu, pause and end-of-match screens.
import { MODES } from '../sim/modes.js';
import { MAX_TEAM } from '../sim/match.js';
import { MAP_LIST, MAPS, SEEDED } from '../sim/maps/index.js';
import { WEAPONS, PRIMARIES, TACTICALS, ATTACHMENTS, PERKS, fitWeapon } from '../sim/weapons.js';
import { SKILLS } from '../sim/bot.js';
import { store, save, levelInfo, DEFAULT_SETTINGS } from './storage.js';
import { esc, scoreboardHtml } from './hud.js';

const $ = (id) => document.getElementById(id);

function thumbnail(id, seed) {
  const map = MAPS[id](seed);
  const s = 4;
  const c = document.createElement('canvas');
  c.width = map.halfD * 2 * s;
  c.height = map.halfW * 2 * s;
  const g = c.getContext('2d');
  const base = { industry: '#3a3038', town: '#8d7a55', mountains: '#b9c6d4', city: '#262a48', hills: { sand: '#b39a68', snow: '#b9c6d4', grass: '#6f7a4e' }[map.theme.ground] }[map.theme.horizon];
  g.fillStyle = base;
  g.fillRect(0, 0, c.width, c.height);
  if (map.terrain) {
    // Higher ground is drawn lighter.
    for (let x = -map.halfW; x < map.halfW; x++) {
      for (let z = -map.halfD; z < map.halfD; z++) {
        const h = map.terrain.heightAt(x + 0.5, z + 0.5);
        g.fillStyle = `rgba(255,250,235,${Math.min(0.6, h * 0.13)})`;
        g.fillRect((z + map.halfD) * s, (x + map.halfW) * s, s, s);
      }
    }
  }
  for (const b of [...map.boxes].sort((p, q) => p.y1 - q.y1)) {
    if (b.hidden) continue;
    const height = b.y1 - (map.terrain ? map.terrain.heightAt((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2) : 0);
    g.fillStyle = `rgba(10,14,22,${Math.min(0.85, 0.25 + height * 0.18)})`;
    g.fillRect((b.z0 + map.halfD) * s, (b.x0 + map.halfW) * s, (b.z1 - b.z0) * s, (b.x1 - b.x0) * s);
  }
  g.fillStyle = 'rgba(20,50,30,0.7)';
  for (const d of map.decor) if (d.type === 'tree') g.fillRect((d.z + map.halfD - 1.2) * s, (d.x + map.halfW - 1.2) * s, 2.4 * s, 2.4 * s);
  return c.toDataURL();
}

const CONTROLS = [
  ['W A S D', 'Move'], ['Mouse', 'Look'], ['Left click', 'Fire'], ['Right click', 'Aim down sights'],
  ['Shift', 'Sprint'], ['C or Ctrl', 'Crouch · slide while sprinting'], ['Space', 'Jump · climb ledges'],
  ['R', 'Reload'], ['1 / 2 / wheel', 'Switch weapon'], ['E', 'Pick up a dropped weapon'], ['V or F', 'Knife'], ['G', 'Frag (hold to cook)'],
  ['Q', 'Smoke or flash'], ['3 / 4 / 5', 'Killstreak rewards'], ['T', 'Squad order: free, follow, hold'],
  ['M', 'Zone map · drag on it to start a battle'], ['Tab', 'Scoreboard'], ['Esc', 'Pause'],
];

const range = (key, label, min, max, step, fmt) => ({ type: 'range', key, label, min, max, step, fmt });
const check = (key, label) => ({ type: 'check', key, label });
const SETTINGS_FORM = [
  range('sensitivity', 'Look sensitivity', 0.2, 3, 0.05, (v) => v.toFixed(2)),
  range('adsSensitivity', 'Aiming sensitivity', 0.2, 1.5, 0.05, (v) => v.toFixed(2)),
  range('fov', 'Field of view', 70, 115, 1, (v) => `${v}°`),
  range('volume', 'Master volume', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`),
  range('sfx', 'Effects volume', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`),
  range('music', 'Music volume', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`),
  { type: 'select', key: 'quality', label: 'Graphics', options: [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']] },
  check('dynamicRes', 'Adaptive resolution'),
  check('zoneMap', 'Zone map: show everyone on the radar'),
  check('motionBlur', 'Motion blur'),
  check('invertY', 'Invert vertical look'),
  check('toggleAds', 'Click to toggle aiming'),
  check('toggleCrouch', 'Press to toggle crouch'),
  check('killcam', 'Killcam'),
  check('autoFire', 'Touch: fire when on target'),
  check('announcer', 'Voice announcer'),
  check('hrtf', '3D headphone audio'),
  check('showFps', 'Show frame rate'),
];

export class Menu {
  constructor(actions) {
    this.actions = actions;
    this.tab = 'play';
    this.thumbs = Object.fromEntries(MAP_LIST.filter((m) => !SEEDED.has(m.id)).map((m) => [m.id, thumbnail(m.id)]));
    this.arenas = new Map();
    document.addEventListener('click', (e) => this.click(e));
    document.addEventListener('input', (e) => this.input(e));
    document.addEventListener('change', (e) => this.input(e));
  }

  // The generated arena for the current seed.
  arena(id) {
    const seed = store.choice.mapSeed;
    const key = `${id}:${seed}`;
    if (!this.arenas.has(key)) {
      this.arenas.set(key, { name: MAPS[id](seed).name, thumb: thumbnail(id, seed) });
    }
    return this.arenas.get(key);
  }

  mapName() {
    return SEEDED.has(store.choice.map) ? this.arena(store.choice.map).name : MAP_LIST.find((m) => m.id === store.choice.map).name;
  }

  setSeed(seed) {
    store.choice.mapSeed = seed;
    save();
    this.actions.previewMap();
    this.renderMain();
  }

  click(e) {
    const el = e.target.closest('[data-do]');
    if (!el) return;
    const { do: action, value, key } = el.dataset;
    this.actions.sound(action === 'start' ? 'uiGo' : 'ui');
    if (action === 'tab') {
      this.tab = value;
      this.renderMain();
    } else if (action === 'choose') {
      store.choice[key] = value;
      save();
      if (key === 'map') this.actions.previewMap();
      if (['primary', 'tactical', 'perk'].includes(key)) this.refreshLoadout();
      else this.renderMain();
    } else if (action === 'reroll') {
      this.setSeed(1 + Math.floor(Math.random() * 99999));
    } else if (action === 'attach') {
      const id = store.choice.primary;
      store.choice.attach = { ...store.choice.attach, [id]: { ...store.choice.attach[id], [key]: value } };
      save();
      this.refreshLoadout();
    } else if (action === 'reset-settings') {
      Object.assign(store.settings, DEFAULT_SETTINGS);
      save();
      this.actions.settingsChanged('quality');
      this.refreshSettings();
    } else {
      this.actions[action]?.();
    }
  }

  input(e) {
    if (e.target.matches('[data-seed]')) {
      const seed = Math.abs(Math.floor(Number(e.target.value))) % 1000000;
      if (e.type === 'change' && seed !== store.choice.mapSeed) this.setSeed(seed);
      return;
    }
    const el = e.target.closest('[data-setting]');
    if (!el) return;
    const key = el.dataset.setting;
    // Selects apply once, on change.
    if (el.tagName === 'SELECT' && e.type !== 'change') return;
    const value = el.type === 'checkbox' ? el.checked : el.type === 'range' ? Number(el.value) : el.value;
    if (store.settings[key] === value) return;
    store.settings[key] = value;
    save();
    const out = el.parentElement.querySelector('output');
    const field = SETTINGS_FORM.find((f) => f.key === key);
    if (out && field?.fmt) out.textContent = field.fmt(value);
    this.actions.settingsChanged(key);
  }

  settingsHtml() {
    const s = store.settings;
    const rows = SETTINGS_FORM.map((f) => {
      if (f.type === 'range') {
        return `<label><span>${f.label}</span><input type="range" data-setting="${f.key}" min="${f.min}" max="${f.max}" step="${f.step}" value="${s[f.key]}"><output>${f.fmt(s[f.key])}</output></label>`;
      }
      if (f.type === 'check') return `<label class="check"><span>${f.label}</span><input type="checkbox" data-setting="${f.key}" ${s[f.key] ? 'checked' : ''}></label>`;
      return `<label><span>${f.label}</span><select data-setting="${f.key}">${f.options.map(([v, n]) => `<option value="${v}" ${s[f.key] === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`;
    }).join('');
    return `<div class="settings">${rows}<button class="ghost" data-do="reset-settings">Restore defaults</button></div>`;
  }

  refreshLoadout() {
    if (!$('pause').hidden) {
      this.actions.loadoutChanged();
      this.renderPause('loadout');
    } else this.renderMain();
  }

  refreshSettings() {
    if (!$('pause').hidden) this.renderPause('settings');
    else this.renderMain();
  }

  controlsHtml() {
    return `<div class="controls">${CONTROLS.map(([k, v]) => `<div><kbd>${k}</kbd><span>${v}</span></div>`).join('')}</div>
      <p class="note">A standard gamepad works too: sticks to move and look, triggers to aim and fire. On phones, use the on-screen stick and buttons, and tap a streak to use it.</p>`;
  }

  chips(key, options) {
    return `<div class="chips">${options.map(([v, label]) => `<button data-do="choose" data-key="${key}" data-value="${v}" class="${store.choice[key] === v ? 'on' : ''}">${label}</button>`).join('')}</div>`;
  }

  playHtml() {
    const c = store.choice;
    const modes = MODES.map((m) => `<button class="card ${c.mode === m.id ? 'on' : ''}" data-do="choose" data-key="mode" data-value="${m.id}"><b>${m.name}</b><small>${m.desc}</small></button>`).join('');
    const maps = MAP_LIST.map((m) => `<button class="card map ${c.map === m.id ? 'on' : ''}" data-do="choose" data-key="map" data-value="${m.id}"><img src="${SEEDED.has(m.id) ? this.arena(m.id).thumb : this.thumbs[m.id]}" alt=""><b>${m.name}</b><small>${m.desc}</small></button>`).join('');
    const seedRow = SEEDED.has(c.map)
      ? `<div class="seed"><b>${this.arena(c.map).name}</b><label>Seed <input type="number" data-seed value="${c.mapSeed}" min="0" max="999999"></label><button data-do="reroll">New arena</button></div>`
      : '';
    const skills = Object.entries(SKILLS).map(([id, s]) => [id, s.label]);
    // The big map takes far larger teams than the arenas do.
    const most = MAP_LIST.find((m) => m.id === c.map)?.maxTeam || MAX_TEAM;
    const sizes = most > MAX_TEAM ? [1, 3, 5, 10, 15, 20, 30, 40, most] : Array.from({ length: most }, (_, i) => i + 1);
    if (c.teamSize !== 'random' && Number(c.teamSize) > most) {
      c.teamSize = String(most);
      save();
    }
    return `<h3>Mode</h3><div class="grid modes">${modes}</div>
      <h3>Team size</h3>${this.chips('teamSize', [['random', 'Random'], ...sizes.map((n) => [String(n), `${n}v${n}`])])}
      <h3>Map</h3><div class="grid maps">${maps}</div>${seedRow}
      <div class="row">
        <div><h3>Enemy bots</h3>${this.chips('difficulty', skills)}</div>
        <div><h3>Your squad</h3>${this.chips('ally', [['match', 'Same'], ...skills])}</div>
      </div>
      <button class="start" data-do="start">Deploy<small>${c.teamSize === 'random' ? `Random size, up to ${most} v ${most}` : `${c.teamSize} v ${c.teamSize}`} · ${MODES.find((m) => m.id === c.mode).name} · ${this.mapName()} · ${WEAPONS[c.primary].name}</small></button>`;
  }

  loadoutHtml() {
    const c = store.choice;
    const bar = (label, v) => `<i><em>${label}</em><span style="width:${Math.round(Math.max(0.06, Math.min(1, v)) * 100)}%"></span></i>`;
    const guns = PRIMARIES.map((id) => {
      const w = fitWeapon(id, c.attach[id]);
      return `<button class="card gun ${c.primary === id ? 'on' : ''}" data-do="choose" data-key="primary" data-value="${id}"><b>${w.name}</b><small>${w.cls}</small>
        ${bar('Damage', (w.damage * (w.pellets || 1)) / 130)}${bar('Fire rate', w.rpm / 900)}${bar('Range', w.far / 80)}${bar('Handling', (0.44 - w.adsTime) / 0.32)}</button>`;
    }).join('');
    const fitted = fitWeapon(c.primary, c.attach[c.primary]);
    const slots = Object.entries(ATTACHMENTS)
      .filter(([slot]) => !(slot === 'optic' && c.primary === 'longbow'))
      .map(([slot, group]) => {
        const chips = Object.entries(group.options)
          .map(([id, o]) => `<button data-do="attach" data-key="${slot}" data-value="${id}" class="${fitted.attach[slot] === id ? 'on' : ''}" title="${o.desc}">${o.name}</button>`)
          .join('');
        return `<div class="slot"><span>${group.name}</span><div class="chips">${chips}</div><small>${group.options[fitted.attach[slot]].desc}</small></div>`;
      })
      .join('');
    const tac = Object.values(TACTICALS).map((t) => [t.id, `${t.name} ×${t.count}`]);
    const perks = Object.entries(PERKS)
      .map(([id, p]) => `<button class="card ${c.perk === id ? 'on' : ''}" data-do="choose" data-key="perk" data-value="${id}"><b>${p.name}</b><small>${p.desc}</small></button>`)
      .join('');
    return `<h3>Primary weapon</h3><div class="grid guns">${guns}</div>
      <h3>Gunsmith · ${fitted.name}</h3>${slots}
      <h3>Perk</h3><div class="grid guns">${perks}</div>
      <h3>Tactical grenade</h3>${this.chips('tactical', tac)}
      <p class="note">Every loadout also carries the Pike .45, two frags and a knife. Changes apply when you next spawn.</p>`;
  }

  careerHtml() {
    const c = store.career;
    const l = levelInfo(c.xp);
    const kd = c.deaths ? (c.kills / c.deaths).toFixed(2) : c.kills.toFixed(2);
    const stat = (n, v) => `<div><b>${v}</b><span>${n}</span></div>`;
    return `<div class="rank"><b>Level ${l.level} · ${l.rank}</b><div class="xpbar"><span style="width:${(l.into / l.need) * 100}%"></span></div><small>${l.into} / ${l.need} XP</small></div>
      <div class="stats">${stat('Matches', c.matches)}${stat('Wins', c.wins)}${stat('Losses', c.losses)}${stat('Kills', c.kills)}${stat('Deaths', c.deaths)}${stat('K/D', kd)}${stat('Headshots', c.headshots)}${stat('Best streak', c.bestStreak)}</div>
      <p class="note">Progress is saved in this browser.</p>`;
  }

  renderMain() {
    const l = levelInfo(store.career.xp);
    const tabs = [['play', 'Play'], ['loadout', 'Loadout'], ['settings', 'Settings'], ['controls', 'Controls'], ['career', 'Career']];
    const body = {
      play: () => this.playHtml(), loadout: () => this.loadoutHtml(), settings: () => this.settingsHtml(),
      controls: () => this.controlsHtml(), career: () => this.careerHtml(),
    }[this.tab]();
    const scroll = $('menu-body')?.scrollTop || 0;
    $('menu').innerHTML = `<div class="panel">
      <header><h1>RENFILLE</h1><div class="badge">Lv ${l.level} <small>${l.rank}</small></div></header>
      <nav>${tabs.map(([id, n]) => `<button data-do="tab" data-value="${id}" class="${this.tab === id ? 'on' : ''}">${n}</button>`).join('')}</nav>
      <section id="menu-body">${body}</section></div>`;
    $('menu-body').scrollTop = scroll;
  }

  main() {
    $('pause').hidden = true;
    $('end').hidden = true;
    $('menu').hidden = false;
    this.renderMain();
  }

  renderPause(open) {
    const scroll = $('pause').firstElementChild?.scrollTop || 0;
    $('pause').innerHTML = `<div class="panel small">
      <h2>Paused</h2>
      <button class="start" data-do="resume">Resume</button>
      <div class="pair"><button class="ghost" data-do="start">Restart match</button><button class="ghost" data-do="quit">Main menu</button></div>
      <details ${open === 'loadout' ? 'open' : ''}><summary>Loadout</summary>${this.loadoutHtml()}</details>
      <details ${open === 'settings' ? 'open' : ''}><summary>Settings</summary>${this.settingsHtml()}</details>
      <details><summary>Controls</summary>${this.controlsHtml()}</details></div>`;
    $('pause').firstElementChild.scrollTop = scroll;
  }

  pause() {
    this.renderPause();
    $('pause').hidden = false;
  }

  hide() {
    $('menu').hidden = true;
    $('pause').hidden = true;
    $('end').hidden = true;
  }

  end(match, result) {
    const { outcome, gained, before, after, lines } = result;
    const title = outcome === 'win' ? 'Victory' : outcome === 'loss' ? 'Defeat' : 'Draw';
    const a = levelInfo(before);
    const b = levelInfo(after);
    $('end').innerHTML = `<div class="panel">
      <h2 class="${outcome}">${title}</h2>
      <p class="final"><b class="ally">${match.mode.score[match.player.team]}</b> – <b class="foe">${match.mode.score[1 - match.player.team]}</b></p>
      ${match.mode.respawn ? `<p class="ground">From holding ground: <b class="ally">${match.mode.ground[match.player.team]}</b> – <b class="foe">${match.mode.ground[1 - match.player.team]}</b></p>` : ''}
      <div class="boards ${match.teamSize > 5 ? 'split' : ''}">${scoreboardHtml(match)}</div>
      <div class="rank"><b>+${gained} XP · Level ${b.level} ${esc(b.rank)}${b.level > a.level ? ' · LEVEL UP' : ''}</b>
        <div class="xpbar"><span style="width:${(b.into / b.need) * 100}%"></span></div><small>${lines.map(esc).join(' · ')}</small></div>
      <div class="pair"><button class="start" data-do="start">Play again</button><button class="ghost" data-do="quit">Main menu</button></div></div>`;
    $('end').hidden = false;
  }
}
