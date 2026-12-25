// Remote sync and review compare different refs. A published feature can
// be up to date with its upstream and still have a diff against main.
export function syncAction(s) {
  if (!s?.remote || !s.head) return null;
  if (s.behind) return s.ahead ? "sync" : "pull";
  if (!s.tracked) return "publish";
  return s.ahead ? "push" : null;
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
    case "publish": return "Publish Branch";
    case "stage": return "Stage Files";
    case "push": return "Push ↑" + s.ahead;
    case "pull": return "Pull ↓" + s.behind;
    case "sync": return "Sync ↑" + s.ahead + " ↓" + s.behind;
    default: return null;
  }
}
