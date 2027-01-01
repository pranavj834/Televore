"use server";

// What the pages can ask the server to change. Each of these can be called by
// anyone, with anything: the checks are in changes.ts. Next.js itself refuses
// calls from other sites.

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { logServerError, type Problem } from "@/lib/serverErrors";
import { addEntry, deleteEntry, editEntry, markWatched, markWatchedUpTo, moveOnWatchlist, setDropped, setInterest, setWatchlisted, undoMarkWatched, unmarkWatched } from "./changes";

type Failed = { ok: false; reason: "server"; problem: Problem; reference: string };

async function run<T extends { ok: boolean }>(doing: string, change: () => Promise<T>, stay = false): Promise<T | Failed> {
  try {
    const result = await change();
    // Sends the updated page back with the answer, and lets go of the pages that were
    // fetched ahead (see usePrefetch.ts), which `refresh` would keep. Not when it was refused and
    // the page should `stay`: if the session has ended, the updated page would
    // have no form, and what was written in it would be lost.
    if (result.ok || !stay) revalidatePath("/", "layout");
    return result;
  } catch (error) {
    unstable_rethrow(error);
    // The message could quote a review.
    const logged = logServerError(error, { where: "personal/actions", doing }, { hideMessage: true });
    return { ok: false, reason: "server", ...logged };
  }
}

export const markWatchedAction = async (item: unknown) => run("marking as watched", () => markWatched(item));
export const markWatchedUpToAction = async (item: unknown) => run("marking up to an episode", () => markWatchedUpTo(item));
export const unmarkWatchedAction = async (item: unknown) => run("unmarking as watched", () => unmarkWatched(item));
export const undoMarkWatchedAction = async (added: unknown) => run("undoing marks", () => undoMarkWatched(added));

export const addEntryAction = async (entry: unknown) => run("adding an entry", () => addEntry(entry), true);
export const editEntryAction = async (entry: unknown) => run("editing an entry", () => editEntry(entry), true);
export const deleteEntryAction = async (id: unknown) => run("deleting an entry", () => deleteEntry(id));

export const setWatchlistedAction = async (wanted: unknown) => run("changing a watchlist", () => setWatchlisted(wanted));
export const moveOnWatchlistAction = async (wanted: unknown) => run("putting a watchlist in order", () => moveOnWatchlist(wanted));
// In the list of shows, whose buttons would all disappear without explanation.
export const setWatchlistedInListAction = async (wanted: unknown) => run("changing a watchlist", () => setWatchlisted(wanted), true);
export const setDroppedAction = async (wanted: unknown) => run("dropping or resuming a show", () => setDropped(wanted));
export const setInterestAction = async (wanted: unknown) => run("changing an interest", () => setInterest(wanted));
