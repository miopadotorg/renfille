// In-match interface: a 2D overlay canvas for the crosshair, markers and
// minimap, plus DOM panels for everything textual.
import * as THREE from 'three';
import { clamp, wrapAngle, dist3 } from '../core/math.js';
import { STREAKS } from '../sim/match.js';
import { MODES } from '../sim/modes.js';
import { WEAPONS } from '../sim/weapons.js';

const BLUE = '#39c6ff';
const RED = '#ff5a36';
const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const WEAPON_NAMES = { knife: 'Knife', frag: 'Frag', barrage: 'Mortar' };
export const weaponName = (id) => WEAPONS[id]?.name || WEAPON_NAMES[id] || id;

export function scoreboardHtml(match) {
  const me = match.player;
  const table = (team, title) => {
    const rows = match.soldiers
      .filter((s) => s.team === team)
      .sort((a, b) => b.score - a.score)
      .map((s) => `<tr class="${s === me ? 'me' : ''} ${s.alive ? '' : 'dead'}"><td>${esc(s.name)}</td><td>${s.score}</td><td>${s.kills}</td><td>${s.deaths}</td><td>${s.assists}</td></tr>`)
      .join('');
    return `<table class="team${team === (me?.team ?? 0) ? 0 : 1}${match.teamSize > 5 ? ' crowd' : ''}"><caption><span>${title}</span><b>${match.mode.score[team]}</b></caption>
      <thead><tr><th>Operator</th><th>Score</th><th>K</th><th>D</th><th>A</th></tr></thead><tbody>${rows}</tbody></table>`;
  };
  const mine = me?.team ?? 0;
  return table(mine, 'Your squad') + table(1 - mine, 'Hostiles');
}

