import * as THREE from 'three';
import { Match, loadLevel } from '../sim/match.js';
import { startPlanner } from './threads.js';
import { startLevel, gpuName, isSoftware, retune } from './quality.js';
import { setPlain, shade } from './lite.js';
import { DropFx } from './dropfx.js';
import { WAIT_TIME } from '../sim/drop.js';
import { MODES } from '../sim/modes.js';
import { clamp, damp, lerp, wrapAngle, anglesTo, dist3 } from '../core/math.js';
import { buildLevel } from './scene.js';
import { SoldierModel, setSoldierDetail, soldierSamples, Corpse, Crowd } from './characters.js';
import { MAP_LIST } from '../sim/maps/index.js';
import { Visibility } from './visibility.js';
import { PRIMARIES } from '../sim/weapons.js';
import { Viewmodel } from './viewmodel.js';
import { Effects } from './effects.js';
import { ParticleSim } from './particles.js';
import { Audio } from './audio.js';
import { Input } from './input.js';
import { Hud } from './hud.js';
import { Menu } from './menu.js';
import { store, save } from './storage.js';
import { Recorder, Replay } from './replay.js';
import { Chatter } from './chatter.js';
import { TouchControls, isTouchDevice } from './touch.js';
import { Post } from './post.js';
import { Showcase } from './showcase.js';
import { AssetStore } from './assets.js';
import { weaponName } from './hud.js';

const STEP = 1 / 60;
const SHADOW_ONLY = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
const QUALITY = ['low', 'medium', 'high', 'ultra'];
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// Who commands what, said as a match begins.
const NUMBERS = ['one', 'two', 'three'];
function briefing(match) {
  const foes = match.command.leaders(1).map((s) => s.name);
  const named = foes.length > 1 ? `${foes.slice(0, -1).join(', ')} and ${foes.at(-1)} command` : `${foes[0]} commands`;
  const n = match.command.squads;
  return `${n > 1 ? `You lead one of your ${NUMBERS[n - 1]} squads` : 'You command'}; ${named} the enemy.`;
}
const METAL = new Set(['metal', 'metalwall', 'rust', 'hazard', 'containerRed', 'containerBlue', 'containerGreen', 'containerOrange', 'tank']);

const canvas = document.getElementById('game');
const params = new URLSearchParams(location.search);

class Game {
  constructor() {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.autoClear = false;
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.08, 600);
    this.camera.rotation.order = 'YXZ';
    this.scene = new THREE.Scene();
    this.audio = new Audio(store.settings);
    this.input = new Input(canvas, store.settings);
    this.hud = new Hud(store.settings);
    this.hud.onMapClose = () => this.closeMap();
    this.viewmodel = new Viewmodel();
    this.recorder = new Recorder();
    this.showcase = new Showcase();
    this.assets = new AssetStore();
    this.self = null;
    this.chatter = new Chatter();
    this.replay = null;
    this.replayCorpses = [];
    this.state = 'menu';
    this.models = [];
    this.corpses = [];
    this.prevPos = [];
    this.acc = 0;
    this.shake = 0;
    this.eyeY = 1.6;
    this.fps = 60;
    // Camera lean and landing.
    this.roll = 0;
    this.dip = 0;
    this.fallSpeed = 0;
    // Set once this round's landing spot has been chosen.
    this.chosen = false;
    this.levelView = 0;
    this.dropFx = new DropFx(this.scene);
    // The frame rate of the last match, shown in the menu.
    this.playedFps = 0;
    this.frames = 0;
    this.fpsT = 0;
    this.clock = 0;
    const gpu = gpuName(this.renderer.getContext());
    this.software = isSoftware(gpu);
    this.autoLevel = clamp(store.gfxLevel ?? startLevel(gpu), 0, 3);
    this.sight = new Visibility();
    // Four threads that work out what the bots see and which way they walk.
    this.planner = startPlanner();
    // Lowered on the fly when frames run slow.
    this.renderScale = 1;
    this.frameCount = 0;
    this.tune = { t: 0, frames: 0, wait: 3 };
    this.damageFx = 0;
    this.motion = { x: 0, y: 0, yaw: 0, pitch: 0 };

    this.menu = new Menu({
      start: () => this.deploy(),
      resume: () => this.resume(),
      quit: () => this.toMenu(),
      previewMap: () => this.startAttract(),
      sound: (n) => {
        this.audio.unlock();
        this.audio.play(n);
        if (this.state === 'menu') this.audio.startMusic();
      },
      settingsChanged: (key) => this.applySettings(key),
      loadoutChanged: () => {
        if (this.match?.player) this.match.opts.loadout = this.loadout();
      },
      graphics: () => ({ running: this.quality(), fps: this.playedFps, software: this.software }),
    });

