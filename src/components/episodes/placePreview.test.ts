import assert from "node:assert/strict";
import { test } from "node:test";
import { placePreview, type Box, type Size } from "./placePreview";

const preview: Size = { width: 352, height: 380 };
const desktop: Size = { width: 1280, height: 800 };
const phone: Size = { width: 390, height: 844 };
const row = (left: number, top: number, width: number, height = 52): Box => ({
  left, top, right: left + width, bottom: top + height,
});
const assertOnScreen = (place: { left: number; top: number }, screen: Size, size = preview) => {
  assert.ok(place.left >= 12 && place.left + size.width <= screen.width - 12, `left ${place.left}`);
  assert.ok(place.top >= 12 && place.top + size.height <= screen.height - 12, `top ${place.top}`);
};

test("beside the episode on wide screens, left first", () => {
  const place = placePreview(row(500, 300, 600), preview, desktop);
  assert.equal(place.side, "left");
  assert.equal(place.left, 500 - 12 - 352);
  assert.equal(place.top, 300 + 26 - 190); // centred on the row
  assertOnScreen(place, desktop);
});

test("on the right when the left is too narrow", () => {
  const place = placePreview(row(100, 300, 400), preview, desktop);
  assert.equal(place.side, "right");
  assertOnScreen(place, desktop);
});

test("never past the top or bottom of the screen", () => {
  assertOnScreen(placePreview(row(500, 2, 600), preview, desktop), desktop);
  assertOnScreen(placePreview(row(500, 760, 600), preview, desktop), desktop);
});

test("below or above the episode when neither side has room", () => {
  const narrow: Size = { width: 760, height: 900 };
  const near = placePreview(row(200, 100, 500), preview, narrow);
  assert.equal(near.side, "below");
  assert.equal(near.top, 100 + 52 + 12);
  assertOnScreen(near, narrow);

  const low = placePreview(row(200, 800, 500), preview, narrow);
  assert.equal(low.side, "above");
  assert.equal(low.top, 800 - 12 - 380);
  assertOnScreen(low, narrow);
});

test("a sheet along the bottom on phones", () => {
  for (const top of [20, 400, 790]) {
    const place = placePreview(row(16, top, 358), { width: 366, height: 500 }, phone);
    assert.equal(place.side, "sheet");
    assert.equal(place.top, 844 - 12 - 500);
    assert.equal(place.left, 12);
    assertOnScreen(place, phone, { width: 366, height: 500 });
  }
});

test("a preview larger than the screen starts at its top-left corner", () => {
  const tiny: Size = { width: 320, height: 300 };
  const place = placePreview(row(12, 120, 296), preview, tiny);
  assert.equal(place.left, 12);
  assert.equal(place.top, 12);
});
