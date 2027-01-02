import assert from "node:assert/strict";
import { test } from "node:test";
import { describeAuthFailure, describeSettingsFailure, describeSignInLimits, formatCountdown, formatWait, initialsFor, isDeadLink, signInLimits } from "./authErrors";

test("waiting times are rounded up and read naturally", () => {
  assert.equal(formatWait(1), "1 second");
  assert.equal(formatWait(0.2), "1 second");
  assert.equal(formatWait(45), "45 seconds");
  assert.equal(formatWait(60), "1 minute");
  assert.equal(formatWait(61), "2 minutes");
  assert.equal(formatWait(30 * 60), "30 minutes");
  assert.equal(formatCountdown(45), "0:45");
  assert.equal(formatCountdown(899.2), "15:00");
  assert.equal(formatCountdown(-3), "0:00");
});

test("refused sign-ins name every limit that applies, and the longer wait", () => {
  assert.match(describeSignInLimits({ account: 300 })!, /this account\..*wait 5 minutes/);
  assert.match(describeSignInLimits({ connection: 42 })!, /your connection\..*wait less than a minute/);
  assert.match(describeSignInLimits({ account: 60, connection: 20 })!, /this account, and .*your connection\..*wait 1 minute/);
  assert.match(describeSignInLimits({ account: 20, connection: 60 })!, /this account, and .*your connection\..*wait 1 minute/);
  assert.equal(describeSignInLimits({ account: 0, connection: 0 }), null);

  const refused = { status: 429, code: "TOO_MANY_FAILED_SIGN_INS", message: "", retryAfterSeconds: 60 };
  assert.deepEqual(signInLimits({ ...refused, limits: { account: 50, connection: 60 } }), { account: 50, connection: 60 });
  assert.deepEqual(signInLimits(refused), { account: 60 });
  assert.deepEqual(signInLimits({ ...refused, code: "" }), { connection: 60 });
  assert.equal(signInLimits({ ...refused, status: 401 }), null);
});

test("on the settings page, problems go to the right field", () => {
  const at = (code: string, status = 400) => describeSettingsFailure({ status, code, message: "Why.", retryAfterSeconds: status === 429 ? 60 : undefined });
  assert.equal(at("INVALID_PASSWORD").field, "currentPassword");
  assert.equal(at("PASSWORD_UNCHANGED").field, "password");
  assert.equal(at("PASSWORD_COMPROMISED").field, "password");
  assert.equal(at("DISPLAY_NAME_TOO_LONG").field, "displayName");
  assert.equal(at("USERNAME_IS_ALREADY_TAKEN").field, "username");
  assert.deepEqual(at("TOO_MANY_WRONG_PASSWORDS", 429), { message: "Why.", waitSeconds: 60 });
  assert.match(at("", 429).message, /your connection/);
  assert.equal(at("INVALID_EMAIL").field, undefined, "there's no such field here");
});

test("other connection limits say how long to wait", () => {
  const ip = describeAuthFailure({ status: 429, code: "", message: "Too many requests", retryAfterSeconds: 42 });
  assert.equal(ip.waitSeconds, 42);
  assert.match(ip.message, /your connection.*42 seconds/);
});

test("problems with a field are shown next to it", () => {
  assert.equal(describeAuthFailure({ status: 400, code: "PASSWORD_COMPROMISED", message: "Leaked." }).field, "password");
  assert.equal(describeAuthFailure({ status: 400, code: "USERNAME_IS_ALREADY_TAKEN", message: "" }).field, "username");
  assert.equal(describeAuthFailure({ status: 400, code: "USERNAME_RESERVED", message: "Not available." }).field, "username");
  assert.equal(describeAuthFailure({ status: 400, code: "INVALID_EMAIL", message: "" }).field, "email");
});

test("reset links that no longer work are recognised", () => {
  const failure = { status: 400, message: "" };
  assert.ok(isDeadLink({ ...failure, code: "INVALID_TOKEN" }));
  assert.ok(isDeadLink({ ...failure, code: "USER_NOT_FOUND" }));
  assert.ok(!isDeadLink({ ...failure, code: "PASSWORD_COMPROMISED" }));
});

test("wrong details don't reveal whether the account exists", () => {
  const error = describeAuthFailure({ status: 401, code: "INVALID_EMAIL_OR_PASSWORD", message: "" });
  assert.equal(error.field, undefined);
  assert.doesNotMatch(error.message, /no account|not found|doesn’t exist/i);
});

test("server problems keep their error code; unreachable servers are explained", () => {
  const error = describeAuthFailure({ status: 503, code: "SERVER_UNAVAILABLE", message: "", problem: "unavailable", reference: "AB12" });
  assert.equal(error.reference, "AB12");
  assert.match(error.message, /database/);
  assert.match(describeAuthFailure({ status: 0, code: "NETWORK", message: "" }).message, /internet connection/);
  assert.match(describeAuthFailure({ status: 403, code: "", message: "Invalid origin" }).message, /reload/);
});

test("initials", () => {
  assert.equal(initialsFor("Ada Lovelace"), "AL");
  assert.equal(initialsFor("pranav_j"), "PJ");
  assert.equal(initialsFor("heisenberg"), "H");
  assert.equal(initialsFor("Night_Owl_12345"), "NO");
  assert.equal(initialsFor("42"), "4");
  assert.equal(initialsFor("  ada  lovelace  byron "), "AB");
  assert.equal(initialsFor("Ölaf"), "Ö");
  assert.equal(initialsFor("👩‍💻 coder"), "👩‍💻C");
  assert.equal(initialsFor("   "), "?");
});