    this.input.onAction = (a) => this.action(a);
    this.hud.onPick = (p) => this.pickLanding(p);
    this.touch = null;
    if (isTouchDevice() || params.has('touch')) this.enableTouch();
    window.addEventListener('touchstart', () => this.enableTouch(), { passive: true, once: true });
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement && this.state === 'playing' && !this.noLock && (!this.hud.mapOpen || this.hud.picking)) this.pause();
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' || e.code === 'Enter') this.skipReplay();
      if (e.code === 'Escape') {
        if (this.state === 'playing' && this.hud.mapOpen && !this.hud.picking) this.closeMap();
        else if (this.state === 'playing') this.pause();
        else if (this.state === 'paused' && performance.now() - this.pausedAt > 400) this.resume();
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing') this.pause();
    });
    window.addEventListener('pointerdown', () => {
      // Tapping during a killcam skips it.
      if (this.input.usingTouch) this.skipReplay();
    });
    window.addEventListener('beforeunload', (e) => {
      if (this.state === 'playing' && !this.noLock) e.preventDefault();
    });
    window.addEventListener('pointermove', (e) => {
      // Drag beside the menu to turn your operator.
      if (this.state === 'menu' && e.buttons === 1 && (e.target === canvas || e.target.id === 'menu')) this.showcase.drag(e.movementX);
    });
    canvas.addEventListener('click', () => {
      if (this.state === 'playing' && !document.pointerLockElement) this.lock();
    });
    // Browsers only allow sound after a gesture.
    window.addEventListener('pointerdown', () => {
      this.audio.unlock();
      if (this.state === 'menu') this.audio.startMusic();
    });

    this.applySettings('quality');
    this.startAttract();
    this.menu.main();
    this.hud.show(false);
    document.getElementById('loading').hidden = true;
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
    this.assets.init().then(() => this.dressBackdrop());
  }

  enableTouch() {
    if (this.touch) return;
    this.touch = new TouchControls(this.input);
    this.input.usingTouch = true;
    this.noLock = true;
    this.input.requireLock = false;
    document.body.classList.add('touch');
    // Phones start on the lighter graphics setting.
    if (!store.touchTuned) {
      store.touchTuned = true;
      store.settings.quality = 'auto';
      this.autoLevel = Math.min(this.autoLevel, 1);
      save();
      this.applySettings('quality');
    }
    this.touch.show(this.state === 'playing');
  }

  // Gamepad and touch players get a gentle pull towards a target near the
  // crosshair, and touch can fire automatically.
  assist(dt) {
    const input = this.input;
    const me = this.me;
    input.autoFiring = false;
    if (!me?.alive || this.state !== 'playing' || !(input.usingTouch || input.usingPad)) return;
    const eye = me.eye();
    let best = null;
    let bestOff = 0.12;
    for (const s of this.match.soldiers) {
      if (!s.alive || s.team === me.team) continue;
      const want = anglesTo(eye, s.chest());
      const off = Math.hypot(wrapAngle(want.yaw - input.yaw), want.pitch - input.pitch);
      if (off < bestOff && this.match.canSee(eye, s.chest())) {
        bestOff = off;
        best = want;
      }
    }
    if (best && (me.adsT > 0.3 || input.usingTouch)) {
      const k = Math.min(1, dt * (input.usingTouch ? 3.2 : 1.8));
      input.yaw += wrapAngle(best.yaw - input.yaw) * k;
      input.pitch += (best.pitch - input.pitch) * k;
    }
    if (input.usingTouch && store.settings.autoFire && this.hud.enemyUnderCrosshair(this.match, me)) {
      // Semi-automatics need the trigger released between shots.
      input.autoFiring = me.weapon.def.auto || !me.prev.fire;
    }
  }

  // 'auto' starts near the top and steps down if the machine cannot keep up.
  quality() {
    const q = store.settings.quality;
    return q === 'auto' ? QUALITY[this.autoLevel] : q;
  }

  applySettings(key) {
    this.audio.applyVolumes();
    if (key === 'dynamicRes') this.renderScale = 1;
    if (key === 'quality') {
      const q = this.quality();
      this.renderScale = 1;
      this.renderer.shadowMap.enabled = q !== 'low';
      if (this.level) {
        this.level.sun.castShadow = q !== 'low';
        this.level.sun.shadow.mapSize.setScalar(q === 'ultra' ? 4096 : q === 'high' ? 2048 : 1024);
        this.level.sun.shadow.map?.dispose();
        this.level.sun.shadow.map = null;
        this.scene.traverse((o) => o.material && !Array.isArray(o.material) && (o.material.needsUpdate = true));
      }
      this.post?.dispose();
      this.post = q === 'low' ? null : new Post(this.renderer, q);
      if (this.post && this.match) {
        this.post.setTheme(this.match.map.theme);
        if (this.level) {
          this.post.setSun(this.level.sunDir);
          this.post.setLevel(this.level, this.match.map, this.effects.lights);
        }
      }
      if (this.match && this.effects) this.makeParticles();
      this.applyShading();
      // The overlay is drawn at one dot per point on Low.
      this.hud.sharp = q !== 'low';
      this.hud.resize();
    }
    this.resize();
  }

  // Pixels drawn per screen point: the display's own density, limited so that a
  // very large monitor does not ask more than the graphics level can fill.
  pixelRatio() {
    const q = this.quality();
    const dpr = window.devicePixelRatio || 1;
    const dense = q === 'low' ? Math.min(1, dpr) * 0.75 : q === 'medium' ? Math.min(1, dpr) : Math.min(q === 'ultra' ? 1.5 : 1.25, dpr);
    const budget = { low: 1e6, medium: 1.7e6, high: 2.8e6, ultra: 6e6 }[q];
    return Math.min(dense, Math.sqrt(budget / Math.max(1, window.innerWidth * window.innerHeight)));
  }

  autoTune(dt) {
    const dynamic = store.settings.dynamicRes;
    const canDrop = store.settings.quality === 'auto' && this.autoLevel > 0;
    if ((!dynamic && !canDrop) || this.state !== 'playing' || document.hidden) return;
    // Loading stutters say nothing about how fast the machine draws.
    if (this.tune.wait > 0) {
      this.tune.wait -= dt;
      return;
    }
    this.tune.t += dt;
    this.tune.frames++;
    if (this.tune.t < 1.2) return;
    const fps = this.tune.frames / this.tune.t;
    this.tune = { t: 0, frames: 0, wait: 0 };
    const next = retune(fps, this.renderScale, { dynamic, canDrop });
    if (next.drop) {
      this.autoLevel--;
      store.gfxLevel = this.autoLevel;
      save();
      this.applySettings('quality');
      this.renderScale = next.scale;
      this.resize();
      this.tune.wait = 1.5;
    } else if (next.scale !== this.renderScale) {
      this.renderScale = next.scale;
      this.resize();
      this.tune.wait = 0.5;
    }
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(this.pixelRatio() * this.renderScale);
    this.renderer.setSize(w, h, false);
    this.post?.setSize();
    this.camera.aspect = w / h;
    this.viewmodel.camera.aspect = w / h;
    this.viewmodel.camera.updateProjectionMatrix();
    this.camera.updateProjectionMatrix();
  }

  // Settings give a horizontal field of view; three.js wants vertical.
  baseFov() {
    return (2 * Math.atan(Math.tan((store.settings.fov * Math.PI) / 360) * (9 / 16)) * 180) / Math.PI;
  }

  // The particle budget follows the graphics level.
  makeParticles() {
    const side = { low: 64, medium: 96, high: 160, ultra: 256 }[this.quality()];
    if (this.particles?.side !== side) {
      this.particles?.dispose();
      this.particles = new ParticleSim(this.renderer, side);
      this.scene.add(this.particles.root);
    }
    this.particles.setLevel(this.match.map);
    if (this.effects) this.effects.sim = this.particles;
  }

  // Texture size for the current settings.
  textureTier() {
    const q = this.quality();
    if (this.touch || q === 'low' || q === 'medium') return '1k';
    // Match the monitor: how many texels a 3 m surface shows from arm's length
    // and a bit, filling this screen.
    const height = Math.max(window.innerHeight, window.screen?.height || 0) * this.pixelRatio();
    const texels = height / Math.tan((this.baseFov() * Math.PI) / 360);
    if (texels <= 1400) return '1k';
    const roomy = this.renderer.capabilities.maxTextureSize >= 8192 && (navigator.deviceMemory || 8) >= 8;
    return texels > 2800 && q === 'ultra' && (store.settings.quality === 'ultra' || roomy) ? '4k' : '2k';
  }

  // Fetches the photographed assets for a map, with a progress bar.
  async download(map, label) {
    const tier = this.textureTier();
    if (!this.assets.available || this.assets.ready(map, tier)) return;
    const panel = document.getElementById('download');
    panel.hidden = false;
    panel.querySelector('b').textContent = label;
    await this.assets.load(map, tier, (done, total) => {
      panel.querySelector('i').style.width = `${total ? (done / total) * 100 : 0}%`;
      panel.querySelector('span').textContent = `${(done / 1e6).toFixed(0)} / ${(total / 1e6).toFixed(0)} MB`;
    });
    panel.hidden = true;
  }

  // Deploy from the menu: fetch the map first, then start.
  async deploy() {
    if (this.deploying) return;
    this.deploying = true;
    this.audio.unlock();
    // Changes made in the menu while this loads apply to the next match.
    const c = { ...store.choice, attach: structuredClone(store.choice.attach) };
    const panel = document.getElementById('download');
    if (MAP_LIST.find((m) => m.id === c.map)?.maxTeam) {
      // Building a big world stalls the page for a moment, so say so first.
      panel.hidden = false;
      panel.querySelector('b').textContent = 'Building the world';
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 30)));
    }
    const { map } = loadLevel(c.map, c.mapSeed);
    panel.hidden = true;
    try {
      await this.download(map, `Loading ${map.name}`);
    } finally {
      this.deploying = false;
    }
    this.start(c);
  }

  // Swaps the menu backdrop to photographed surfaces once they have arrived.
  async dressBackdrop() {
    if (this.state !== 'menu' || !this.assets.available) return;
    const match = this.match;
    // Quietly: the loading bar is for when the player is waiting.
    await this.assets.load(match.map, this.textureTier());
    if (this.state !== 'menu' || this.match !== match || !this.assets.ready(match.map, this.textureTier())) return;
    this.load(match);
  }

  // Low and Medium swap every surface for a plain one.
  applyShading() {
    const plain = this.quality() === 'low' || this.quality() === 'medium';
    setPlain(plain);
    shade(this.scene);
    // Plain surfaces reflect no sky, so more of its light makes up for that.
    if (this.level) this.scene.environmentIntensity = this.level.environmentIntensity * (plain ? 1.3 : 1);
  }

  // Builds the shader programs now instead of on the first frame that needs them.
  precompile() {
    this.renderer.setRenderTarget(this.post?.world ?? null);
    this.renderer.compile(this.scene, this.camera);
    this.renderer.compile(this.viewmodel.scene, this.viewmodel.camera);
    this.renderer.setRenderTarget(null);
  }

  load(match) {
    this.endReplay();
    this.recorder.clear();
    this.chatter.reset();
    this.pending = null;
    this.lastKill = null;
    this.result = null;
    const tier = this.textureTier();
    const photo = this.assets.ready(match.map, tier);
    const look = photo ? `${match.map.id}:${tier}` : match.map.id;
    const sameMap = this.mapId === look;
    this.match = match;
    this.planner.use(match);
    if (!sameMap) {
      if (this.level) {
        this.scene.remove(this.level.root);
        this.level.dispose();
        this.level.sun.shadow.map?.dispose();
      }
      this.assets.apply(photo ? match.map : null, tier);
      this.level = buildLevel(match.map, this.renderer, photo ? this.assets.sky(match.map.theme) : null);
      this.scene.add(this.level.root);
      this.scene.fog = this.level.fog;
      this.scene.environment = this.level.environment;
      this.scene.environmentIntensity = this.level.environmentIntensity;
      this.scene.background = this.level.background;
      this.scene.backgroundIntensity = this.level.backgroundIntensity;
      this.scene.backgroundRotation.set(0, this.level.rotation, 0);
      this.scene.environmentRotation.set(0, this.level.rotation, 0);
      this.showcase.scene.environment = this.level.environment;
      this.viewmodel.scene.environment = this.level.environment;
      this.viewmodel.scene.environmentIntensity = this.level.environmentIntensity;
      this.post?.setTheme(match.map.theme);
      this.post?.setSun(this.level.sunDir);
      this.mapId = look;
      if (photo) this.assets.release(match.map, tier);
      this.viewmodel.setTheme(match.map.theme);
      this.level.sun.castShadow = this.quality() !== 'low';
      this.level.sun.shadow.mapSize.setScalar(this.quality() === 'ultra' ? 4096 : 2048);
    }
    this.effects?.dispose();
    this.effects = new Effects(this.scene, match.map.theme, match.map);
    this.post?.setLevel(this.level, match.map, this.effects.lights);
    this.makeParticles();
    for (const m of this.models) {
      this.scene.remove(m.root);
      m.dispose();
    }
    for (const crowd of this.crowds || []) {
      this.scene.remove(crowd.mesh);
      crowd.dispose();
    }
    this.dropFx.setSize(match.soldiers.length);
    this.dropFx.clear();
    this.crowds = [0, 1].map((team) => new Crowd(team, match.teamSize));
    for (const crowd of this.crowds) this.scene.add(crowd.mesh);
    const q = this.quality();
    setSoldierDetail(!this.touch && q !== 'low' && q !== 'medium');
    this.sight.setMap(match.map, match.world);
    for (const c of this.corpses) this.removeCorpse(c);
    this.corpses = [];
    this.models = match.soldiers.map((s) => {
      const model = new SoldierModel(s.team);
      this.scene.add(model.root);
      return model;
    });
    this.prevPos = match.soldiers.map((s) => ({ ...s.pos }));
    // Your own body: legs you can look down at, and a whole shadow.
    if (this.self) this.scene.remove(this.self.root);
    this.self = match.player ? new SoldierModel(match.player.team, { plain: true }) : null;
    if (this.self) this.scene.add(this.self.root);
    this.selfKey = null;
    const samples = soldierSamples();
    this.scene.add(samples);
    this.applyShading();
    this.precompile();
    this.scene.remove(samples);
    this.acc = 0;
    this.shake = 0;
  }

  // Bots playing each other behind the menu.
  startAttract() {
    this.audio.stopAmbient();
    // A big map takes too long to build to sit behind the menu.
    const behind = MAP_LIST.find((m) => m.id === store.choice.map)?.maxTeam ? 'foundry' : store.choice.map;
    this.load(new Match({ mapId: behind, mapSeed: store.choice.mapSeed, modeId: 'tdm', difficulty: 'regular', human: false, seed: (Math.random() * 1e6) | 0, limit: 9999 }));
    for (let i = 0; i < 400; i++) this.match.step(STEP);
    this.match.takeEvents();
    this.prevPos = this.match.soldiers.map((s) => ({ ...s.pos }));
    this.dressBackdrop();
  }

  lock() {
    if (this.noLock) return;
    try {
      const p = canvas.requestPointerLock({ unadjustedMovement: true });
      p?.catch?.(() => canvas.requestPointerLock()?.catch?.(() => {}));
    } catch {
      canvas.requestPointerLock();
    }
  }

  loadout(c = store.choice) {
    return { primary: c.primary, tactical: c.tactical, attach: { ...c.attach[c.primary] }, perk: c.perk };
  }

  start(overrides = {}) {
    const c = { ...store.choice, ...overrides };
    this.audio.unlock();
    this.audio.stopMusic();
    const match = new Match({
      mapId: c.map, mapSeed: c.mapSeed, modeId: c.mode, difficulty: c.difficulty,
      allyDifficulty: c.ally === 'match' ? null : c.ally,
      loadout: this.loadout(c),
      teamSize: c.teamSize,
      // Everyone arrives by parachute.
      drop: overrides.drop ?? true,
      seed: overrides.seed ?? ((Math.random() * 1e9) | 0),
      limit: overrides.limit || 0,
    });
    this.load(match);
    this.tune = { t: 0, frames: 0, wait: 3 };
    this.me = match.player;
    this.input.yaw = this.me.yaw;
    this.input.pitch = 0;
    this.input.clear();
    this.input.active = true;
    this.hud.reset(match);
    this.hud.show(true);
    this.menu.hide();
    document.activeElement?.blur?.();
    this.state = 'playing';
    this.spectate = null;
    this.deathInfo = null;
    this.stats = { headshots: 0, bestStreak: 0 };
    this.audio.startAmbient(match.map.theme);
    const mode = MODES.find((m) => m.id === c.mode);
    const n = match.teamSize;
    const goal = mode.id === 'tdm' ? `First to ${match.mode.limit} points: kills and ground.` : mode.desc;
    this.hud.intro(match.map.name, `${mode.name} · ${n} v ${n}`, `${goal} ${briefing(match)}`);
    this.chosen = false;
    this.input.requireLock = !this.noLock;
    this.lock();
  }

  pause() {
    this.state = 'paused';
    this.hud.closeMap();
    this.pausedAt = performance.now();
    this.input.active = false;
    this.input.clear();
    this.menu.pause();
    if (document.pointerLockElement) document.exitPointerLock();
  }

  resume() {
    this.state = 'playing';
    this.input.active = true;
    this.menu.hide();
    document.activeElement?.blur?.();
    this.lock();
  }

  toMenu() {
    this.endReplay();
    this.state = 'menu';
    this.input.active = false;
    this.me = null;
    this.hud.show(false);
    if (document.pointerLockElement) document.exitPointerLock();
    this.startAttract();
    this.menu.main();
    this.audio.startMusic();
  }

  // Opens the map to choose a landing spot whenever there is one to choose.
  updateDrop(match, me) {
    const playing = this.state === 'playing' && match.opts.drop && !this.replay && !this.pending;
    const aboard = playing && me.alive && me.air?.round && match.freeze > 0 && !this.chosen;
    // A moment to see who got you before the map covers it.
    const down = playing && !me.alive && match.mode.respawn && !me.pick && match.time - me.diedAt > 1.2;
    const wanted = !!(aboard || down);
    if (wanted !== !!this.hud.picking) {
      if (wanted) this.hud.openDrop();
      else this.hud.closeMap();
    }
    if (!wanted) return;
    const left = Math.ceil(aboard ? match.freeze : me.respawnT > 0 ? me.respawnT : WAIT_TIME + me.respawnT);
    this.hud.dropNote(aboard ? `Choose where to land · plane arrives in ${left}` : me.respawnT > 0 ? `Choose where to land · ready in ${left}` : `Choose where to land · ${left}`);
  }

  pickLanding(point) {
    if (!point || this.state !== 'playing' || !this.match.pickLanding(point.x, point.z)) return;
    this.chosen = true;
    this.hud.closeMap();
    this.audio.play('ui', { volume: 0.9 });
    if (!document.pointerLockElement) this.lock();
  }

  action(a) {
    if (this.state !== 'playing') return;
    const m = this.match;
    const me = this.me;
    if (a === 'pause') return this.pause();
    if (a === 'click') {
      if (this.replay) this.skipReplay();
      // With the mouse held, a click chooses where the drawn pointer is.
      else if (this.hud.picking) {
        if (document.pointerLockElement || this.input.usingPad) this.pickLanding(this.hud.cursorSpot());
      } else if (!me.alive && !m.mode.respawn) this.nextSpectate();
    } else if (a === 'map') {
      if (this.hud.picking) return;
      // Still aboard: the map key takes you back to the choice.
      if (me.alive && me.air?.round && m.freeze > 0) {
        this.chosen = false;
        return;
      }
      // Dragging needs a cursor, so the mouse is let go while the map is up.
      if (!this.hud.toggleMap()) this.lock();
      else if (document.pointerLockElement) document.exitPointerLock();
    } else if (a === 'order') {
      m.order = m.order === 'follow' ? 'hold' : 'follow';
      if (m.order === 'hold') m.holdPoint = { ...me.pos };
      for (const b of m.bots) b.objectiveT = 0;
      this.audio.play('ui', { volume: 0.8 });
      this.audio.say(m.order === 'follow' ? 'Squad, on me' : 'Hold this position');
    } else if (me.alive) {
      m.useStreak(me, a);
    }
  }

  closeMap() {
    this.hud.closeMap();
    if (this.state === 'playing') this.lock();
  }

  nextSpectate() {
    const list = this.match.soldiers.filter((s) => s.team === this.me.team && s.alive && s !== this.me);
    if (!list.length) return;
    this.spectate = list[(list.indexOf(this.spectate) + 1) % list.length];
  }

  // World position of a shooter's muzzle for flashes and tracers.
  muzzleOf(soldier) {
    if (soldier === this.viewer && (this.viewer === this.me || this.replay)) {
      const v = this.viewmodel.muzzle(new THREE.Vector3());
      // Match the apparent on-screen position despite the differing FOVs.
      const k = Math.tan((this.camera.fov * Math.PI) / 360) / Math.tan((this.viewmodel.camera.fov * Math.PI) / 360);
      v.x *= k;
      v.y *= k;
      return v.applyMatrix4(this.camera.matrixWorld);
    }
    return this.models[soldier.id].muzzleWorld(new THREE.Vector3());
  }

  // Whether an effect at `p` is worth making: on screen, or right beside you.
  shows(p, range) {
    const d = dist3(p, this.camera.position);
    return d < 6 || (d < range && this.sight.inView(p.x, p.y, p.z, 1.5));
  }

  muffled(at) {
    const cam = this.camera.position;
    return !this.match.world.lineOfSight({ x: cam.x, y: cam.y, z: cam.z }, at);
  }

  surface(s) {
    if (this.match.map.theme.ground === 'snow' && s.pos.y - this.match.world.groundAt(s.pos.x, s.pos.z) < 0.05) return 'stepSnow';
    let mat = null;
    this.match.world.forOverlaps(s.pos.x - 0.2, s.pos.y - 0.1, s.pos.z - 0.2, s.pos.x + 0.2, s.pos.y, s.pos.z + 0.2, (b) => {
      mat = b.mat;
      return true;
    });
    return mat && METAL.has(mat) ? 'stepMetal' : 'step';
  }

  startReplay({ killer, victim, at, from, to, speed, title, weapon }) {
    const frames = this.recorder.range(from, to);
    if (frames.length < 10 || !killer) return;
    this.endReplay();
    if (this.hud.mapOpen) this.closeMap();
    this.replay = new Replay(frames, { soldiers: this.match.soldiers, killer: killer.id, speed, title });
    this.replayVictim = victim.id;
    for (const c of this.corpses) c.group.visible = false;
    document.getElementById('hud').classList.add('replay');
    document.getElementById('killcam').hidden = false;
    document.getElementById('killcam-title').textContent = title;
    document.getElementById('killcam-sub').textContent = `${killer === this.me ? 'You' : killer.name} · ${weaponName(weapon)}`;
    this.hud.death(null);
  }

  endReplay() {
    if (!this.replay) return;
    this.replay = null;
    for (const c of this.replayCorpses) this.removeCorpse(c);
    this.replayCorpses = [];
    for (const c of this.corpses) c.group.visible = true;
    document.getElementById('hud').classList.remove('replay');
    document.getElementById('killcam').hidden = true;
    if (this.me && !this.me.alive && this.deathInfo) this.hud.death(this.deathInfo);
    if (this.match.over) this.endAt = this.clock;
  }

  // Ignores input that was already in flight when the killcam began.
  skipReplay() {
    if (this.replay && this.replay.age > 0.5) this.endReplay();
  }

  playShots(shots) {
    const fx = this.effects;
    for (const e of shots) {
      const id = e.soldier.id;
      const ghost = this.replay.ghosts[id];
      const own = id === this.replay.killer;
      const muzzle = this.muzzleOf(ghost);
      if (own) this.viewmodel.fired(ghost.weapon.def || e.soldier.weapon.def);
      else this.models[id].recoil = 1;
      if (!e.quiet && !own) fx.sprite(fx.flashTex, muzzle, { size: 0.45, life: 0.05, additive: true });
      this.audio.play(e.quiet ? 'quiet' : e.weapon, own ? { volume: 0.6, rate: this.replay.speed < 1 ? 0.75 : 1 } : { at: ghost.pos, volume: 0.8 });
      e.ends.slice(0, 3).forEach((end) => fx.tracer(muzzle, end, '#ffe09a'));
      for (const end of e.ends) if (end.flesh) fx.blood(end, e.origin);
    }
  }

  handle(events) {
    const m = this.match;
    const fx = this.effects;
    const me = this.me;
    const live = this.state === 'playing';
    const viewer = this.viewer;
    const sound = (name, soldier, volume = 1) => {
      if ((!live && this.state !== 'ended') || this.replay) return;
      if (soldier === viewer) this.audio.play(name, { volume });
      // Gunshots carry; footsteps and handling noise across the map are lost.
      else if (PRIMARIES.includes(name) || name === 'pike' || name === 'quiet' || dist3(soldier.pos, this.camera.position) < 32) {
        const at = soldier.eye();
        this.audio.play(name, { at, volume, muffled: this.muffled(at) });
      }
    };
    const at = (name, p, volume = 1) => {
      if (live || this.state === 'ended') this.audio.play(name, { at: p, volume, muffled: this.muffled(p) });
    };
    const banner = (title, sub, tone, seconds) => live && this.hud.banner(title, sub, tone, seconds);

    for (const e of events) {
      if (me && live) {
        const call = this.chatter.hear(e, m, me, this.input.yaw);
        if (call) this.hud.radio(call);
      }
      switch (e.type) {
        case 'shot': {
          if (this.replay) break;
          const s = e.soldier;
          const own = s === viewer && s === me;
          if (e.quiet) sound('quiet', s, own ? 0.7 : 0.8);
          else sound(e.weapon, s, own ? 0.6 : 0.9);
          const muzzle = this.muzzleOf(s);
          if (own) this.viewmodel.fired(s.weapon.def);
          else {
            this.models[s.id].recoil = 1;
            if (!e.quiet && this.shows(muzzle, 40)) {
              fx.sprite(fx.flashTex, muzzle, { size: 0.45, life: 0.05, additive: true });
              fx.light(muzzle, '#ffb860', 12, 0.07);
            }
          }
          if (own || this.shows(muzzle, 14)) {
            fx.casing(
              own ? { x: muzzle.x, y: muzzle.y - 0.03, z: muzzle.z } : muzzle,
              { x: Math.cos(s.yaw), z: -Math.sin(s.yaw) },
            );
          }
          for (let i = 0; i < e.ends.length; i++) {
            const end = e.ends[i];
            if (i < 3) fx.tracer(muzzle, end, me && s.team !== me.team ? '#ff9a6a' : '#ffe09a');
            if (!end.flesh && end.normal && this.shows(end, 45)) fx.impact(end, end.normal, end.mat);
          }
          if (me && s.team !== me.team) {
            if (!e.quiet && s.perk !== 'ghost') this.hud.ping(s.id);
            // Near misses crack past the ear.
            const cam = this.camera.position;
            const d = e.ends[0];
            const dx = d.x - e.origin.x;
            const dy = d.y - e.origin.y;
            const dz = d.z - e.origin.z;
            const len2 = dx * dx + dy * dy + dz * dz;
            const k = ((cam.x - e.origin.x) * dx + (cam.y - e.origin.y) * dy + (cam.z - e.origin.z) * dz) / len2;
            if (me.alive && !d.flesh && k > 0.1 && k < 0.98 && Math.hypot(e.origin.x + dx * k - cam.x, e.origin.y + dy * k - cam.y, e.origin.z + dz * k - cam.z) < 1.6) {
              this.audio.play('whiz', { at: { x: e.origin.x + dx * k, y: e.origin.y + dy * k, z: e.origin.z + dz * k }, volume: 0.8 });
            }
          }
          break;
        }
        case 'hit': {
          if (e.at && e.victim !== viewer && !this.replay && this.shows(e.at, 45)) fx.blood(e.at, e.from);
          if (me && e.attacker === me && e.victim !== me) {
            this.hud.hitmarker(e.killed, e.headshot);
            this.audio.play(e.headshot ? 'head' : 'hit', { volume: 0.7 });
          }
          if (e.victim === me) {
            this.hud.hurt(e.from, e.amount);
            this.damageFx = Math.min(1, this.damageFx + e.amount / 60);
            this.shake = Math.min(1, this.shake + e.amount / 90);
            this.audio.play('hurt', { volume: 0.8 });
          }
          break;
        }
        case 'kill': {
          const model = this.models[e.victim.id];
          if (e.victim !== me) {
            const p = e.victim.pos;
            const corpse = this.addCorpse(model, e.from ? { x: p.x - e.from.x, z: p.z - e.from.z } : null, this.corpses);
            corpse.group.visible = !this.replay;
          }
          if (!me) break;
          this.hud.feed(e, me);
          if (e.killer) this.lastKill = { killer: e.killer, victim: e.victim, weapon: e.weapon, at: m.time };
          if (e.killer === me) {
            this.audio.play('kill', { volume: 0.8 });
            this.hud.medal(e.medals);
            if (e.headshot) this.stats.headshots++;
            this.stats.bestStreak = Math.max(this.stats.bestStreak, me.streak);
            if (m.mode.respawn && m.command.leads(e.victim)) banner('Enemy commander down', 'Their squad waits for them', 'ally', 1.6);
          }
          if (e.victim === me) {
            this.deathInfo = { killer: e.killer, weapon: e.weapon, headshot: e.headshot, dist: e.dist, t: 0 };
            this.hud.death(this.deathInfo);
            this.input.clear();
            if (e.killer && e.killer !== me && store.settings.killcam) {
              this.pending = {
                killer: e.killer, victim: me, weapon: e.weapon, when: m.time + 0.9,
                from: m.time - 2.2, to: m.time + 0.35, speed: 1, title: 'Killcam',
              };
            }
          }
          break;
        }
        case 'score':
          if (e.soldier === me) this.hud.xp(e.points, e.label);
          break;
        case 'spawn':
          if (e.soldier.air) this.dropFx.pass({ ...e.soldier.air, own: e.soldier === me });
          if (e.soldier === me) {
            this.pending = null;
            this.endReplay();
            this.input.yaw = me.yaw;
            this.input.pitch = 0;
            this.input.clear();
            this.levelView = 0;
            this.deathInfo = null;
            this.hud.death(null);
          }
          this.prevPos[e.soldier.id] = { ...e.soldier.pos };
          break;
        case 'reload':
          sound('reload', e.soldier, 0.8);
          break;
        case 'shell':
          sound('shell', e.soldier, 0.8);
          break;
        case 'swap':
          sound('swap', e.soldier, 0.7);
          break;
        case 'dry':
          sound('dry', e.soldier, 0.8);
          break;
        case 'pin':
          sound('pin', e.soldier, 0.8);
          break;
        case 'melee':
          sound('knife', e.soldier, 0.9);
          break;
        case 'jump':
          sound('jump', e.soldier, 0.5);
          break;
        case 'mantle':
          sound('jump', e.soldier, 0.8);
          break;
        case 'slide':
          sound('slide', e.soldier, 0.7);
          break;
        case 'land':
          sound('land', e.soldier, Math.min(1, e.speed / 10));
          if (e.soldier === me) this.viewmodel.land = Math.min(1, e.speed / 8);
          break;
        case 'footstep': {
          const soft = e.soldier.perk === 'lightfoot' ? 0.2 : 1;
          sound(this.surface(e.soldier), e.soldier, soft * (e.soldier === viewer ? (e.loud ? 0.3 : 0.18) : e.loud ? 1 : 0.6));
          break;
        }
        case 'ammo':
          sound('shell', e.soldier, 0.9);
          break;
        case 'pickup':
          sound('swap', e.soldier, 1);
          break;
        case 'bounce':
          at('bounce', e.at, 0.8);
          break;
        case 'explosion': {
          fx.explosion(e.at, e.radius);
          at('explosion', e.at, 1);
          const d = dist3(e.at, this.camera.position);
          this.shake = Math.min(1.4, this.shake + Math.max(0, 1 - d / 22));
          break;
        }
        case 'smoke':
          at('smoke', e.at, 1);
          break;
        case 'flash':
          fx.flashbang(e.at);
          at('flash', e.at, 1);
          break;
        case 'blinded':
          if (e.soldier === me) {
            this.hud.blind(e.time);
            this.audio.play('ring', { volume: Math.min(1, e.time / 2) });
          } else if (e.by === me && e.soldier.team !== me.team) {
            this.hud.hitmarker(false, false);
          }
          break;
        case 'capture': {
          if (!me) break;
          const ours = e.team === me.team;
          this.audio.play(ours ? 'capture' : 'lost', { volume: 0.8 });
          const what = e.zone.name === 'H' ? 'Zone' : `Flag ${e.zone.name}`;
          banner(`${what} ${ours ? 'secured' : 'lost'}`, '', ours ? 'ally' : 'foe', 1.6);
          if (e.zone.name !== 'H') this.audio.say(ours ? `${e.zone.name} captured` : `Enemy has taken ${e.zone.name}`);
          break;
        }
        case 'battle': {
          if (!me) break;
          // Only your own zone moves the squad by itself. The rest is your call.
          const order = e.by === me.team ? 'All squads: attack the yellow zone'
            : e.by < 0 ? 'Contact! Lead your squad to the yellow zone' : 'Enemy push! Lead your squad to the yellow zone';
          this.audio.play('beep', { volume: 0.9 });
          this.audio.say(order.replace(/[:!]/g, ','));
          banner('Battle zone', order, 'warn', 3);
          break;
        }
        case 'commander':
          if (!me) break;
          if (e.soldier.team !== me.team) banner('Enemy commander down', `${e.soldier.name} takes command`, 'ally', 2);
          else if (e.soldier.squad === me.squad) banner(`${e.soldier.name} takes command`, 'Your squad follows them', 'warn', 2);
          break;
        case 'battleEnd':
          if (!me) break;
          if (e.team < 0) banner('Battle over', 'Nobody took the zone', '', 1.6);
          else {
            this.audio.play(e.team === me.team ? 'capture' : 'lost', { volume: 0.8 });
            banner(e.team === me.team ? 'Zone taken' : 'Zone lost', '', e.team === me.team ? 'ally' : 'foe', 1.8);
          }
          break;
        case 'hillMoved':
          banner('Zone moved', 'Find the new position', '', 1.8);
          this.audio.play('beep');
          this.audio.say('Hotzone has moved');
          break;
        case 'overtime':
          banner('Overtime', 'Take flag B', '', 2.2);
          this.audio.play('go');
          this.audio.say('Overtime. Take the flag');
          break;
        case 'streakReady':
          if (e.soldier === me) {
            this.audio.play('streak', { volume: 0.8 });
            banner(`${e.streak.name} ready`, `Press ${['recon', 'barrage', 'plate'].indexOf(e.streak.id) + 3} to use`, 'ally', 2);
            this.audio.say(`${e.streak.name} ready`);
          }
          break;
        case 'streakUsed': {
          if (!me) break;
          const ours = e.soldier.team === me.team;
          if (e.id === 'barrage') {
            this.audio.play('jet', { volume: 0.9 });
            banner(ours ? 'Mortars inbound' : 'Enemy mortars!', ours ? '' : 'Get under a roof', ours ? 'ally' : 'foe', 2);
            this.audio.say(ours ? 'Mortars inbound' : 'Incoming mortars');
          } else if (e.id === 'recon') {
            this.audio.play('beep');
            banner(ours ? 'Recon sweep active' : 'Enemy recon sweep', '', ours ? 'ally' : 'foe', 1.8);
            this.audio.say(ours ? 'Recon online' : 'Enemy recon sweep');
          } else if (e.soldier === me) {
            this.audio.play('reload');
            banner('Heavy plate on', 'Armoured, and faster reloads', 'ally', 1.8);
          }
          break;
        }
        case 'roundStart':
          if (!me) break;
          this.chosen = false;
          this.lastCount = 0;
          this.dropFx.clear();
          this.pending = null;
          this.endReplay();
          this.recorder.clear();
          this.lastKill = null;
          this.deathInfo = null;
          this.spectate = null;
          this.hud.death(null);
          this.input.yaw = me.yaw;
          this.input.pitch = 0;
          for (const c of this.corpses) this.removeCorpse(c);
          this.corpses = [];
          this.prevPos = m.soldiers.map((s) => ({ ...s.pos }));
          if (m.mode.round > 1) banner(`Round ${m.mode.round}`, '', '', 2);
          break;
        case 'roundEnd': {
          if (!me) break;
          const won = e.winner === me.team;
          banner(e.winner < 0 ? 'Round drawn' : won ? 'Round won' : 'Round lost', `${m.mode.score[me.team]} – ${m.mode.score[1 - me.team]}`, e.winner < 0 ? '' : won ? 'ally' : 'foe', 3.5);
          this.audio.play(won ? 'capture' : 'lost');
          this.audio.say(e.winner < 0 ? 'Draw' : won ? 'Round won' : 'Round lost');
          const k = this.lastKill;
          if (k && m.time - k.at < 1 && store.settings.killcam && e.winner >= 0) {
            this.pending = { ...k, when: m.time + 0.6, from: k.at - 1.3, to: k.at + 0.4, speed: 0.55, title: 'Round-winning kill' };
          }
          break;
        }
        case 'go':
          if (!me) break;
          this.audio.play('go');
          this.audio.say(m.mode.round > 1 ? 'Go' : 'Move out');
          banner(m.opts.drop ? 'Jump!' : 'Go', '', '', 0.7);
          if (m.opts.drop) this.audio.play('jet', { volume: 0.7 });
          break;
        case 'bailOut':
          if (e.soldier !== me) break;
          // Look down the way you are going.
          this.input.yaw = me.yaw;
          this.input.pitch = -0.8;
          this.audio.play('jet', { volume: 0.5 });
          break;
        case 'chute':
          if (e.soldier === me) {
            this.input.pitch = Math.max(this.input.pitch, -0.45);
            this.audio.play('reload', { volume: 0.9 });
          }
          break;
        case 'touchdown':
          if (e.soldier !== me) break;
          this.levelView = 0.7;
          this.audio.play('land', { volume: 0.9 });
          break;
        case 'matchEnd':
          if (me) this.finish();
          break;
        default:
          break;
      }
    }
  }

  finish() {
    const m = this.match;
    const me = this.me;
    const outcome = m.winner < 0 ? 'draw' : m.winner === me.team ? 'win' : 'loss';
    const skill = { rookie: 0.6, regular: 1, elite: 1.35, nightmare: 1.75 }[m.opts.difficulty] || 1;
    const bonus = outcome === 'win' ? 600 : outcome === 'draw' ? 350 : 200;
    const gained = Math.round((me.score + bonus) * skill);
    const career = store.career;
    const before = career.xp;
    career.xp += gained;
    career.kills += me.kills;
    career.deaths += me.deaths;
    career.matches++;
    career.headshots += this.stats.headshots;
    career.bestStreak = Math.max(career.bestStreak, this.stats.bestStreak);
    career[outcome === 'win' ? 'wins' : outcome === 'loss' ? 'losses' : 'draws']++;
    save();
    this.state = 'ended';
    this.hud.closeMap();
    this.input.active = false;
    this.input.clear();
    this.audio.say(outcome === 'win' ? 'Victory' : outcome === 'loss' ? 'Defeat' : 'Draw');
    this.audio.play(outcome === 'loss' ? 'lost' : 'streak');
    this.hud.banner(outcome === 'win' ? 'Victory' : outcome === 'loss' ? 'Defeat' : 'Draw', '', outcome === 'loss' ? 'foe' : 'ally', 3);
    const result = {
      outcome, gained, before, after: career.xp,
      lines: [count(me.kills, 'kill'), count(me.deaths, 'death'), count(this.stats.headshots, 'headshot'), `×${skill} difficulty bonus`],
    };
    this.result = result;
    this.pending = null;
    this.endReplay();
    const k = this.lastKill;
    const final = k && m.time - k.at < 2.5 && store.settings.killcam;
    this.endAt = this.clock + (final ? 30 : 2.2);
    if (final) this.pending = { ...k, when: m.time, from: k.at - 1.4, to: k.at + 0.1, speed: 0.4, title: 'Final killcam' };
  }

  showEnd() {
    if (this.state !== 'ended' || !this.result) return;
    const result = this.result;
    this.result = null;
    if (document.pointerLockElement) document.exitPointerLock();
    this.hud.show(false);
    this.menu.end(this.match, result);
  }

  step() {
    const m = this.match;
    const me = this.me;
    for (let i = 0; i < m.soldiers.length; i++) {
      const p = m.soldiers[i].pos;
      const q = this.prevPos[i];
      q.x = p.x;
      q.y = p.y;
      q.z = p.z;
    }
    if (me) {
      const cmd = this.bot ? this.bot.think(STEP) : this.input.command(me);
      if (this.bot) {
        this.input.yaw = cmd.yaw;
        this.input.pitch = cmd.pitch;
      }
      m.step(STEP, cmd);
      this.input.consume();
      // Recoil climb the player has to pull down.
      if (me.kickView) {
        this.input.pitch = clamp(this.input.pitch + me.kickView, -1.5, 1.5);
        me.kickView = 0;
      }
    } else {
      m.step(STEP);
    }
    const events = m.takeEvents();
    if (me && (!m.over || events.some((e) => e.type === 'matchEnd'))) this.recorder.push(m, events);
    this.handle(events);
  }

  updateCamera(dt, alpha) {
    const m = this.match;
    const me = this.me;
    const cam = this.camera;
    let fov = this.baseFov();
    if (!me) {
      // Slow orbit for the menu.
      const t = this.clock * 0.05;
      const r = Math.max(m.map.halfW, m.map.halfD) * 0.86;
      cam.position.set(Math.sin(t) * r * 0.9, 12.5, Math.cos(t) * r);
      cam.lookAt(0, 0.5, 0);
      fov = 55;
      this.viewer = null;
    } else if (!this.replay && me.alive && me.air && !me.air.out) {
      // Still aboard: over the field while choosing, then riding behind the plane.
      this.viewer = me;
      const a = me.air;
      if (this.hud.picking) {
        const t = this.clock * 0.05;
        const r = Math.max(m.map.halfW, m.map.halfD) * 0.9;
        cam.position.set(Math.sin(t) * r, a.to.y + Math.max(30, r * 0.7), Math.cos(t) * r);
        cam.lookAt(0, 0, 0);
        fov = 55;
      } else {
        cam.position.set(me.pos.x - a.dx * 38, me.pos.y + 17, me.pos.z - a.dz * 38);
        cam.lookAt(me.pos.x + a.dx * 10, me.pos.y - 4, me.pos.z + a.dz * 10);
        fov = 65;
      }
      this.eyeY = 1.6;
    } else if (this.replay) {
      const g = this.replay.ghosts[this.replay.killer];
      this.viewer = g;
      cam.position.set(g.pos.x, g.pos.y + g.height - 0.18, g.pos.z);
      cam.rotation.set(clamp(g.pitch + g.punchPitch, -1.55, 1.55), g.yaw + g.punchYaw, 0);
      if (g.weapon.def && g.adsT > 0) fov = lerp(fov, Math.min(fov, g.weapon.def.adsFov), g.adsT);
    } else {
      const spectating = !me.alive && !m.mode.respawn;
      if (spectating && (!this.spectate || !this.spectate.alive)) {
        this.spectate = null;
        if (me.diedAt !== undefined && m.time - me.diedAt > 2) this.nextSpectate();
      }
      const viewer = me.alive || !this.spectate ? me : this.spectate;
      this.viewer = viewer;
      const p = viewer.pos;
      const q = this.prevPos[viewer.id];
      const x = lerp(q.x, p.x, alpha);
      const y = lerp(q.y, p.y, alpha);
      const z = lerp(q.z, p.z, alpha);
      if (viewer.alive) {
        this.eyeY = damp(this.eyeY, viewer.height - 0.18, 16, dt);
        cam.position.set(x, y + this.eyeY, z);
        const own = viewer === me;
        const yaw = own ? this.input.yaw : viewer.yaw;
        const pitch = own ? this.input.pitch : viewer.pitch;
        // The head rolls a little into a sidestep and dips on landing.
        const side = viewer.vel.x * Math.cos(viewer.yaw) - viewer.vel.z * Math.sin(viewer.yaw);
        const roll = (viewer.sliding > 0 ? 0.045 : 0) - clamp(side / 6, -1, 1) * 0.014 * (1 - viewer.adsT);
        this.roll = damp(this.roll, roll, 10, dt);
        // A parachute takes the speed out of a fall.
        if (!viewer.onGround) this.fallSpeed = viewer.air ? viewer.vel.y : Math.min(this.fallSpeed, viewer.vel.y);
        else {
          if (this.fallSpeed < -3.5) this.dip = Math.min(1, -this.fallSpeed / 10);
          this.fallSpeed = 0;
        }
        this.dip = damp(this.dip, 0, 9, dt);
        cam.position.y -= this.dip * 0.14;
        cam.rotation.set(
          clamp(pitch + viewer.punchPitch - this.dip * 0.035, -1.55, 1.55),
          yaw + viewer.punchYaw,
          this.roll,
        );
        if (viewer.adsT > 0) fov = lerp(fov, Math.min(fov, viewer.weapon.def.adsFov), viewer.adsT * viewer.adsT * (3 - 2 * viewer.adsT));
        if (viewer.sprinting) fov += 5;
        if (viewer.sliding > 0) fov += 7;
        if (viewer.air && !viewer.air.chute) fov += 12;
      } else {
        // Fall and turn to face whoever did it.
        const d = this.deathInfo;
        if (d) d.t += dt;
        this.eyeY = damp(this.eyeY, 0.65, 5, dt);
        cam.position.set(x, y + this.eyeY, z);
        if (d?.killer) {
          const want = anglesTo(cam.position, d.killer.eye());
          const yaw = cam.rotation.y + wrapAngle(want.yaw - cam.rotation.y) * Math.min(1, dt * 5);
          cam.rotation.set(damp(cam.rotation.x, want.pitch, 5, dt), yaw, damp(cam.rotation.z, 0.22, 4, dt));
        }
      }
    }
    if (this.shake > 0.001) {
      this.shake = damp(this.shake, 0, 6, dt);
      cam.rotation.x += (Math.random() - 0.5) * this.shake * 0.05;
      cam.rotation.y += (Math.random() - 0.5) * this.shake * 0.05;
    }
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = damp(cam.fov, fov, 22, dt);
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
    const base = this.baseFov();
    this.input.sensScale = me && me.adsT > 0.5
      ? (Math.tan((cam.fov * Math.PI) / 360) / Math.tan((base * Math.PI) / 360)) * store.settings.adsSensitivity
      : 1;
    // Gamepad players get gentle slowdown over targets.
    if (me && this.input.usingPad && this.hud.enemyUnderCrosshair(m, me)) this.input.sensScale *= 0.55;
  }

  updateSelf(dt, alpha) {
    const me = this.me;
    if (!this.self) return;
    const shown = !!me && me.alive && !me.air && !this.replay && this.viewer === me;
    this.self.root.visible = shown;
    if (!shown) return;
    const q = this.prevPos[me.id];
    const yaw = this.input.yaw;
    const back = me.crouching ? 0.26 : 0.12;
    this.self.update(me, {
      x: lerp(q.x, me.pos.x, alpha) + Math.sin(yaw) * back,
      y: lerp(q.y, me.pos.y, alpha),
      z: lerp(q.z, me.pos.z, alpha) + Math.cos(yaw) * back,
    }, dt);
    this.self.root.rotation.y = yaw;
    // Everything above the belt only casts a shadow.
    if (this.selfKey !== this.self.weaponKey) {
      this.selfKey = this.self.weaponKey;
      this.self.spine.traverse((o) => o.isMesh && (o.material = SHADOW_ONLY));
      for (const o of this.self.hips.children) if (o.isMesh) o.material = SHADOW_ONLY;
    }
  }

  // Draws a soldier only if they can be seen, in as much detail as the pixels
  // they cover call for.
  cull(model, s, dt, perMetre) {
    const p = model.root.position;
    const d = Math.max(0.5, this.sight.eye.distanceTo(p));
    // Distant soldiers are looked for on every third frame; that is plenty.
    if (d < 45 || (this.frameCount + s.id) % 3 === 0) {
      // Nothing on the ground hides someone up in the air.
      const seen = s.air ? true : this.sight.soldier(p, s.height, s.yaw);
      // Held for a moment, so nobody flickers at the edge of cover.
      model.seenT = seen ? 0.25 : (model.seenT || 0) - dt;
    } else model.seenT = (model.seenT || 0) - dt;
    // Close by they stay even when hidden, for the shadow they throw.
    const draw = model.seenT > 0 || d < 11;
    const pixels = (1.8 * perMetre) / d;
    // A few pixels tall: one of the shared blocky figures does.
    const tiny = draw && (pixels < 40 || d > this.fullRange);
    if (tiny) this.crowds[s.team].add(p, s.yaw, s.height);
    if (draw && !tiny && !model.root.parent) this.scene.add(model.root);
    else if ((!draw || tiny) && model.root.parent) this.scene.remove(model.root);
    if (tiny) return;
    const keep = (level) => (model.lod <= level ? 0.85 : 1);
    let level = model.seenT <= 0 ? 2 : pixels > 300 * keep(0) ? 0 : pixels > 90 * keep(1) ? 1 : 2;
    // A crowd up close shares a few full-detail bodies. In a very large battle
    // most of them make do with the simplest of the three.
    if (level === 0 && ++this.closeUp > 4) level = 1;
    if (level < 2 && this.match.teamSize > 25 && d > 5 && ++this.midway > 6) level = 2;
    if (level !== model.lod) {
      model.setLod(level);
      if (s.weapon.def) model.setWeapon(s.meleeT > 0 ? 'knife' : s.weapon.def.id, s.meleeT > 0 ? {} : s.weapon.def.attach);
    }
  }

  removeCorpse(corpse) {
    this.scene.remove(corpse.group);
    corpse.dispose();
  }

  // Which way a body has room to fall: away from the shot unless a wall is there.
  fallWay(model, away) {
    const { position: p, rotation } = model.root;
    const yaw = away ? Math.atan2(away.x, away.z) : rotation.y;
    let best = null;
    let room = -1;
    for (const turn of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) {
      const x = Math.sin(yaw + turn);
      const z = Math.cos(yaw + turn);
      const hit = this.match.world.raycast(p.x, p.y + 0.6, p.z, x, 0, z, 1.7);
      const free = hit ? hit.t : 1.7;
      if (free > room) {
        best = { x, z };
        room = free;
        if (!hit) break;
      }
    }
    return best;
  }

  addCorpse(model, away, list) {
    // Where hundreds fall, bodies are fewer and simpler.
    const huge = this.match.teamSize > 25;
    const corpse = new Corpse(model, this.fallWay(model, away), huge ? 2 : 1);
    this.scene.add(corpse.group);
    shade(corpse.group);
    list.push(corpse);
    if (list.length > (huge ? 8 : this.match.map.big ? 18 : 10)) this.removeCorpse(list.shift());
    return corpse;
  }

  // How near a soldier must be to get the full model. A crowd gets a budget of
  // them, which the nearest take.
  detailRange() {
    const budget = { low: 14, medium: 22, high: 32, ultra: 44 }[this.quality()];
    const soldiers = this.match.soldiers;
    if (soldiers.length <= budget) return Infinity;
    const eye = this.sight.eye;
    const near = [];
    for (const s of soldiers) if (s.alive && s !== this.viewer) near.push((s.pos.x - eye.x) ** 2 + (s.pos.z - eye.z) ** 2);
    if (near.length <= budget) return Infinity;
    near.sort((a, b) => a - b);
    // Never so tight that someone at arm's length turns into blocks.
    return Math.max(8, Math.sqrt(near[budget]));
  }

  updateModels(dt, alpha) {
    const m = this.match;
    this.updateSelf(dt, alpha);
    this.sight.look(this.camera);
    // Screen pixels covered by one metre seen from one metre away.
    const perMetre = this.renderer.domElement.height / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    this.closeUp = 0;
    this.midway = 0;
    for (const crowd of this.crowds) crowd.clear();
    this.fullRange = this.detailRange();
    if (this.replay) {
      const rate = dt * this.replay.speed;
      for (const g of this.replay.ghosts) {
        const model = this.models[g.id];
        const wasAlive = model.root.visible;
        model.root.visible = g.alive && g.id !== this.replay.killer && (!g.air || g.air.out);
        if (g.alive) {
          model.update(g, g.pos, rate);
          if (model.root.visible) this.cull(model, g, rate, perMetre);
        } else if (wasAlive && g.id === this.replayVictim) {
          const k = this.replay.ghosts[this.replay.killer].pos;
          this.addCorpse(model, { x: g.pos.x - k.x, z: g.pos.z - k.z }, this.replayCorpses).group.visible = true;
        }
      }
      for (const c of this.replayCorpses) c.update(rate);
    }
    for (let i = 0; i < (this.replay ? 0 : m.soldiers.length); i++) {
      const s = m.soldiers[i];
      const model = this.models[i];
      // Those still inside the plane are not seen.
      model.root.visible = s.alive && s !== this.viewer && (!s.air || s.air.out);
      if (!s.alive) continue;
      const q = this.prevPos[i];
      const at = { x: lerp(q.x, s.pos.x, alpha), y: lerp(q.y, s.pos.y, alpha), z: lerp(q.z, s.pos.z, alpha) };
      // In a crowd, someone who is not being drawn in full needs no animating.
      if (m.teamSize > 25 && !model.root.parent) {
        model.root.position.set(at.x, at.y, at.z);
        model.root.rotation.y = s.yaw;
      } else model.update(s, at, dt);
      if (model.root.visible) this.cull(model, s, dt, perMetre);
    }
    const who = this.replay ? this.replay.ghosts : m.soldiers;
    this.dropFx.update(m.time, m.opts.drop && !this.replay ? m.flight : null, who, this.models);
    this.corpses = this.corpses.filter((c) => {
      const keep = c.update(dt);
      if (!keep) this.removeCorpse(c);
      return keep;
    });
  }

  frame(now) {
    requestAnimationFrame((t) => this.frame(t));
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.frames++;
    this.fpsT += dt;
    if (this.fpsT >= 0.5) {
      this.fps = Math.round(this.frames / this.fpsT);
      if (this.state === 'playing' && !document.hidden) this.playedFps = this.fps;
      this.frames = 0;
      this.fpsT = 0;
    }
    this.tick(dt);
    this.render();
  }

  tick(dt) {
    this.frameDt = dt;
    const m = this.match;
    this.input.pollPad(dt);
    const running = this.state !== 'paused';
    if (running) this.assist(dt);
    this.touch?.show(this.state === 'playing' && !this.replay);
    if (running) {
      this.clock += dt;
      this.acc += dt;
      let n = 0;
      while (this.acc >= STEP && n++ < 6) {
        this.step();
        this.acc -= STEP;
      }
      if (n >= 6) this.acc = 0;
      // The menu backdrop restarts if its match ever finishes.
      if (this.state === 'menu' && m.over) this.startAttract();
    }
    const alpha = clamp(this.acc / STEP, 0, 1);
    const fdt = running ? dt : 0;
    if (this.pending && running && (this.state === 'ended' || this.match.time >= this.pending.when)) {
      const p = this.pending;
      this.pending = null;
      this.startReplay(p);
    }
    let replayShots = null;
    if (this.replay && running) {
      this.replay.age = (this.replay.age || 0) + fdt;
      replayShots = this.replay.update(fdt);
      // Hold the last frame briefly before cutting away.
      if (this.replay.done) {
        this.replay.hold = (this.replay.hold || 0) + fdt;
        if (this.replay.hold > 0.45) this.endReplay();
      }
    }
    if (this.state === 'ended' && !this.replay && this.clock >= this.endAt) this.showEnd();
    this.updateCamera(fdt, alpha);
    this.updateModels(fdt, alpha);
    if (this.replay && replayShots) this.playShots(replayShots);

    const match = this.match;
    const me = this.me;
    this.level.update(this.clock, this.camera);
    this.effects.syncSmokes(match.smokes, fdt);
    this.effects.syncGrenades(match.projectiles, fdt);
    this.effects.syncZones(match.mode.zones, me?.team ?? 0, this.clock);
    this.effects.syncBattles(this.state === 'menu' ? [] : match.territory.battles, match.world, this.clock);
    this.effects.syncBarrages(match.barrages);
    this.effects.syncDrops(match.drops, this.clock);
    this.effects.update(fdt);
    this.particles.update(fdt, this.camera.position);

    const look = this.input.takeLook();
    if (me) this.updateDrop(match, me);
    if (this.hud.picking) this.hud.moveCursor(look.lookDx, look.lookDy);
    // The eyes come level after landing, unless the player is already looking about.
    if (this.levelView > 0) {
      this.levelView = look.lookDy ? 0 : this.levelView - fdt;
      if (this.levelView > 0) this.input.pitch = damp(this.input.pitch, 0, 7, fdt);
    }
    const ghost = this.replay ? this.replay.ghosts[this.replay.killer] : null;
    this.showGun = ghost ? ghost.alive && !ghost.air && !!ghost.weapon.def : !!me && me.alive && !me.air && this.state !== 'ended';
    if (this.showGun) this.viewmodel.update(ghost || me, ghost ? fdt * this.replay.speed : fdt, ghost ? {} : look);
    document.getElementById('clickme').hidden = !(this.state === 'playing' && !this.noLock && !document.pointerLockElement && !this.input.usingPad && !this.hud.mapOpen);

    // Effects that depend on what the player is doing.
    this.damageFx = damp(this.damageFx, 0, 3.5, fdt);
    const mv = this.motion;
    const turnX = wrapAngle(this.camera.rotation.y - mv.yaw);
    const turnY = this.camera.rotation.x - mv.pitch;
    mv.yaw = this.camera.rotation.y;
    mv.pitch = this.camera.rotation.x;
    const blur = me && this.state === 'playing' && store.settings.motionBlur && fdt > 0 && Math.abs(turnX) < 0.5 ? 0.22 : 0;
    mv.x = clamp(-turnX * blur, -0.025, 0.025);
    mv.y = clamp(turnY * blur, -0.025, 0.025);
    this.autoTune(dt);

    if (!me) return;
    this.audio.setListener(this.camera.position, this.camera.rotation.y, this.camera.rotation.x);
    if (this.state === 'playing') {
      const before = Math.ceil(match.freeze);
      if (match.freeze > 0 && match.freeze < 3 && before !== this.lastCount) {
        this.lastCount = before;
        this.hud.banner(String(before), 'Get ready', '', 0.9);
        this.audio.play('beep');
      }
    }
    if (!me.alive && this.deathInfo && !this.replay) {
      this.hud.deathTimer(
        match.mode.respawn
          ? match.opts.drop && !me.pick && me.respawnT <= 0 ? 'Choose where to drop' : `${match.opts.drop ? 'Dropping' : 'Respawning'} in ${Math.max(0, me.respawnT).toFixed(1)}`
          : this.spectate ? `Spectating ${this.spectate.name} · click to switch` : 'Out until next round',
      );
    }
    this.hud.scoreboard(match, this.input.active && this.input.keys.has('Tab'));
    this.hud.update(fdt, {
      match, me, camera: this.camera, yaw: this.camera.rotation.y, order: match.order, fps: this.fps,
      audio: this.audio, spectating: this.viewer !== me && !ghost ? this.viewer : null,
      viewScoped: (me.alive || !!ghost) && this.viewmodel.scoped && this.showGun,
      scopeZoom: this.viewmodel.scopeZoom,
    });
  }

  render() {
    const r = this.renderer;
    const overlay = this.showGun ? this.viewmodel.scene : null;
    const q = this.quality();
    // Sun shadows are redrawn every other frame, unless there is time to spare.
    const shadow = this.level?.sun.shadow;
    if (shadow) {
      shadow.autoUpdate = q === 'ultra' && this.fps >= 55;
      shadow.needsUpdate = !shadow.map || this.frameCount++ % 2 === 0;
    }
    this.level?.mirrors.render(r, this.scene, this.camera, q === 'ultra' ? 0.75 : q === 'high' && !this.match.map.big ? 0.5 : 0);
    if (this.post) {
      const me = this.me;
      const low = me && me.alive ? clamp((45 - me.hp) / 45, 0, 1) : 0;
      this.post.render(this.scene, this.camera, overlay, this.viewmodel.camera, {
        time: this.clock,
        damage: me ? Math.min(1, this.damageFx + low * 0.5) : 0,
        aim: me && me.alive && !this.viewmodel.scoped ? me.adsT : 0,
        motionX: this.motion.x,
        motionY: this.motion.y,
      });
    } else {
      r.setRenderTarget(null);
      r.clear();
      r.render(this.scene, this.camera);
      if (overlay) {
        r.clearDepth();
        r.render(overlay, this.viewmodel.camera);
      }
    }
    this.renderShowcase();
  }

  renderShowcase() {
    if (this.state !== 'menu') return;
    const panel = document.querySelector('#menu .panel');
    if (!panel) return;
    const left = Math.ceil(panel.getBoundingClientRect().right);
    const width = window.innerWidth - left;
    if (width < 240) return;
    const gunsmith = this.menu.tab === 'loadout';
    this.showcase.update(this.frameDt || 0, store.choice, gunsmith);
    this.showcase.render(this.renderer, left, width, window.innerHeight, gunsmith);
  }
}

function boot() {
  try {
    const game = new Game();
    // Handle for automated tests and for poking around in the console.
    window.renfille = game;
    if (params.has('autostart')) {
      game.noLock = true;
      game.start();
    }
  } catch (err) {
    console.error(err);
    const el = document.getElementById('loading');
    el.hidden = false;
    el.innerHTML = '<b>Renfille could not start.</b><span>It needs a browser with WebGL 2. Try the latest Chrome, Edge, Firefox or Safari.</span>';
  }
}

boot();
