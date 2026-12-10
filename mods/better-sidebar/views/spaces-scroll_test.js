import { clampScroll, dragOffset, readScroll, revealOffset, thumbGeometry, wheelScriptDelta } from "./spaces-scroll.js";

function close(actual, expected) {
  if (!(Math.abs(actual - expected) < 1e-9)) {
    throw new Error(`Expected ${expected}, got ${actual}`);
  }
}

for (const zoom of [0.9, 1, 1.25]) {
  Deno.test(`Spaces scrolling and thumb endpoints at zoom ${zoom}`, () => {
    const { contentH, viewH } = readScroll({ contentHWin: 400 * zoom, viewHWin: 100 * zoom }, zoom);
    const bottom = clampScroll(Infinity, contentH, viewH);
    close(bottom, 300);
    close((contentH - bottom) * zoom, 100 * zoom);
    const start = thumbGeometry(0, contentH, viewH);
    const end = thumbGeometry(bottom, contentH, viewH);
    close(start.top, 0);
    close(end.top + end.size, viewH);
    close(wheelScriptDelta(30 * zoom, zoom), 30);
    close(dragOffset({ y: 20, from: 0 }, 20 + 75 * zoom, start.scale, zoom), bottom);
    for (const viewport of [24, 12]) {
      const flat = thumbGeometry(5, 400, viewport);
      close(flat.size, viewport);
      close(flat.scale, 0);
      close(dragOffset({ y: 0, from: 5 }, 90, flat.scale, zoom), 5);
    }
  });
}

for (const zoom of [0.9, 1.25]) {
  Deno.test(`Reveal the active row inside a group at zoom ${zoom}`, () => {
    const owners = [
      { key: "previous", ids: [] },
      { key: "group", ids: ["active"], sub: { head: "header", rows: [
        { key: "first", ids: ["other"] },
        { key: "second", ids: ["active"] },
      ] } },
    ];
    const sizes = { previous: 80 * zoom, group: 74 * zoom, header: 20 * zoom, first: 24 * zoom, second: 26 * zoom };
    close(revealOffset("active", owners, sizes, 0, 100, zoom), 62);
    close(revealOffset("active", owners, sizes, 120, 100, zoom), 120);
    close(revealOffset("active", owners, sizes, 130, 100, zoom), 120);
  });
}

Deno.test("Runtime zoom changes clamp using unchanged window measurements", () => {
  const frame = { viewHWin: 500, contentHWin: 1200, widthWin: 150 };
  const before = readScroll(frame, 1);
  const offset = clampScroll(Infinity, before.contentH, before.viewH);
  close(offset, 700);
  const after = readScroll(frame, 1.25);
  close(clampScroll(offset, after.contentH, after.viewH), 560);
  if (readScroll(frame, 0.9).collapsed || !before.collapsed || !after.collapsed) {
    throw new Error("Sidebar width must be compared in script pixels");
  }
});
