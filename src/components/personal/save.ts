import { announceSessionChange } from "@/lib/auth/sessionSync";
import type { Refusal } from "@/lib/personal/changes";
import type { Problem } from "@/lib/serverErrors";

export type Refused = { ok: false; reason: Refusal } | { ok: false; reason: "server"; problem: Problem; reference: string };

const REFUSALS: Record<Refusal, string> = {
  "signed-out": "You’re signed out. Sign in to save this.",
  "not-found": "Not saved: this isn’t in the catalog anymore.",
  upcoming: "Not out yet.",
  invalid: "Not saved: something in it isn’t right.",
  future: "Not saved: that day hasn’t happened yet.",
  "too-early": "Not saved: it hadn’t aired yet that day.",
  gone: "Not saved: this entry was deleted.",
  "not-saved": "Not moved: your watchlist was changed somewhere else.",
  "not-started": "Not saved: you haven’t started this one.",
  "nothing-left": "Not saved: you’ve watched everything that’s out.",
  changed: "Not saved: this entry was changed somewhere else. Reload to see it.",
};

// Asks the server to change something, and turns whatever goes wrong
// (including no answer at all) into a message.
export async function save<T extends { ok: true }>(
  action: () => Promise<T | Refused>,
): Promise<T | { ok: false; message: string; signedOut?: boolean }> {
  let answer: T | Refused;
  try {
    answer = await action();
  } catch {
    // Offline, or the page is from before an update of the app.
    return { ok: false, message: "Not saved. Check your connection, or reload the page." };
  }
  if (answer.ok) return answer;
  if (answer.reason !== "server") {
    if (answer.reason === "signed-out") announceSessionChange();
    return { ok: false, message: REFUSALS[answer.reason], signedOut: answer.reason === "signed-out" };
  }
  const why = answer.problem === "unexpected" ? "Something went wrong." : "The database isn’t responding. Try again in a moment.";
  return { ok: false, message: `Not saved. ${why} Error code: ${answer.reference}` };
}
