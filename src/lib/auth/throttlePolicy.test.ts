import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { lockedMessage, waitAfter } from "./throttlePolicy";

describe("waiting after unsuccessful sign-ins", () => {
  test("none for the first 3, then 1, 5, 15 and 30 minutes, and never longer", () => {
    const minutes = [1, 2, 3, 4, 5, 6, 7, 8, 50, 10_000].map((failures) => waitAfter(failures) / 60_000);
    assert.deepEqual(minutes, [0, 0, 0, 1, 5, 15, 30, 30, 30, 30]);
  });

  test("the message says how long, and that resetting the password helps", () => {
    assert.match(lockedMessage(42), /try again in 1 minute, or reset your password/);
    assert.match(lockedMessage(61), /2 minutes/);
    assert.match(lockedMessage(30 * 60), /30 minutes/);
  });
});
