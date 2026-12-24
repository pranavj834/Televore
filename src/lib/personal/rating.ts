// Ratings go from 0 to 5 and keep exactly the digits that were typed. They
// stay text all the way to the database: as a JavaScript number, a long one
// would be rounded without anyone noticing.

// Far more than anyone types, but a limit all the same. Longer is refused.
export const RATING_LENGTH = 1_000;

export type ParsedRating = { ok: true; rating: string | null } | { ok: false; problem: string };

// "4.3", "4,3", ".5" and "4." are fine. Nothing at all means unrated.
export function parseRating(typed: string): ParsedRating {
  const text = typed.trim();
  if (text === "") return { ok: true, rating: null };
  if (text.length > RATING_LENGTH) return { ok: false, problem: "That’s a few too many decimals, even for us." };
  const match = /^(\d*)(?:[.,](\d*))?$/.exec(text);
  if (!match || !/\d/.test(text)) return { ok: false, problem: "A number from 0 to 5, like 4.3." };
  // Zeros at the start and end don't change the number.
  const whole = match[1].replace(/^0+(?=\d)/, "") || "0";
  const decimals = (match[2] ?? "").replace(/0+$/, "");
  if (whole.length > 1 || whole > "5" || (whole === "5" && decimals !== "")) {
    return { ok: false, problem: "It only goes up to 5." };
  }
  return { ok: true, rating: decimals ? `${whole}.${decimals}` : whole };
}

// How much of a star (1 to 5) is filled, from 0 to 1. Only for drawing.
export const starFill = (rating: string | null, star: number) =>
  Math.min(1, Math.max(0, Number(rating ?? 0) - (star - 1)));
