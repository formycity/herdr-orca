export { clampOffset as clampScroll } from "./row-window.js";

export function readScroll({ viewHWin, contentHWin, widthWin }, zoom, layoutWidth = Infinity) {
  return {
    viewH: viewHWin / zoom,
    contentH: contentHWin / zoom,
    collapsed: (widthWin == null ? layoutWidth : widthWin / zoom) < 160,
  };
}

export function wheelScriptDelta(deltaY, zoom) {
  return deltaY / zoom;
}

export function thumbGeometry(offset, contentH, viewH) {
  if (!(viewH > 0 && contentH > viewH + 1)) return null;
  const size = Math.min(viewH, Math.max(24, viewH * viewH / contentH));
  const travel = viewH - size;
  const scale = travel > 0 ? (contentH - viewH) / travel : 0;
  return { size, top: scale ? offset / scale : 0, scale };
}

export function dragOffset({ from, y }, positionY, scale, zoom) {
  return from + (positionY - y) * scale / zoom;
}

export function revealOffset(active, owners, sizes, offset, viewH, zoom) {
  const index = owners.findIndex((owner) => owner.ids.includes(active));
  const measured = (key) => sizes[key] != null;
  const heightOf = (key) => sizes[key] / zoom;
  if (index < 0 || !owners.slice(0, index + 1).every(({ key }) => measured(key))) return null;

  const owner = owners[index];
  let top = owners.slice(0, index).reduce((sum, row) => sum + heightOf(row.key), 0);
  let height = heightOf(owner.key);
  const group = owner.sub;
  const rowIndex = group?.rows.findIndex((row) => row.ids.includes(active)) ?? -1;
  if (rowIndex >= 0 && measured(group.head) && group.rows.slice(0, rowIndex + 1).every(({ key }) => measured(key))) {
    top += 4 + heightOf(group.head) + group.rows.slice(0, rowIndex).reduce((sum, row) => sum + heightOf(row.key), 0);
    height = heightOf(group.rows[rowIndex].key);
  }

  const pad = 8;
  if (top - pad < offset) return top - pad;
  if (top + height + pad > offset + viewH) return Math.min(top - pad, top + height + pad - viewH);
  return offset;
}
