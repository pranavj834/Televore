import assert from "node:assert/strict";
import { test } from "node:test";
import { moveTo, placeOf } from "./order";

const list = [1, 2, 3, 4, 5];

test("moves a show to the front or the end, or next to another one", () => {
  assert.deepEqual(moveTo(list, 4, "front"), [4, 1, 2, 3, 5]);
  assert.deepEqual(moveTo(list, 1, "front"), list);
  assert.deepEqual(moveTo(list, 2, "end"), [1, 3, 4, 5, 2]);
  assert.deepEqual(moveTo(list, 5, "end"), list);
  assert.deepEqual(moveTo(list, 4, { before: 2 }), [1, 4, 2, 3, 5]);
  assert.deepEqual(moveTo(list, 1, { after: 5 }), [2, 3, 4, 5, 1]);
  assert.deepEqual(moveTo(list, 2, { after: 3 }), [1, 3, 2, 4, 5]);
  assert.deepEqual(moveTo(list, 2, { after: 2 }), list);
  assert.deepEqual(list, [1, 2, 3, 4, 5], "the list itself stays");
});

test("says so when one of them isn't there", () => {
  for (const place of ["front", "end", { before: 1 }] as const) assert.equal(moveTo(list, 9, place), null);
  assert.equal(moveTo(list, 1, { after: 9 }), null);
});

test("those that can't be seen keep their order, wherever a show goes", () => {
  const seen = [1, 4, 5]; // 2 and 3 are of another length
  for (const id of seen) {
    for (const next of seen) {
      for (const place of ["front", "end", { before: next }, { after: next }] as const) {
        const others = moveTo(list, id, place)!.filter((other) => other !== id);
        assert.deepEqual(others, list.filter((other) => other !== id));
      }
    }
  }
});

test("a show can be put back where it was", () => {
  for (const id of list) {
    for (const place of ["front", "end", { after: 5 }, { before: 3 }] as const) {
      assert.deepEqual(moveTo(moveTo(list, id, place)!, id, placeOf(list, id)), list);
    }
  }
});
