// Who is where, so that a soldier can look at those close by instead of at
// everyone. Rebuilt every step.

// Metres to a square: no nearer than the furthest anyone asks about.
const CELL = 2;

export class Crowding {
  constructor(map, count) {
    this.halfW = map.halfW;
    this.halfD = map.halfD;
    this.cols = Math.ceil((map.halfW * 2) / CELL) + 1;
    this.rows = Math.ceil((map.halfD * 2) / CELL) + 1;
    // A list for each square, threaded through the soldiers by id.
    this.head = new Int32Array(this.cols * this.rows).fill(-1);
    this.next = new Int32Array(count).fill(-1);
    this.used = [];
    // Each side's soldiers on their feet: alive and out of the air.
    this.up = [[], []];
  }

  col(x) {
    return Math.max(0, Math.min(this.cols - 1, Math.floor((x + this.halfW) / CELL)));
  }

  row(z) {
    return Math.max(0, Math.min(this.rows - 1, Math.floor((z + this.halfD) / CELL)));
  }

  fill(soldiers) {
    for (const i of this.used) this.head[i] = -1;
    this.used.length = 0;
    this.up[0].length = this.up[1].length = 0;
    for (const s of soldiers) {
      if (!s.alive) continue;
      const i = this.row(s.pos.z) * this.cols + this.col(s.pos.x);
      if (this.head[i] < 0) this.used.push(i);
      this.next[s.id] = this.head[i];
      this.head[i] = s.id;
      if (!s.air) this.up[s.team].push(s);
    }
  }

  // Calls fn with the id of everyone in the squares touching (x, z).
  around(x, z, fn) {
    const c = this.col(x);
    const r = this.row(z);
    for (let j = Math.max(0, r - 1); j <= Math.min(this.rows - 1, r + 1); j++) {
      for (let i = Math.max(0, c - 1); i <= Math.min(this.cols - 1, c + 1); i++) {
        for (let id = this.head[j * this.cols + i]; id >= 0; id = this.next[id]) fn(id);
      }
    }
  }
}
