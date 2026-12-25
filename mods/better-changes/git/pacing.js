// 文件事件只记录一次待刷新。连续写入时也能定期看到最新状态。
export class RefreshPacing {
  constructor() {
    this.interval = 60000;
    this.finished = 0;
    this.cost = 0;
    this.pending = null;
  }

  signal(now) {
    this.pending ??= now + 125;
  }

  due(now, active) {
    const idle = now - this.finished;
    if (this.pending !== null && now >= this.pending &&
        idle >= Math.max(active ? 3000 : 60000, this.cost)) return true;
    return idle >= Math.max(this.interval * (active ? 1 : 5), this.cost);
  }

  start(now) {
    this.pending = null;
    this.started = now;
  }

  finish(now) {
    this.finished = now;
    this.cost = Math.min(300000, Math.max(0, now - this.started));
  }
}