export class Hud {
  constructor(settings) {
    this.settings = settings;
    this.root = $('hud');
    this.canvas = $('overlay');
    this.g = this.canvas.getContext('2d');
    this.radar = $('minimap');
    this.rg = this.radar.getContext('2d');
    this.v = new THREE.Vector3();
    this.reset();
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = this.w * dpr;
    this.canvas.height = this.h * dpr;
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  reset(match) {
    this.hit = { t: 0, kill: false, head: false };
    this.damage = [];
    this.vignette = 0;
    this.flash = 0;
    this.pings = new Map();
    this.medals = [];
    this.medalT = 0;
    this.xpTotal = 0;
    this.xpT = 0;
    this.cache = {};
    this.bannerT = 0;
    $('feed').innerHTML = '';
    $('medals').innerHTML = '';
    $('xp').textContent = '';
    $('radio').innerHTML = '';
    $('banner').className = '';
    $('death').hidden = true;
    $('scoreboard').hidden = true;
    if (match) this.prepareMap(match.map);
  }

  // Pre-render the level footprint for the minimap.
  prepareMap(map) {
    const s = 6;
    const c = document.createElement('canvas');
    c.width = map.halfW * 2 * s;
    c.height = map.halfD * 2 * s;
    const g = c.getContext('2d');
    g.fillStyle = 'rgba(20,28,36,0.85)';
    g.fillRect(0, 0, c.width, c.height);
    if (map.terrain) {
      for (let x = -map.halfW; x < map.halfW; x++) {
        for (let z = -map.halfD; z < map.halfD; z++) {
          g.fillStyle = `rgba(150,170,185,${Math.min(0.3, map.terrain.heightAt(x + 0.5, z + 0.5) * 0.07)})`;
          g.fillRect((x + map.halfW) * s, (z + map.halfD) * s, s, s);
        }
      }
    }
    for (const b of [...map.boxes].sort((p, q) => p.y1 - q.y1)) {
      if (b.hidden) continue;
      const base = map.terrain ? map.terrain.heightAt((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2) : 0;
      const tall = b.y1 - base > 1.5;
      g.fillStyle = b.y0 - base > 2 ? 'rgba(130,150,165,0.25)' : tall ? '#9fb0bd' : '#5d6e7c';
      g.fillRect((b.x0 + map.halfW) * s, (b.z0 + map.halfD) * s, (b.x1 - b.x0) * s, (b.z1 - b.z0) * s);
    }
    this.mapImage = c;
    this.mapScale = s;
    this.map = map;
  }

  set(id, value) {
    if (this.cache[id] === value) return;
    this.cache[id] = value;
    $(id).innerHTML = value;
  }

  show(on) {
    this.root.hidden = !on;
  }

  hitmarker(kill, head) {
    this.hit = { t: kill ? 0.45 : 0.2, kill, head };
  }

  hurt(from, amount) {
    this.vignette = Math.min(1, this.vignette + amount / 55);
    if (from) this.damage.push({ x: from.x, z: from.z, t: 1.4 });
  }

  blind(time) {
    this.flash = Math.max(this.flash, time);
  }

  ping(id) {
    this.pings.set(id, 1.6);
  }

  feed(e, me) {
    const cls = (s) => (s ? (s.team === me.team ? 'ally' : 'foe') : '');
    const mine = e.killer === me || e.victim === me;
    const row = document.createElement('div');
    row.className = mine ? 'mine' : '';
    const killer = e.killer ? `<b class="${cls(e.killer)}">${esc(e.killer.name)}</b>` : '';
    row.innerHTML = `${killer}<i>${esc(weaponName(e.weapon))}${e.headshot ? ' ◎' : ''}</i><b class="${cls(e.victim)}">${esc(e.victim.name)}</b>`;
    const feed = $('feed');
    feed.prepend(row);
    while (feed.children.length > 5) feed.lastChild.remove();
    setTimeout(() => row.remove(), 6000);
  }

  radio(call) {
    const row = document.createElement('div');
    row.innerHTML = `<b>${esc(call.name)}</b>${esc(call.text)}`;
    const box = $('radio');
    box.append(row);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => row.remove(), 4000);
  }

  medal(names) {
    this.medals.push(...names);
  }

  xp(points, label) {
    this.xpTotal = this.xpT > 0 ? this.xpTotal + points : points;
    this.xpT = 1.8;
    $('xp').innerHTML = `+${this.xpTotal}${label ? ` <small>${esc(label)}</small>` : ''}`;
  }

  banner(title, sub = '', tone = '', seconds = 2.2) {
    const el = $('banner');
    el.innerHTML = `<b>${esc(title)}</b><span>${esc(sub)}</span>`;
    el.className = `on ${tone}`;
    this.bannerT = seconds;
  }

  death(info) {
    const el = $('death');
    if (!info) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    this.deathInfo = info;
    $('death-by').innerHTML = info.killer
      ? `Taken out by <b class="foe">${esc(info.killer.name)}</b> · ${esc(weaponName(info.weapon))}${info.headshot ? ' · headshot' : ''}<br><small>${Math.round(info.dist || 0)} m · ${info.killer.alive ? `they had ${Math.ceil(info.killer.hp)} health left` : 'they went down too'}</small>`
      : 'You are down';
  }

  deathTimer(text) {
    this.set('death-timer', text);
  }

  scoreboard(match, open) {
    const el = $('scoreboard');
    el.hidden = !open;
    if (open) this.set('scoreboard', scoreboardHtml(match));
  }

  project(camera, x, y, z) {
    const v = this.v.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
    const behind = v.z > -0.1;
    const view = { x: v.x, y: v.y };
    v.applyMatrix4(camera.projectionMatrix);
    return { x: ((v.x + 1) / 2) * this.w, y: ((1 - v.y) / 2) * this.h, behind, view };
  }

  update(dt, ctx) {
    const { match, me, camera, yaw, viewScoped, spectating, order, fps } = ctx;
    const g = this.g;
    const { w, h } = this;
    g.clearRect(0, 0, w, h);
    const mode = match.mode;
    const team = me.team;
    const viewer = spectating || me;

    // Score and clock.
    const t = Math.max(0, Math.ceil(mode.timeLeft));
    this.set('score-us', String(mode.score[team]));
    this.set('score-them', String(mode.score[1 - team]));
    this.set('clock', `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`);
    const def = MODES.find((m) => m.id === match.opts.modeId);
    this.set('modeline', `${esc(def.name)} · ${mode.round ? `Round ${mode.round} · first to ${mode.limit}` : `first to ${mode.limit}`}${mode.overtime ? ' · OVERTIME' : ''}`);
    $('bar-us').style.width = `${Math.min(100, (mode.score[team] / mode.limit) * 100)}%`;
    $('bar-them').style.width = `${Math.min(100, (mode.score[1 - team] / mode.limit) * 100)}%`;
    const alive = [0, 1].map((k) => match.soldiers.filter((s) => s.team === k).map((s) => `<i class="${s.alive ? '' : 'off'}"></i>`).join(''));
    $('top').classList.toggle('crowd', match.teamSize > 5);
    this.set('pips-us', mode.respawn ? '' : alive[team]);
    this.set('pips-them', mode.respawn ? '' : alive[1 - team]);

    // Health and ammo.
    const hp = Math.max(0, Math.ceil(viewer.hp));
    this.set('hp', String(hp));
    $('hpfill').style.width = `${hp}%`;
    $('hpfill').classList.toggle('low', hp < 40);
    $('armorfill').style.width = `${Math.max(0, viewer.armor)}%`;
    const weapon = viewer.weapons?.[viewer.current];
    if (weapon) {
      this.set('wname', esc(weapon.def.name));
      this.set('mag', String(weapon.mag));
      this.set('reserve', String(weapon.reserve));
      $('mag').classList.toggle('low', weapon.mag <= weapon.def.mag * 0.25);
      const tac = viewer.loadout.tactical;
      this.set('kit', `<span>G · Frag ×${viewer.grenades}</span><span>Q · ${tac === 'smoke' ? 'Smoke' : 'Flash'} ×${viewer.tacticals}</span>`);
      let hint = '';
      if (viewer.reloading > 0) hint = 'Reloading';
      else if (weapon.mag === 0 && weapon.reserve === 0) hint = 'No ammo · press 2';
      else if (weapon.mag <= weapon.def.mag * 0.2) hint = 'R to reload';
      const drop = viewer.alive && match.dropNear(viewer);
      const canTake = !!drop && !viewer.weapons.some((w) => w.def.id === drop.weapon);
      document.body.classList.toggle('can-take', canTake);
      if (canTake) hint = `${document.body.classList.contains('touch') ? 'Take' : 'E · Pick up'} ${weaponName(drop.weapon)}`;
      this.set('hint', hint);
    }
    this.set('streaks', STREAKS.map((s, i) => {
      const ready = me.rewards?.has(s.id);
      return `<div class="${ready ? 'ready' : ''}"><kbd>${i + 3}</kbd>${esc(s.name)}<small>${ready ? 'READY' : `${Math.min(me.streak, s.kills)}/${s.kills}`}</small></div>`;
    }).join(''));
    this.set('order', order === 'follow' ? 'Squad: on me' : order === 'hold' ? 'Squad: hold position' : 'Squad: free');
    this.set('fps', this.settings.showFps ? `${fps} fps` : '');

    const ads = viewer.adsT || 0;

    // Objective markers.
    for (const z of mode.zones) {
      const p = this.project(camera, z.x, z.y + 2.4, z.z);
      let { x, y } = p;
      const pad = 46;
      if (p.behind || x < pad || x > w - pad || y < pad || y > h - pad) {
        const a = Math.atan2(-p.view.y, p.view.x);
        x = clamp(w / 2 + Math.cos(a) * w, pad, w - pad);
        y = clamp(h / 2 + Math.sin(a) * w, pad + 60, h - pad - 90);
      }
      const color = z.contested ? '#ffd23f' : z.owner < 0 ? '#e8edf2' : z.owner === team ? BLUE : RED;
      g.globalAlpha = Math.hypot(x - w / 2, y - h / 2) < 70 ? 0.3 : 0.92;
      g.fillStyle = 'rgba(10,14,20,0.65)';
      g.strokeStyle = color;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(x, y - 15);
      g.lineTo(x + 15, y);
      g.lineTo(x, y + 15);
      g.lineTo(x - 15, y);
      g.closePath();
      g.fill();
      g.stroke();
      if (z.cap > 0) {
        g.strokeStyle = z.capTeam === team ? BLUE : RED;
        g.lineWidth = 4;
        g.beginPath();
        g.arc(x, y, 20, -Math.PI / 2, -Math.PI / 2 + z.cap * Math.PI * 2);
        g.stroke();
      }
      g.fillStyle = color;
      g.font = 'bold 14px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(z.name, x, y + 1);
      g.font = '11px system-ui, sans-serif';
      g.fillText(`${Math.round(Math.hypot(z.x - viewer.pos.x, z.z - viewer.pos.z))}m`, x, y + 28);
      g.globalAlpha = 1;
    }

    // Squad name tags.
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    for (const s of match.soldiers) {
      if (s === viewer || s.team !== team || !s.alive) continue;
      const p = this.project(camera, s.pos.x, s.pos.y + s.height + 0.35, s.pos.z);
      if (p.behind) continue;
      g.globalAlpha = match.world.lineOfSight(viewer.eye(), s.chest()) ? 0.95 : 0.45;
      g.fillStyle = BLUE;
      g.font = '600 12px system-ui, sans-serif';
      g.fillText(s.name, p.x, p.y - 8);
      g.beginPath();
      g.moveTo(p.x - 5, p.y - 4);
      g.lineTo(p.x + 5, p.y - 4);
      g.lineTo(p.x, p.y + 2);
      g.fill();
      if (s.hp < 100) {
        g.fillStyle = s.hp < 40 ? RED : BLUE;
        g.fillRect(p.x - 16, p.y - 24, (32 * s.hp) / 100, 3);
      }
      g.globalAlpha = 1;
    }

    const cx = w / 2;
    const cy = h / 2;

    // Crosshair.
    if (me.alive && !viewScoped) {
      const hot = this.enemyUnderCrosshair(match, me);
      const vf = (camera.fov * Math.PI) / 360;
      const gap = clamp((Math.tan(me.spread()) / Math.tan(vf)) * (h / 2), 3, 90);
      const a = clamp(1 - ads * 1.6, 0, 1) * (me.sprinting ? 0.25 : 1) * (me.weapon.def.sight === 'scope' ? 0.25 : 1);
      if (a > 0.02) {
        g.globalAlpha = a;
        for (const [color, width] of [['rgba(0,0,0,0.7)', 4], [hot ? RED : '#f4f8fc', 2]]) {
          g.strokeStyle = color;
          g.lineWidth = width;
          g.beginPath();
          const len = me.weapon.def.pellets ? 5 : 8;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            g.moveTo(cx + dx * gap, cy + dy * gap);
            g.lineTo(cx + dx * (gap + len), cy + dy * (gap + len));
          }
          g.stroke();
        }
        g.globalAlpha = 1;
      }
    }

    // Hit marker.
    this.hit.t -= dt;
    if (this.hit.t > 0) {
      const size = this.hit.kill ? 15 : 11;
      g.strokeStyle = this.hit.kill ? '#ff3b30' : this.hit.head ? '#ffd23f' : '#ffffff';
      g.lineWidth = this.hit.kill ? 3 : 2;
      g.beginPath();
      for (const [dx, dy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        g.moveTo(cx + dx * 5, cy + dy * 5);
        g.lineTo(cx + dx * size, cy + dy * size);
      }
      g.stroke();
    }

    // Where the damage came from.
    this.damage = this.damage.filter((d) => (d.t -= dt) > 0);
    for (const d of this.damage) {
      const rel = wrapAngle(Math.atan2(-(d.x - viewer.pos.x), -(d.z - viewer.pos.z)) - yaw);
      const a = -rel - Math.PI / 2;
      g.strokeStyle = `rgba(255,60,40,${Math.min(0.9, d.t)})`;
      g.lineWidth = 9;
      g.beginPath();
      g.arc(cx, cy, Math.min(w, h) * 0.17, a - 0.32, a + 0.32);
      g.stroke();
    }

    // Grenade warning.
    for (const p of match.projectiles) {
      if (p.kind !== 'frag' || Math.hypot(p.x - viewer.pos.x, p.z - viewer.pos.z) > 7) continue;
      const rel = wrapAngle(Math.atan2(-(p.x - viewer.pos.x), -(p.z - viewer.pos.z)) - yaw);
      const x = cx - Math.sin(rel) * 110;
      const y = cy - Math.cos(rel) * 110;
      g.fillStyle = '#ffb020';
      g.beginPath();
      g.arc(x, y, 13, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#1a1206';
      g.font = 'bold 16px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('!', x, y + 1);
    }

    // Screen effects.
    this.vignette = Math.max(0, this.vignette - dt * 0.8);
    const low = viewer.alive ? clamp((55 - viewer.hp) / 55, 0, 1) : 0;
    $('vignette').style.opacity = String(Math.min(1, this.vignette + low * 0.85));
    this.flash = Math.max(0, this.flash - dt);
    $('flash').style.opacity = String(clamp(this.flash / 1.2, 0, 0.97));
    $('scope').hidden = !viewScoped;
    $('scope').classList.toggle('x4', ctx.scopeZoom === 'scope4');

    // Medals and banners, one at a time.
    this.medalT -= dt;
    if (this.medalT <= 0 && this.medals.length) {
      const name = this.medals.shift();
      const el = document.createElement('div');
      el.textContent = name;
      $('medals').innerHTML = '';
      $('medals').append(el);
      this.medalT = 0.9;
      ctx.audio?.play('medal', { volume: 0.5 });
    } else if (this.medalT < -0.8) {
      this.set('medals', '');
      this.medalT = 0;
      this.cache.medals = undefined;
    }
    this.xpT -= dt;
    $('xp').style.opacity = String(clamp(this.xpT, 0, 1));
    this.bannerT -= dt;
    if (this.bannerT <= 0) $('banner').className = '';

    this.drawRadar(dt, match, viewer, yaw);
  }

  enemyUnderCrosshair(match, me) {
    const o = me.eye();
    const d = me.aimDir();
    for (const s of match.soldiers) {
      if (!s.alive || s.team === me.team) continue;
      const c = s.chest();
      const t = (c.x - o.x) * d.x + (c.y - o.y) * d.y + (c.z - o.z) * d.z;
      if (t < 0) continue;
      const miss = Math.hypot(o.x + d.x * t - c.x, (o.y + d.y * t - c.y) * 0.45, o.z + d.z * t - c.z);
      if (miss < 0.4 && dist3(o, c) < 60 && match.canSee(o, c)) return true;
    }
    return false;
  }

  drawRadar(dt, match, me, yaw) {
    const g = this.rg;
    const size = this.radar.width;
    const c = size / 2;
    const zoom = size / 30; // pixels per metre
    g.clearRect(0, 0, size, size);
    g.save();
    g.beginPath();
    g.arc(c, c, c - 2, 0, Math.PI * 2);
    g.clip();
    g.fillStyle = 'rgba(8,12,18,0.72)';
    g.fillRect(0, 0, size, size);
    g.translate(c, c);
    g.rotate(yaw);
    g.scale(zoom, zoom);
    g.translate(-me.pos.x, -me.pos.z);
    g.drawImage(this.mapImage, -this.map.halfW, -this.map.halfD, this.map.halfW * 2, this.map.halfD * 2);

    for (const z of match.mode.zones) {
      g.strokeStyle = z.owner < 0 ? '#fff' : z.owner === me.team ? BLUE : RED;
      g.lineWidth = 0.35;
      g.beginPath();
      g.arc(z.x, z.z, z.r, 0, Math.PI * 2);
      g.stroke();
    }

    for (const [id, t] of this.pings) {
      if (t - dt <= 0) this.pings.delete(id);
      else this.pings.set(id, t - dt);
    }
    const arrow = (s, color, alpha) => {
      g.save();
      g.translate(s.pos.x, s.pos.z);
      g.rotate(-s.yaw);
      g.globalAlpha = alpha;
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(0, -1.05);
      g.lineTo(0.7, 0.75);
      g.lineTo(0, 0.35);
      g.lineTo(-0.7, 0.75);
      g.closePath();
      g.fill();
      g.restore();
    };
    for (const s of match.soldiers) {
      if (!s.alive || s === me) continue;
      if (s.team === me.team) arrow(s, BLUE, 1);
      else if (match.recon[me.team] > 0 && s.perk !== 'ghost') arrow(s, RED, 1);
      else if (this.pings.has(s.id)) {
        g.globalAlpha = Math.min(1, this.pings.get(s.id));
        g.fillStyle = RED;
        g.beginPath();
        g.arc(s.pos.x, s.pos.z, 0.65, 0, Math.PI * 2);
        g.fill();
        g.globalAlpha = 1;
      }
    }
    g.restore();

    // The viewer, always pointing up.
    g.fillStyle = '#fff';
    g.beginPath();
    g.moveTo(c, c - 8);
    g.lineTo(c + 6, c + 6);
    g.lineTo(c, c + 3);
    g.lineTo(c - 6, c + 6);
    g.fill();
    g.strokeStyle = match.recon[me.team] > 0 ? '#7cf29a' : 'rgba(255,255,255,0.35)';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(c, c, c - 2, 0, Math.PI * 2);
    g.stroke();
    // North marker.
    const nx = c + Math.sin(yaw) * (c - 11);
    const ny = c - Math.cos(yaw) * (c - 11);
    g.fillStyle = '#ffd23f';
    g.font = 'bold 12px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('N', nx, ny);
  }
}
