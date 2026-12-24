"use server";

// What the pages can ask the server to change. Each of these can be called by
// anyone, with anything: the checks are in changes.ts. Next.js itself refuses
// calls from other sites.

import { refresh } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { logServerError, type Problem } from "@/lib/serverErrors";
import { markWatched, undoMarkWatched, unmarkWatched } from "./changes";

type Failed = { ok: false; reason: "server"; problem: Problem; reference: string };

async function run<T>(doing: string, change: () => Promise<T>): Promise<T | Failed> {
  try {
    const result = await change();
    refresh(); // sends the updated page back with the answer
    return result;
  } catch (error) {
    unstable_rethrow(error);
    return { ok: false, reason: "server", ...logServerError(error, { where: "personal/actions", doing }) };
  }
}

export const markWatchedAction = async (item: unknown) => run("marking as watched", () => markWatched(item));
export const unmarkWatchedAction = async (item: unknown) => run("unmarking as watched", () => unmarkWatched(item));
export const undoMarkWatchedAction = async (added: unknown) => run("undoing marks", () => undoMarkWatched(added));
