// Sends the sign-in, sign-up and sign-out forms to /api/auth from the browser,
// and turns every possible answer (including no answer at all) into one shape.

import type { Problem } from "@/lib/serverErrors";
import type { AuthFailure, SignInLimits } from "./authErrors";

export type AuthResult<T = unknown> = { ok: true; data: T } | ({ ok: false } & AuthFailure);

type ErrorBody = { code?: string; message?: string; problem?: Problem; reference?: string; limits?: SignInLimits };

export async function authRequest<T = unknown>(path: string, body?: object): Promise<AuthResult<T>> {
  let response: Response;
  try {
    response = await fetch(`/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      cache: "no-store",
    });
  } catch {
    return { ok: false, status: 0, code: "NETWORK", message: "" };
  }

  const json: unknown = await response.json().catch(() => null);
  if (response.ok) return { ok: true, data: json as T };

  const error = (json ?? {}) as ErrorBody;
  const retryAfter = Number(response.headers.get("X-Retry-After"));
  return {
    ok: false,
    status: response.status,
    code: error.code ?? "",
    message: error.message ?? "",
    retryAfterSeconds: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
    limits: error.limits,
    problem: error.problem,
    reference: error.reference,
  };
}
