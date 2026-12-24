import { dragWidth, expandedWidth, releaseWidth, tween, pinPosition } from "./sidebar-width.js";

function check(actual, expected) {
  if (actual !== expected) throw Error(`Expected ${expected}, got ${actual}`);
}

for (const zoom of [0.75, 1, 1.25, 2]) {
  Deno.test(`sidebar follows every pixel at zoom ${zoom}`, () => {
    for (let px = 0; px <= 510; px++) {
      const event = { position: { x: 80 + (px - 268) * zoom } };
      check(dragWidth({ start: 268, x: 80 }, event, zoom), Math.max(76, Math.min(480, px)));
    }
  });
}

Deno.test("only settle on release, preserve arbitrary expanded widths", () => {
  const rail = 76;
    check(releaseWidth(159), rail);
    check(releaseWidth(160), 200);
    check(releaseWidth(207), 207);
    check(tween(320, rail, 0), 320);
    check(tween(320, rail, 160), rail);
    check(tween(rail, 333, 200), 333);
  check(expandedWidth(undefined), 268);
  check(expandedWidth(333), 333);
});

Deno.test("pin positions match wrapped row and centered column endpoints", () => {
  for (let i = 0; i < 20; i++) {
    check(pinPosition(i, 76).x, 18);
    check(pinPosition(i, 76).y, 5 + 44 * i);
    check(pinPosition(i, 180).x, 6 + 44 * (i % 3));
    check(pinPosition(i, 180).y, 5 + 44 * Math.floor(i / 3));
  }
});
