// On-screen controls for phones and tablets: a floating stick on the left, drag
// to look on the right, and thumb buttons.
const BUTTONS = [
  ['fire', 'Fire'], ['ads', 'Aim'], ['jump', 'Jump'], ['crouch', 'Duck'], ['reload', 'Load'],
  ['swap', 'Swap'], ['grenade', 'Frag'], ['tactical', 'Tac'], ['melee', 'Knife'], ['use', 'Take'],
];
const TAPS = [['pause', 'II'], ['order', 'Squad'], ['score', 'Score'], ['map', 'Map'], ['fire2', 'Fire']];
const HOLD_STICK = 58;

export const isTouchDevice = () =>
  'ontouchstart' in window && window.matchMedia('(pointer: coarse)').matches;

export class TouchControls {
  constructor(input) {
    this.input = input;
    this.state = { mx: 0, mz: 0, sprint: false, held: new Set(), ads: false, crouch: false };
    input.touch = this.state;

    const root = (this.root = document.createElement('div'));
    root.id = 'touch';
    root.hidden = true;
    root.innerHTML = `<div class="stick" hidden><i></i></div>${[...BUTTONS, ...TAPS]
      .map(([id, label]) => `<button class="t-${id}" data-touch="${id}">${label}</button>`)
      .join('')}`;
    document.body.append(root);
    this.stick = root.querySelector('.stick');
    this.knob = this.stick.firstElementChild;
    this.pointers = new Map();

    root.addEventListener('pointerdown', (e) => this.down(e));
    root.addEventListener('pointermove', (e) => this.move(e));
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) root.addEventListener(type, (e) => this.up(e));
    // Streak rewards are used by tapping them.
    document.getElementById('streaks').addEventListener('pointerdown', (e) => {
      const index = [...e.currentTarget.children].indexOf(e.target.closest('#streaks > div'));
      if (index >= 0) input.onAction(['recon', 'barrage', 'plate'][index]);
    });
  }

  show(on) {
    this.root.hidden = !on;
    if (!on) this.release();
  }

  release() {
    this.pointers.clear();
    this.stick.hidden = true;
    Object.assign(this.state, { mx: 0, mz: 0, sprint: false, ads: false, crouch: false });
    this.state.held.clear();
    this.root.querySelectorAll('.on').forEach((b) => b.classList.remove('on'));
  }

  down(e) {
    e.preventDefault();
    this.root.setPointerCapture(e.pointerId);
    const button = e.target.closest?.('[data-touch]');
    if (button) {
      const id = button.dataset.touch;
      if (id === 'pause' || id === 'order' || id === 'map') return this.input.onAction(id);
      if (id === 'score') {
        this.input.keys.add('Tab');
        this.pointers.set(e.pointerId, { kind: 'score' });
        return;
      }
      if (id === 'ads' || id === 'crouch') {
        this.state[id] = !this.state[id];
        button.classList.toggle('on', this.state[id]);
      } else if (id === 'swap') {
        this.input.padSwap = true;
      } else {
        const name = id === 'fire2' ? 'fire' : id;
        this.state.held.add(name);
        this.input.latch.add('Touch:' + name);
        if (name === 'fire') this.input.onAction('click');
        if (name === 'jump') {
          this.state.crouch = false;
          this.root.querySelector('.t-crouch').classList.remove('on');
        }
      }
      // Dragging from the fire button also looks around.
      this.pointers.set(e.pointerId, { kind: 'button', id: id === 'fire2' ? 'fire' : id, look: id === 'fire', x: e.clientX, y: e.clientY });
      return;
    }
    if (e.clientX < window.innerWidth * 0.42 && ![...this.pointers.values()].some((p) => p.kind === 'stick')) {
      this.pointers.set(e.pointerId, { kind: 'stick', x: e.clientX, y: e.clientY });
      this.stick.hidden = false;
      this.stick.style.left = `${e.clientX}px`;
      this.stick.style.top = `${e.clientY}px`;
      this.knob.style.transform = '';
    } else {
      this.pointers.set(e.pointerId, { kind: 'look', x: e.clientX, y: e.clientY });
    }
  }

  move(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    if (p.kind === 'stick') {
      let dx = e.clientX - p.x;
      let dy = e.clientY - p.y;
      const len = Math.hypot(dx, dy);
      const reach = Math.min(1, len / HOLD_STICK);
      if (len > 0) {
        dx /= len;
        dy /= len;
      }
      this.state.mx = dx * reach;
      this.state.mz = -dy * reach;
      // Pushing well past the rim forwards sprints.
      this.state.sprint = len > HOLD_STICK * 1.5 && -dy > 0.8;
      this.knob.style.transform = `translate(${dx * reach * HOLD_STICK}px, ${dy * reach * HOLD_STICK}px)`;
    } else if (p.kind === 'look' || p.look) {
      this.input.look(e.clientX - p.x, e.clientY - p.y, 0.005 * this.input.settings.sensitivity);
      p.x = e.clientX;
      p.y = e.clientY;
    }
  }

  up(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    this.pointers.delete(e.pointerId);
    if (p.kind === 'stick') {
      this.stick.hidden = true;
      Object.assign(this.state, { mx: 0, mz: 0, sprint: false });
    } else if (p.kind === 'button') {
      this.state.held.delete(p.id);
    } else if (p.kind === 'score') {
      this.input.keys.delete('Tab');
    }
  }
}
