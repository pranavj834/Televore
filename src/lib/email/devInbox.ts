// A pretend inbox for development and tests: each email is saved as a JSON
// file in .dev-inbox/ (ignored by git) instead of being sent. Nothing leaves
// the computer, and the links inside never appear in the log.

import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { EmailMessage } from "./send";

export type SavedEmail = EmailMessage & { id: string; sentAt: string };

// The "turbopackIgnore" comments below tell the production build that these
// files are data written while the app runs, not part of the app, so it
// doesn't copy the whole project into the build to be safe.

export function devInboxDir(): string {
  return process.env.DEV_INBOX_DIR ?? path.join(process.cwd(), ".dev-inbox");
}

export async function saveToDevInbox(message: EmailMessage): Promise<SavedEmail> {
  const dir = devInboxDir();
  await mkdir(/*turbopackIgnore: true*/ dir, { recursive: true });
  const sentAt = new Date().toISOString();
  // Sortable by time, and unique even for emails sent in the same millisecond.
  const id = `${sentAt.replace(/[:.]/g, "-")}-${randomBytes(4).toString("hex")}`;
  const saved: SavedEmail = { ...message, id, sentAt };
  await writeFile(/*turbopackIgnore: true*/ path.join(dir, `${id}.json`), JSON.stringify(saved, null, 2), "utf8");
  // A reminder of where to look, without the recipient or the link.
  if (process.env.NODE_ENV !== "test") {
    console.info(`[dev inbox] Saved "${message.subject}" in ${dir}`);
  }
  return saved;
}

// Oldest first.
export async function readDevInbox(): Promise<SavedEmail[]> {
  let files: string[];
  try {
    files = (await readdir(/*turbopackIgnore: true*/ devInboxDir())).filter((file) => file.endsWith(".json")).sort();
  } catch {
    return []; // nothing has been sent yet
  }
  return Promise.all(
    files.map(async (file) => JSON.parse(await readFile(path.join(/*turbopackIgnore: true*/ devInboxDir(), file), "utf8"))),
  );
}

export async function clearDevInbox(): Promise<void> {
  await rm(/*turbopackIgnore: true*/ devInboxDir(), { recursive: true, force: true });
}
