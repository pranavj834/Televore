import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, beforeEach, describe, mock, test } from "node:test";
import { clearDevInbox, readDevInbox } from "./devInbox";
import { finishRegistrationMessage } from "./messages";
import { emailTransport, sendEmail } from "./send";

const dir = mkdtempSync(path.join(tmpdir(), "afterwatch-inbox-"));
const saved = { ...process.env };

beforeEach(() => {
  process.env.DEV_INBOX_DIR = dir;
  delete process.env.EMAIL_TRANSPORT;
  (process.env as Record<string, string>).NODE_ENV = "test";
});

after(() => {
  process.env = saved;
  rmSync(dir, { recursive: true, force: true });
});

describe("development inbox", () => {
  test("saves emails instead of sending them, in order, without logging the link", async () => {
    await clearDevInbox();
    const log = mock.method(console, "info", () => {});
    try {
      await sendEmail(finishRegistrationMessage("a@example.com", "http://localhost/link-1", 24));
      await sendEmail(finishRegistrationMessage("b@example.com", "http://localhost/link-2", 24));
    } finally {
      log.mock.restore();
    }
    const inbox = await readDevInbox();
    assert.deepEqual(inbox.map((email) => [email.to, email.link]), [
      ["a@example.com", "http://localhost/link-1"],
      ["b@example.com", "http://localhost/link-2"],
    ]);
    assert.match(inbox[0].text, /http:\/\/localhost\/link-1/);
    assert.doesNotMatch(JSON.stringify(log.mock.calls), /link-|@example/);
  });

  test("an empty or missing inbox has no emails", async () => {
    await clearDevInbox();
    assert.deepEqual(await readDevInbox(), []);
  });
});

describe("choosing how to send", () => {
  test("the development inbox outside production", () => {
    assert.equal(emailTransport(), "dev-inbox");
  });

  test("production refuses to pretend an email was sent", async () => {
    (process.env as Record<string, string>).NODE_ENV = "production";
    assert.equal(emailTransport(), null);
    await assert.rejects(sendEmail(finishRegistrationMessage("a@example.com", "x", 24)), /No email provider/);
    process.env.EMAIL_TRANSPORT = "dev-inbox"; // e.g. a production build tried out locally
    assert.equal(emailTransport(), "dev-inbox");
  });

  test("an unknown provider isn't silently replaced by the inbox", () => {
    process.env.EMAIL_TRANSPORT = "smtp";
    assert.equal(emailTransport(), null);
  });
});
