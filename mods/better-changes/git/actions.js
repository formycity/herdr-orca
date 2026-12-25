// Remote sync and review compare different refs. A published feature can
// be up to date with its upstream and still have a diff against main.
export function needsTargetCheck(s) {
  if (!s?.remote || !s.head || !s.branch || s.pause) return false;
  if (s.tracked) return s.ahead > 0;
  // A new task that inherited origin/main must still publish to its own name.
  return s.target === s.base || s.upstream === "refs/remotes/" + s.remote + "/" + s.target ||
    (!s.linked && !s.baseOid);
}

export function syncAction(s) {
  if (!s?.remote || !s.head) return null;
  if (s.checkingTarget) return "checking";
  if (s.targetUnknown) return "fetch";
  if (s.behind) return s.ahead ? "sync" : "pull";
  if (s.ahead) return "push";
  return s.tracked ? null : "publish";
}

export function primaryAction(view) {
  const s = view.sourceState;
  if (!s || view.merge || view.commitMode === "amend" || view.stagedCount || view.conflicts) return null;
  if (view.total) return "stage";
  const remote = syncAction(s);
  if (remote) return remote;
  return s.repo && s.head && s.target !== s.base && view.review?.total ? "lookup" : null;
}

export function actionLabel(action, s) {
  switch (action) {
    case "checking": return "正在检查远端…";
    case "fetch": return "获取远端状态";
    case "publish": return "发布分支";
    case "stage": return "暂存文件";
    case "push": return "推送 ↑" + s.ahead;
    case "pull": return "拉取 ↓" + s.behind;
    case "sync": return "同步 ↑" + s.ahead + " ↓" + s.behind;
    default: return null;
  }
}
