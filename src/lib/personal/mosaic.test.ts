import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseWide, planWall, ratingSize, TALL, WIDE } from "./mosaic";

test("rows hold every show once and fill the width exactly, on any screen", () => {
  for (const full of [1240, 900, 620, 332, 90]) {
    for (const count of [1, 2, 3, 7, 40]) {
      const sizes = Array.from({ length: count }, (_, i) => 1 / (i + 1));
      const { width, rows } = planWall(sizes, full);
      assert.equal(rows.reduce((sum, row) => sum + row.count, 0), count);
      assert.ok(width <= full);
      for (const { count, wide, height } of rows) assert.ok(Math.abs(height * (wide * WIDE + (count - wide) * TALL) - width) < 0.01, `${count} at ${full}`);
    }
  }
  assert.deepEqual(planWall([], 1000).rows, []);
});

test("wide places go to those that need one and have a photo", () => {
  const row = ["a", "long", "c", "no photo"];
  const choose = (wide: number, isOdd = false) => [...chooseWide(row, wide, isOdd, (item) => item === "long", (item) => item !== "no photo")].join();
  assert.equal(choose(0), "");
  assert.equal(choose(1), "long");
  assert.equal(choose(2), "long,a");
  assert.equal(choose(2, true), "long,c");
  assert.equal(choose(4), "long,a,c,no photo");
});

test("better ratings are larger, and unrated is as small as the lowest", () => {
  assert.ok(ratingSize("5") > ratingSize("4.9") && ratingSize("4.9") > ratingSize("4"));
  assert.equal(ratingSize(null), ratingSize("0"));
});
