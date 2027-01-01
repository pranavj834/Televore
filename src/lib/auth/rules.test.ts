import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { displayNameProblem, normalizeDisplayName, safeReturnPath, signInPath, withReturn, usernameProblem } from "./rules";

describe("usernames", () => {
  test("letters, numbers and underscores, 3 to 20 characters", () => {
    for (const name of ["abc", "pranav_j", "Pranav_J", "a1_", "x".repeat(20), "007"]) {
      assert.equal(usernameProblem(name), null, name);
    }
  });

  test("too short or too long", () => {
    assert.equal(usernameProblem("ab"), "too_short");
    assert.equal(usernameProblem(""), "too_short");
    assert.equal(usernameProblem("x".repeat(21)), "too_long");
  });

  test("other characters", () => {
    for (const name of ["pranav.j", "pranav-j", "pranav j", "prånav", "имя_юзера", "a😀b", "abc\n"]) {
      assert.equal(usernameProblem(name), "invalid_characters", name);
    }
  });

  test("reserved names, in any capitalisation", () => {
    for (const name of ["admin", "Admin", "SETTINGS", "televore", "afterwatch", "sign_in", "support"]) {
      assert.equal(usernameProblem(name), "reserved", name);
    }
  });
});

describe("display names", () => {
  test("any language and emoji, with extra spaces removed", () => {
    for (const name of ["Pranav", "Zoë", "山田 太郎", "José María", "👩‍💻 Coder"]) {
      assert.equal(displayNameProblem(name), null, name);
    }
    assert.equal(normalizeDisplayName("  Pranav   J  "), "Pranav J");
  });

  test("empty, too long, or with invisible characters", () => {
    assert.equal(displayNameProblem("   "), "empty");
    assert.equal(displayNameProblem("x".repeat(51)), "too_long");
    assert.equal(displayNameProblem("😀".repeat(50)), null); // counts characters, not bytes
    assert.equal(displayNameProblem("evil\u202Etxt"), "invalid_characters"); // reverses text
    assert.equal(displayNameProblem("a\u0000b"), "invalid_characters");
    assert.equal(displayNameProblem("a\u200Bb"), "invalid_characters"); // zero-width space
  });
});

describe("returning after sign-in", () => {
  test("only to addresses on this site", () => {
    assert.equal(safeReturnPath("/diary"), "/diary");
    assert.equal(safeReturnPath("/shows/1?tab=seasons#top"), "/shows/1?tab=seasons#top");
    for (const path of ["https://evil.example", "//evil.example", "/\\evil.example", "/.//evil.example", "/x/..//evil.example", "/%2e//evil.example", "/\t/evil.example", "javascript:alert(1)", "", null, undefined]) {
      assert.equal(safeReturnPath(path), "/", String(path));
    }
  });

  test("only to pages worth returning to", () => {
    for (const path of ["/api", "/api/auth/sign-out", "/API/x", "/x/../api/auth", "/sign-in", "/sign-in?next=/diary", "/forgot-password/", "/reset-password?token=x", `/${"x".repeat(1000)}`]) {
      assert.equal(safeReturnPath(path), "/", path);
    }
    for (const path of ["/apiary", "/sign-in-help", "/shows?q=it's%20(a)%20test&x=1"]) assert.notEqual(safeReturnPath(path), "/", path);
    for (const path of [["/diary"], { a: 1 }, 5]) assert.equal(safeReturnPath(path), "/");
  });

  test("addresses that carry the destination survive being read again", () => {
    for (const next of ["/diary", "/shows?q=a%26b%20c&x=1#top", "/shows/1/seasons/2"]) {
      const address = withReturn("/reset-password", next, { token: "a&b=c" });
      const query = new URL(address, "http://x").searchParams;
      assert.deepEqual([safeReturnPath(query.get("next")), query.get("token")], [next, "a&b=c"]);
    }
    assert.equal(withReturn("/forgot-password", "/"), "/forgot-password");
    assert.equal(withReturn("/forgot-password", "//evil.example"), "/forgot-password");
  });

  test("the sign-in address remembers where to return", () => {
    assert.equal(signInPath("/diary"), "/sign-in?next=%2Fdiary");
    assert.equal(signInPath("/"), "/sign-in");
    assert.equal(signInPath("/diary", { ended: true }), "/sign-in?next=%2Fdiary&ended=1");
    assert.equal(signInPath("/", { ended: true }), "/sign-in?ended=1");
    assert.equal(signInPath("https://evil.example"), "/sign-in");
  });
});

test("names that only look right are refused", () => {
  // U+212A is the sign for kelvin, which becomes an ordinary "k" in lowercase.
  assert.equal(usernameProblem("\u212Aelvin"), "invalid_characters");
  assert.equal(usernameProblem("Kelvin"), null);
  for (const blank of ["\u200d\u200d", "\u3164", "\u2800 \u2800", "\ufe0f", "\u115f"]) {
    assert.equal(displayNameProblem(blank), "empty", JSON.stringify(blank));
  }
  assert.equal(displayNameProblem("\u0000"), "invalid_characters");
  for (const name of ["👩‍💻", "❤️", "नमस्ते", "یک‌ها".replace("\u200c", ""), "Zoë", "...", "李"]) {
    assert.equal(displayNameProblem(name), null, name);
  }
});
