// Keyboard, mouse and gamepad, turned into the command object the sim expects.
import { clamp } from '../core/math.js';
import { emptyCmd } from '../sim/soldier.js';

const GAME_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'KeyC', 'ControlLeft', 'KeyR',
  'KeyG', 'KeyQ', 'KeyV', 'KeyF', 'KeyE', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'KeyT', 'KeyM', 'Tab',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);

export class Input {
  constructor(canvas, settings) {
    this.canvas = canvas;
    this.settings = settings;
    this.keys = new Set();
    this.latch = new Set();
    this.buttons = new Set();
    this.yaw = 0;
    this.pitch = 0;
    this.lookDx = 0;
    this.lookDy = 0;
    this.sensScale = 1;
    this.active = false;
    this.adsOn = false;
    this.crouchOn = false;
    this.wheel = 0;
    this.padPrev = [];
    this.usingPad = false;
    this.onAction = () => {};
    this.requireLock = true;
    this.touch = null;
    this.usingTouch = false;

    window.addEventListener('keydown', (e) => {
      if (!this.active) return;
      if (GAME_KEYS.has(e.code)) e.preventDefault();
      this.usingPad = false;
      if (e.repeat) return;
      this.keys.add(e.code);
      this.latch.add(e.code);
      this.press(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('mousedown', (e) => {
      // The first click only captures the mouse.
      if (!this.active || this.usingTouch || (this.requireLock && !document.pointerLockElement)) return;
      e.preventDefault();
      this.usingPad = false;
      this.buttons.add(e.button);
      this.latch.add('Mouse' + e.button);
      if (e.button === 2 && this.settings.toggleAds) this.adsOn = !this.adsOn;
      if (e.button === 0) this.onAction('click');
    });
    window.addEventListener('mouseup', (e) => this.buttons.delete(e.button));
    window.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('mousemove', (e) => {
      if (!this.active || !document.pointerLockElement) return;
      // Some browsers report a large jump on the first locked event.
      if (Math.abs(e.movementX) > 500 || Math.abs(e.movementY) > 500) return;
      this.look(e.movementX, e.movementY, 0.0022 * this.settings.sensitivity);
    });
    window.addEventListener('wheel', (e) => {
      if (this.active) this.wheel = Math.sign(e.deltaY);
    }, { passive: true });
    window.addEventListener('blur', () => this.clear());
  }

  look(dx, dy, sens) {
    const s = sens * this.sensScale;
    this.yaw -= dx * s;
    this.pitch = clamp(this.pitch - dy * s * (this.settings.invertY ? -1 : 1), -1.5, 1.5);
    this.lookDx += dx;
    this.lookDy += dy;
  }

  press(code) {
    if (code === 'KeyC' || code === 'ControlLeft') {
      if (this.settings.toggleCrouch) this.crouchOn = !this.crouchOn;
    }
    if (code === 'Space' || code === 'ShiftLeft') this.crouchOn = false;
    if (code === 'Digit3') this.onAction('recon');
    if (code === 'Digit4') this.onAction('barrage');
    if (code === 'Digit5') this.onAction('plate');
    if (code === 'KeyT') this.onAction('order');
    if (code === 'KeyM') this.onAction('map');
  }

  clear() {
    this.keys.clear();
    this.latch.clear();
    this.buttons.clear();
    this.adsOn = false;
    this.crouchOn = false;
  }

  down(...codes) {
    return codes.some((c) => this.keys.has(c) || this.latch.has(c));
  }

  mouse(b) {
    return this.buttons.has(b) || this.latch.has('Mouse' + b);
  }

  pollPad(dt) {
    const pad = navigator.getGamepads?.()[0];
    this.pad = null;
    if (!pad || !this.active) return;
    const dead = (v) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86);
    const [lx, ly, rx, ry] = [0, 1, 2, 3].map((i) => dead(pad.axes[i] || 0));
    const pressed = pad.buttons.map((b) => b.pressed || b.value > 0.4);
    const edge = (i) => pressed[i] && !this.padPrev[i];
    if (lx || ly || rx || ry || pressed.some(Boolean)) this.usingPad = true;
    if (rx || ry) {
      const curve = (v) => v * Math.abs(v);
      this.look(curve(rx) * 1300 * dt, curve(ry) * 850 * dt, 0.0022 * this.settings.sensitivity);
    }
    if (edge(1)) this.crouchOn = !this.crouchOn;
    if (edge(0)) this.crouchOn = false;
    if (edge(3)) this.padSwap = true;
    if (edge(12)) this.onAction('recon');
    if (edge(15)) this.onAction('barrage');
    if (edge(13)) this.onAction('plate');
    if (edge(14)) this.onAction('order');
    if (edge(8)) this.onAction('map');
    if (edge(9)) this.onAction('pause');
    if (edge(7)) this.onAction('click');
    this.padPrev = pressed;
    this.pad = { lx, ly, pressed };
  }

  // Build one simulation command. `me` is the player soldier.
  command(me) {
    const cmd = emptyCmd();
    const k = (on) => (on ? 1 : 0);
    cmd.mz = k(this.down('KeyW', 'ArrowUp')) - k(this.down('KeyS', 'ArrowDown'));
    cmd.mx = k(this.down('KeyD', 'ArrowRight')) - k(this.down('KeyA', 'ArrowLeft'));
    cmd.jump = this.down('Space');
    cmd.crouch = this.settings.toggleCrouch ? this.crouchOn : this.down('KeyC', 'ControlLeft') || this.crouchOn;
    cmd.sprint = this.down('ShiftLeft', 'ShiftRight');
    cmd.fire = this.mouse(0);
    cmd.ads = this.settings.toggleAds ? this.adsOn : this.mouse(2);
    cmd.reload = this.down('KeyR');
    cmd.use = this.down('KeyE');
    cmd.melee = this.down('KeyV', 'KeyF');
    cmd.grenade = this.down('KeyG');
    cmd.tactical = this.down('KeyQ');
    if (this.latch.has('Digit1')) cmd.slot = 0;
    else if (this.latch.has('Digit2')) cmd.slot = 1;
    if (this.wheel || this.padSwap) cmd.slot = 1 - me.current;

    const pad = this.pad;
    if (pad) {
      const p = pad.pressed;
      if (pad.lx || pad.ly) {
        cmd.mx = pad.lx;
        cmd.mz = -pad.ly;
      }
      cmd.jump ||= !!p[0];
      cmd.reload ||= !!p[2];
      cmd.use ||= !!p[2];
      cmd.tactical ||= !!p[4];
      cmd.grenade ||= !!p[5];
      cmd.ads ||= !!p[6];
      cmd.fire ||= !!p[7];
      cmd.sprint ||= !!p[10];
      cmd.melee ||= !!p[11];
    }
    const t = this.touch;
    if (t && this.usingTouch) {
      const has = (n) => t.held.has(n) || this.latch.has('Touch:' + n);
      if (t.mx || t.mz) {
        cmd.mx = t.mx;
        cmd.mz = t.mz;
      }
      cmd.sprint ||= t.sprint;
      cmd.ads ||= t.ads;
      cmd.crouch ||= t.crouch;
      for (const n of ['jump', 'reload', 'use', 'grenade', 'tactical', 'melee']) cmd[n] ||= has(n);
      cmd.fire ||= has('fire') || this.autoFiring;
    }
    // Aiming or firing cancels sprint.
    if (cmd.ads || cmd.fire) cmd.sprint = false;
    cmd.yaw = this.yaw;
    cmd.pitch = this.pitch;
    return cmd;
  }

  // Called after a simulation step has consumed the latched presses.
  consume() {
    this.latch.clear();
    this.wheel = 0;
    this.padSwap = false;
  }

  takeLook() {
    const out = { lookDx: this.lookDx, lookDy: this.lookDy };
    this.lookDx = this.lookDy = 0;
    return out;
  }
}
