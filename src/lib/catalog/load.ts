// Runs a database read for a page. If it fails, the error is logged and a
// short description of the problem is returned instead, for LoadError.

import { logServerError, type Problem } from "@/lib/serverErrors";

export type Loaded<T> =
  | { ok: true; data: T }
  | { ok: false; problem: Problem; reference: string };

export async function loadForPage<T>(
  read: () => Promise<T>,
  context: { where: string; doing: string } & Record<string, unknown>,
): Promise<Loaded<T>> {
  try {
    return { ok: true, data: await read() };
  } catch (error) {
    return { ok: false, ...logServerError(error, context) };
  }
}
