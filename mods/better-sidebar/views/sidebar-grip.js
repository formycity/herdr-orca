import { div } from "gpui-kit";
import { layout, run, settings, shared, setShared } from "herdr";
import { findNode } from "./find-node.js";
import { RAIL_WIDTH, dragWidth, expandedWidth, releaseWidth, tween } from "./sidebar-width.js";

const width = () => findNode(layout(), "sidebar")?.size?.px;
const resize = px => run("layout.resize", { id: "sidebar", px });

function remember(px, folded) {
  if (px >= 160) setShared("sidebar.width", expandedWidth(px));
  if (shared("sidebar.collapsed") !== folded) setShared("sidebar.collapsed", folded);
}

let animation = 0;
function settle(start, target, cx) {
  const token = ++animation;
  if (start === target) return;
  const began = Date.now();
  let last = start;
  function frame(cx) {
    if (token !== animation) return;
    const px = tween(start, target, Date.now() - began);
    if (last !== px) resize(px);
    last = px;
    if (px !== target) cx.timer.after(16, frame);
  }
  cx.timer.after(16, frame);
}

export function toggleSidebar(_event, cx) {
  const px = width();
  if (!Number.isFinite(px)) return;
  const fold = px >= 160;
  remember(px, fold);
  settle(px, fold ? RAIL_WIDTH : expandedWidth(shared("sidebar.width")), cx);
}

export function sidebarGrip(view, t) {
  return div().id("sidebar-grip").absolute().right(0).top(0).bottom(0).w(5)
    .cursor_ew_resize().hover(s => s.bg(t.dim + "55"))
    .on_mouse_down("left", (e, cx) => {
      cx.stop_propagation();
      ++animation;
      if (e.click_count === 2) return toggleSidebar(e, cx);
      const start = width();
      if (!Number.isFinite(start)) return;
      view.drag = { start, x: e.position.x, px: start };
      cx.notify();
    })
    .when(Boolean(view.drag), el => {
      const finish = cx => {
        const d = view.drag;
        view.drag = null;
        // A fold restores the width before the gesture, not the last small step.
        if (d) {
          const target = releaseWidth(d.px);
          const folded = target === RAIL_WIDTH;
          if (d.px !== d.start || target !== d.start)
            remember(folded ? d.start : target, folded);
          settle(d.px, target, cx);
        }
        cx.notify();
      };
      return el.bg(t.accent)
        .on_window_mouse_move((e, cx) => {
          const d = view.drag;
          if (!d) return;
          if (e.pressed_button !== "left") return finish(cx);
          const px = dragWidth(d, e, settings().zoom || 1);
          if (px === d.px) return;
          d.px = px;
          resize(px);
        })
        .on_window_mouse_up("left", (_e, cx) => finish(cx));
    });
}
