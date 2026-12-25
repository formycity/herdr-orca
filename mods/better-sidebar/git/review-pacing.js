const MIN = 60000;

// 只限制后台自动查询。切换工作区或手动刷新不等待后台队列。
export function reviewDue(last, place, now) {
  if (!last || last.branch !== place.branch || last.head !== place.head) return true;
  const delay = last.failures ? Math.min(15, 2 ** (last.failures - 1))
    : place.active ? 1 : last.empty ? 15 : 5;
  return now - last.at >= delay * MIN;
}

export class BackgroundBudget {
  starts = [];

  take(now) {
    this.starts = this.starts.filter(t => now - t < 5 * MIN);
    if (this.starts.length >= 20 || (this.starts.length && now - this.starts[this.starts.length - 1] < 10000)) return false;
    this.starts.push(now);
    return true;
  }
}
