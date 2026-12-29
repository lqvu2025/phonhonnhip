import type { CollisionWorld } from '../physics/CollisionWorld';
import type { NavGrid, Point } from './NavGrid';

/** Mỗi khung hình chỉ tính tối đa chừng này đường đi, để mười mấy cảnh sát không cùng tính một lúc gây giật. */
const PATHS_PER_FRAME = 2;

export class PathBudget {
  private left = PATHS_PER_FRAME;

  public refill(): void {
    this.left = PATHS_PER_FRAME;
  }

  public take(): boolean {
    if (this.left <= 0) return false;
    this.left--;
    return true;
  }
}

/** Dẫn một người hoặc một xe tới đích: thấy đường thẳng thì đi thẳng, bị nhà chắn thì đi theo đường vòng. */
export class PathFollower {
  private path: Point[] = [];
  private step = 0;
  private goalX = NaN;
  private goalZ = NaN;
  private direct = false;
  private checkIn = 0;
  private repathIn = 0;

  constructor(
    private readonly nav: NavGrid,
    private readonly collision: CollisionWorld,
    private readonly budget: PathBudget,
    /** Bề ngang cần chừa hai bên khi đi thẳng, tính bằng mét. */
    private readonly clearance: number
  ) {}

  /** Điểm cần hướng tới ngay lúc này. */
  public next(pos: Point, goal: Point, dt: number): Point {
    this.checkIn -= dt;
    this.repathIn -= dt;
    const moved = Math.hypot(goal.x - this.goalX, goal.z - this.goalZ);

    if (this.checkIn <= 0 || !(moved < 3)) {
      this.checkIn = 0.15 + Math.random() * 0.05;
      this.direct = this.collision.segmentClear(pos.x, pos.z, goal.x, goal.z, this.clearance);
      if (this.direct) this.path.length = 0;
      else this.skipAhead(pos);
    }
    if (this.direct) return goal;

    const stale = this.path.length === 0 || !(moved < 3) || this.repathIn <= 0;
    if (stale && this.budget.take()) {
      this.path = this.nav.path(pos.x, pos.z, goal.x, goal.z) ?? [];
      this.step = 0;
      this.goalX = goal.x;
      this.goalZ = goal.z;
      this.repathIn = 1.6 + Math.random() * 0.6;
      this.skipAhead(pos);
    }
    if (this.path.length === 0) return goal;

    while (this.step < this.path.length - 1 && Math.hypot(this.path[this.step].x - pos.x, this.path[this.step].z - pos.z) < 1) {
      this.step++;
    }
    return this.path[this.step];
  }

  /** Bỏ qua các điểm giữa đường nếu đã đi thẳng tới điểm xa hơn được, để bước chân không zích zắc theo ô lưới. */
  private skipAhead(pos: Point): void {
    for (let i = Math.min(this.path.length - 1, this.step + 4); i > this.step; i--) {
      if (this.collision.segmentClear(pos.x, pos.z, this.path[i].x, this.path[i].z, this.clearance)) {
        this.step = i;
        return;
      }
    }
  }
}
