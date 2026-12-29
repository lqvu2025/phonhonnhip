import type { CollisionWorld } from '../physics/CollisionWorld';

export interface Point {
  x: number;
  z: number;
}

const DIAGONAL = 1.41421;

/**
 * Lưới ô vuông của thành phố để tìm đường vòng qua nhà cửa (A* tám hướng).
 * Người và xe dùng hai lưới riêng vì xe cần khoảng trống rộng hơn.
 */
export class NavGrid {
  public readonly size: number;
  private readonly half: number;
  private readonly open: Uint8Array;
  private readonly cost: Float32Array;
  private readonly g: Float32Array;
  private readonly f: Float32Array;
  private readonly from: Int32Array;
  private readonly seen: Uint32Array;
  private readonly done: Uint32Array;
  private run = 0;
  private heap: number[] = [];

  constructor(
    collision: CollisionWorld,
    padding: number,
    private readonly cell = 2,
    costAt: (x: number, z: number) => number = () => 1
  ) {
    this.half = collision.worldLimit;
    this.size = Math.ceil((this.half * 2) / cell);
    const n = this.size * this.size;
    this.open = new Uint8Array(n);
    this.cost = new Float32Array(n);
    this.g = new Float32Array(n);
    this.f = new Float32Array(n);
    this.from = new Int32Array(n);
    this.seen = new Uint32Array(n);
    this.done = new Uint32Array(n);
    for (let k = 0; k < n; k++) {
      const p = this.center(k);
      this.open[k] = collision.isPointBlocked(p.x, p.z, padding) ? 0 : 1;
      this.cost[k] = costAt(p.x, p.z);
    }
  }

  /** Điểm trống gần nhất, hoặc null nếu quanh đó bị bít hết. */
  public nearest(x: number, z: number, rings = 8): Point | null {
    const k = this.nearestCell(x, z, rings);
    return k < 0 ? null : this.center(k);
  }

  /** Đường đi từ a tới b, đã bỏ các điểm thừa trên đoạn thẳng; null nếu không tới được. */
  public path(ax: number, az: number, bx: number, bz: number): Point[] | null {
    const start = this.nearestCell(ax, az, 8);
    const goal = this.nearestCell(bx, bz, 8);
    if (start < 0 || goal < 0) return null;

    const W = this.size;
    const { g, f, from, seen, done, open, cost, heap } = this;
    const run = ++this.run;
    const goalI = goal % W;
    const goalJ = Math.floor(goal / W);
    const estimate = (k: number): number => {
      const di = Math.abs((k % W) - goalI);
      const dj = Math.abs(Math.floor(k / W) - goalJ);
      return Math.max(di, dj) + (DIAGONAL - 1) * Math.min(di, dj);
    };

    heap.length = 0;
    seen[start] = run;
    g[start] = 0;
    from[start] = -1;
    f[start] = estimate(start);
    this.push(start);

    let found = false;
    while (heap.length > 0) {
      const k = this.pop();
      if (k === goal) {
        found = true;
        break;
      }
      if (done[k] === run) continue;
      done[k] = run;
      const i = k % W;
      const j = Math.floor(k / W);
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const a = i + di;
          const b = j + dj;
          if ((di === 0 && dj === 0) || a < 0 || b < 0 || a >= W || b >= W) continue;
          const n = b * W + a;
          // Đi chéo thì hai ô kề cũng phải trống, để không cắt qua góc nhà
          if (!open[n] || done[n] === run || (di !== 0 && dj !== 0 && (!open[j * W + a] || !open[b * W + i]))) continue;
          const c = Math.fround(g[k] + (di !== 0 && dj !== 0 ? DIAGONAL : 1) * cost[n]);
          if (seen[n] === run && g[n] <= c) continue;
          seen[n] = run;
          g[n] = c;
          from[n] = k;
          f[n] = c + estimate(n);
          this.push(n);
        }
      }
    }
    if (!found) return null;

    const cells: number[] = [];
    for (let k = goal; k >= 0; k = from[k]) cells.push(k);
    cells.reverse();
    // Chỉ giữ các chỗ đổi hướng
    const out: Point[] = [];
    for (let i = 0; i < cells.length; i++) {
      const straight = i > 0 && i < cells.length - 1 && cells[i] - cells[i - 1] === cells[i + 1] - cells[i];
      if (!straight) out.push(this.center(cells[i]));
    }
    return out;
  }

  private center(k: number): Point {
    return {
      x: -this.half + ((k % this.size) + 0.5) * this.cell,
      z: -this.half + (Math.floor(k / this.size) + 0.5) * this.cell,
    };
  }

  private nearestCell(x: number, z: number, rings: number): number {
    const W = this.size;
    const clampCell = (v: number): number => Math.max(0, Math.min(W - 1, Math.floor((v + this.half) / this.cell)));
    const i0 = clampCell(x);
    const j0 = clampCell(z);
    for (let r = 0; r <= rings; r++) {
      let best = -1;
      let bestD = Infinity;
      for (let j = Math.max(0, j0 - r); j <= Math.min(W - 1, j0 + r); j++) {
        for (let i = Math.max(0, i0 - r); i <= Math.min(W - 1, i0 + r); i++) {
          if (Math.max(Math.abs(i - i0), Math.abs(j - j0)) !== r) continue;
          const k = j * W + i;
          if (!this.open[k]) continue;
          const p = this.center(k);
          const d = Math.hypot(p.x - x, p.z - z);
          if (d < bestD) {
            bestD = d;
            best = k;
          }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  private push(k: number): void {
    const { heap, f } = this;
    let c = heap.push(k) - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (f[heap[p]] <= f[k]) break;
      heap[c] = heap[p];
      c = p;
    }
    heap[c] = k;
  }

  private pop(): number {
    const { heap, f } = this;
    const top = heap[0];
    const last = heap.pop() as number;
    if (heap.length > 0) {
      let c = 0;
      for (;;) {
        let n = c * 2 + 1;
        if (n >= heap.length) break;
        if (n + 1 < heap.length && f[heap[n + 1]] < f[heap[n]]) n++;
        if (f[heap[n]] >= f[last]) break;
        heap[c] = heap[n];
        c = n;
      }
      heap[c] = last;
    }
    return top;
  }
}
