import assert from "node:assert/strict";
import test from "node:test";
import { sharpSizes } from "./sharpness";

test("asks for more pixels than a place has, most of all on ordinary screens", () => {
  assert.equal(sharpSizes("46px"), "(max-resolution: 1.4dppx) calc(46px * 2), calc(46px * 1.25)");
});

test("keeps the conditions, and their order", () => {
  assert.equal(
    sharpSizes("(max-width: 760px) 46vw, 190px"),
    "(max-width: 760px) and (max-resolution: 1.4dppx) calc(46vw * 2), (max-width: 760px) calc(46vw * 1.25), (max-resolution: 1.4dppx) calc(190px * 2), calc(190px * 1.25)",
  );
});
