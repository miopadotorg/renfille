// Main menu, pause and end-of-match screens.
import { MODES } from '../sim/modes.js';
import { MAX_TEAM } from '../sim/match.js';
import { MAP_LIST, MAPS, SEEDED } from '../sim/maps/index.js';
import { WEAPONS, PRIMARIES, TACTICALS, ATTACHMENTS, PERKS, fitWeapon } from '../sim/weapons.js';
import { SKILLS } from '../sim/bot.js';
import { store, save, levelInfo, DEFAULT_SETTINGS } from './storage.js';
import { esc, scoreboardHtml } from './hud.js';

const $ = (id) => document.getElementById(id);

const LOGO = '<svg viewBox="0 0 48 48" aria-hidden="true"><g class="ring" fill="none" stroke="#3fc8ff" stroke-width="2.5"><path d="M24 7a17 17 0 0 1 17 17"/><path d="M24 41A17 17 0 0 1 7 24"/></g><path d="M24 2v12M24 34v12M2 24h12M34 24h12" stroke="#ff6a2b" stroke-width="3"/><path d="M24 18l6 6-6 6-6-6z" fill="#eef3f9"/></svg>';
const icon = (paths) => `<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
const MODE_ICONS = {
  tdm: icon('<circle cx="12" cy="12" r="7"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6"/>'),
  dom: icon('<path d="M6 22V3h11l-2.5 4.5L17 12H6"/>'),
  hill: icon('<path d="M12 2l9 5v10l-9 5-9-5V7z"/><circle cx="12" cy="12" r="3"/>'),
  elim: icon('<path d="M12 2l8 3v6c0 5-3.4 9-8 11-4.6-2-8-6-8-11V5z"/><path d="M9 9l6 6M15 9l-6 6"/>'),
};
const GRAPHICS = [['auto', 'Auto'], ['low', 'Low (fastest)'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']];
const TABS = [['play', 'Play'], ['loadout', 'Loadout'], ['settings', 'Settings'], ['controls', 'Controls'], ['career', 'Career']];

// Runs the numbers marked data-count up from nothing.
function countUp(root) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const el of root.querySelectorAll('[data-count]')) {
    const to = Number(el.dataset.count);
    const t0 = performance.now();
    const step = (now) => {
      const k = Math.min(1, Math.max(0, (now - t0) / 900));
      el.textContent = Math.round(to * (1 - (1 - k) ** 3));
      if (k < 1 && el.isConnected) requestAnimationFrame(step);
    };
    el.textContent = '0';
    requestAnimationFrame(step);
  }
}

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
  ['Q', 'Smoke or flash'], ['3 / 4 / 5', 'Killstreak rewards'], ['T', 'Squad order: follow me, or hold here'],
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
    // The tab on screen, so that only a change of tab is animated.
    this.shown = null;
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
    // The box beside Deploy says what is running.
    if (key === 'quality' && !$('menu').hidden) this.renderMain();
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
    const modes = MODES.map((m) => `<button class="card mode ${c.mode === m.id ? 'on' : ''}" data-do="choose" data-key="mode" data-value="${m.id}">${MODE_ICONS[m.id] || ''}<b>${m.name}</b><small>${m.desc}</small></button>`).join('');
    const maps = MAP_LIST.map((m) => `<button class="card map ${c.map === m.id ? 'on' : ''}" data-do="choose" data-key="map" data-value="${m.id}"><span class="shot"><img src="${SEEDED.has(m.id) ? this.arena(m.id).thumb : this.thumbs[m.id]}" alt=""></span><b>${m.name}</b></button>`).join('');
    const about = MAP_LIST.find((m) => m.id === c.map).desc;
    const seedRow = SEEDED.has(c.map)
      ? `<div class="seed"><b>${this.arena(c.map).name}</b><label>Seed <input type="number" data-seed value="${c.mapSeed}" min="0" max="999999"></label><button data-do="reroll">New arena</button></div>`
      : '';
    const skills = Object.entries(SKILLS).map(([id, s]) => [id, s.label]);
    // The big map takes far larger teams than the arenas do.
    const most = MAP_LIST.find((m) => m.id === c.map)?.maxTeam || MAX_TEAM;
    const sizes = most > MAX_TEAM ? [1, 5, 10, 25, 50, 100, 150, 200, most] : [1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30, 40, most];
    if (c.teamSize !== 'random' && Number(c.teamSize) > most) {
      c.teamSize = String(most);
      save();
    }
    return `<h3>Mode</h3><div class="grid modes">${modes}</div>
      <h3>Team size</h3>${this.chips('teamSize', [['random', 'Random'], ...sizes.map((n) => [String(n), `${n}v${n}`])])}
      <h3>Map</h3><div class="grid maps">${maps}</div><p class="note">${about}</p>${seedRow}
      <div class="row">
        <div><h3>Enemy bots</h3>${this.chips('difficulty', skills)}</div>
        <div><h3>Your squad</h3>${this.chips('ally', [['match', 'Same'], ...skills])}</div>
      </div>`;
  }

  // Graphics sit beside Deploy, where someone whose game lags will find them.
  graphicsHtml() {
    const chosen = store.settings.quality;
    const { running, fps, software } = this.actions.graphics();
    const name = running[0].toUpperCase() + running.slice(1);
    const options = GRAPHICS.map(([id, label]) => `<option value="${id}" ${chosen === id ? 'selected' : ''}>${id === 'auto' && chosen === 'auto' ? `Auto · ${name}` : label}</option>`).join('');
    // No setting here can make up for a browser that leaves the graphics card idle.
    const tip = software ? 'Your browser is drawing without the graphics card. Turn on hardware acceleration in its settings, then restart it.' : 'Lagging? Pick Low.';
    const label = software ? '⚠ Graphics card not used' : `Graphics${fps ? ` · ${fps} fps` : ''}`;
    return `<label class="gfx${software ? ' warn' : ''}" title="${tip}"><span>${label}</span><select data-setting="quality">${options}</select></label>`;
  }

  loadoutHtml() {
    const c = store.choice;
    const bar = (label, v) => `<i><em>${label}</em><s><span style="width:${Math.round(Math.max(0.06, Math.min(1, v)) * 100)}%"></span></s></i>`;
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
    const body = {
      play: () => this.playHtml(), loadout: () => this.loadoutHtml(), settings: () => this.settingsHtml(),
      controls: () => this.controlsHtml(), career: () => this.careerHtml(),
    }[this.tab]();
    const enter = this.shown !== this.tab;
    const arrive = this.shown === null;
    this.shown = this.tab;
    const scroll = enter ? 0 : $('menu-body')?.scrollTop || 0;
    const c = store.choice;
    const most = MAP_LIST.find((m) => m.id === c.map)?.maxTeam || MAX_TEAM;
    const size = c.teamSize === 'random' ? `Random size, up to ${most} v ${most}` : `${Math.min(Number(c.teamSize), most)} v ${Math.min(Number(c.teamSize), most)}`;
    $('menu').innerHTML = `<div class="panel ${arrive ? 'arrive' : ''}">
      <header><div class="brand">${LOGO}<div><h1>RENFILLE</h1><small>Tactical bot warfare</small></div></div>
        <div class="badge"><div><b>${l.rank}</b><small>${l.into} / ${l.need} XP</small></div><span class="level" style="--p:${l.into / l.need}">${l.level}</span></div></header>
      <nav>${TABS.map(([id, n]) => `<button data-do="tab" data-value="${id}" class="${this.tab === id ? 'on' : ''}">${n}</button>`).join('')}</nav>
      <section id="menu-body" class="${enter ? 'enter' : ''}">${body}</section>
      <footer class="deploy"><div><b>${MODES.find((m) => m.id === c.mode).name} · ${this.mapName()}</b><span>${size} · ${WEAPONS[c.primary].name} · ${SKILLS[c.difficulty].label} bots</span></div>
        ${this.graphicsHtml()}<button class="start" data-do="start">Deploy</button></footer></div>`;
    $('menu-body').scrollTop = scroll;
  }

  main() {
    $('pause').hidden = true;
    $('end').hidden = true;
    $('menu').hidden = false;
    this.shown = null;
    this.renderMain();
  }

  renderPause(open, arrive = false) {
    const scroll = $('pause').firstElementChild?.scrollTop || 0;
    $('pause').innerHTML = `<div class="panel small ${arrive ? 'arrive' : ''}">
      <h2>Paused</h2>
      <button class="start" data-do="resume">Resume</button>
      <div class="pair"><button class="ghost" data-do="start">Restart match</button><button class="ghost" data-do="quit">Main menu</button></div>
      <details ${open === 'loadout' ? 'open' : ''}><summary>Loadout</summary>${this.loadoutHtml()}</details>
      <details ${open === 'settings' ? 'open' : ''}><summary>Settings</summary>${this.settingsHtml()}</details>
      <details><summary>Controls</summary>${this.controlsHtml()}</details></div>`;
    $('pause').firstElementChild.scrollTop = scroll;
  }

  pause() {
    this.renderPause(undefined, true);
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
      <p class="final"><b class="ally" data-count="${match.mode.score[match.player.team]}">${match.mode.score[match.player.team]}</b><i>–</i><b class="foe" data-count="${match.mode.score[1 - match.player.team]}">${match.mode.score[1 - match.player.team]}</b></p>
      ${match.mode.respawn ? `<p class="ground">From holding ground: <b class="ally">${match.mode.ground[match.player.team]}</b> – <b class="foe">${match.mode.ground[1 - match.player.team]}</b></p>` : ''}
      <div class="boards ${match.teamSize > 5 ? 'split' : ''}">${scoreboardHtml(match)}</div>
      <div class="rank"><b>+${gained} XP · Level ${b.level} ${esc(b.rank)}${b.level > a.level ? ' · LEVEL UP' : ''}</b>
        <div class="xpbar"><span style="width:${(b.into / b.need) * 100}%"></span></div><small>${lines.map(esc).join(' · ')}</small></div>
      <div class="pair"><button class="start" data-do="start">Play again</button><button class="ghost" data-do="quit">Main menu</button></div></div>`;
    $('end').hidden = false;
    countUp($('end'));
  }
}
