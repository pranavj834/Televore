import { announceSessionChange } from "@/lib/auth/sessionSync";
import type { Refusal } from "@/lib/personal/changes";
import type { Problem } from "@/lib/serverErrors";

type Refused = { ok: false; reason: Refusal } | { ok: false; reason: "server"; problem: Problem; reference: string };

const REFUSALS: Record<Refusal, string> = {
  "signed-out": "You’re signed out. Sign in to save this.",
  "not-found": "Not saved: this isn’t in the catalog anymore.",
  upcoming: "Not out yet.",
};

// Asks the server to change something, and turns whatever goes wrong
// (including no answer at all) into a message.
export async function save<T extends { ok: true }>(
  action: () => Promise<T | Refused>,
): Promise<T | { ok: false; message: string }> {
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
    return { ok: false, message: REFUSALS[answer.reason] };
  }
  const why = answer.problem === "unexpected" ? "Something went wrong." : "The database isn’t responding. Try again in a moment.";
  return { ok: false, message: `Not saved. ${why} Error code: ${answer.reference}` };
}
