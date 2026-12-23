import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import AuthPage from "@/components/auth/AuthPage";
import { safeReturnPath, withReturn } from "@/lib/auth/rules";
import { loadCurrentUser } from "@/lib/auth/session";
import SignInForm from "./SignInForm";

export const metadata: Metadata = { title: "Sign in | Afterwatch" };

// Why they are here: a confirmed email address, a new password, signing out
// everywhere, or a session that has ended.
function notice({ verified, reset, everywhere, ended }: { [key: string]: unknown }): string | null {
  if (verified === "1") return "Your email address is confirmed. You can sign in now.";
  if (reset === "1") return "Your new password is saved, and you’re signed out everywhere. Sign in with it now.";
  if (everywhere === "1") return "You’re signed out on all your devices.";
  if (ended === "1") return "Your session has ended. Please sign in again to continue.";
  return null;
}

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const query = await searchParams;
  const { next, error } = query;
  const returnTo = safeReturnPath(next);

  const current = await loadCurrentUser("/sign-in");
  if (current.ok && current.data) redirect(returnTo);

  // The confirmation link in the email leads here, with ?verified=1 and, when
  // it can't be used, ?error=... (set by Better Auth).
  if (error) redirect(withReturn("/verify-email", returnTo, { error: error === "TOKEN_EXPIRED" ? "expired" : "invalid" }));

  return (
    <AuthPage
      title="Sign in"
      intro="Welcome back. Pick up where you left off."
      footer={
        <>
          New to Afterwatch?{" "}
          <Link href={withReturn("/sign-up", returnTo)} className="font-semibold text-pop underline underline-offset-2">
            Create an account
          </Link>
        </>
      }
    >
      <SignInForm returnTo={returnTo} notice={notice(query)} />
    </AuthPage>
  );
}
