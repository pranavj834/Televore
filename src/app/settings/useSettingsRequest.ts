"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useSecondsUntil } from "@/components/auth/fields";
import { describeSettingsFailure, type SettingsError } from "@/lib/auth/authErrors";
import { authRequest } from "@/lib/auth/client";
import { signInPath } from "@/lib/auth/rules";
import { announceSessionChange } from "@/lib/auth/sessionSync";

// What the forms on the settings page share: sending once at a time, waiting
// when there were too many attempts, and noticing that the session has ended.
export function useSettingsRequest() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<SettingsError | null>(null); // about the whole form
  const [waitUntil, setWaitUntil] = useState<number | null>(null);
  const waitSeconds = useSecondsUntil(waitUntil);
  const sending = useRef(false); // set at once, so a double click can't send twice

  // Resolves to "done", or to the problem if it belongs next to a field.
  // Anything else is kept in `problem`, or leads to the sign-in page.
  async function send(path: string, body?: object): Promise<"done" | SettingsError | null> {
    if (sending.current || waitSeconds > 0) return null;
    sending.current = true;
    setBusy(true);
    setProblem(null);
    const result = await authRequest(path, body);
    sending.current = false;
    setBusy(false);
    if (result.ok) return "done";
    if (result.status === 401) {
      announceSessionChange();
      router.replace(signInPath("/settings", { ended: true }));
      return null;
    }
    const error = describeSettingsFailure(result);
    if (error.waitSeconds) setWaitUntil(Date.now() + error.waitSeconds * 1000);
    if (error.field) return error;
    setProblem(error);
    return null;
  }

  return { send, busy, problem, setProblem, waitSeconds };
}
