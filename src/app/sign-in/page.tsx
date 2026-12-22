import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import AuthPage from "@/components/auth/AuthPage";
import { safeReturnPath } from "@/lib/auth/rules";
import { loadCurrentUser } from "@/lib/auth/session";
import SignInForm from "./SignInForm";

export const metadata: Metadata = { title: "Sign in | Afterwatch" };

// Good news from the page before: a confirmed email address, or a new password.
function notice(verified: unknown, reset: unknown): string | null {
  if (verified === "1") return "Your email address is confirmed. You can sign in now.";
  if (reset === "1") return "Your new password is saved, and you’re signed out everywhere. Sign in with it now.";
  return null;
}

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { next, verified, reset, error } = await searchParams;
  const returnTo = safeReturnPath(typeof next === "string" ? next : null);

  const current = await loadCurrentUser("/sign-in");
  if (current.ok && current.data) redirect(returnTo);

  // The confirmation link in the email leads here, with ?verified=1 and, when
  // it can't be used, ?error=... (set by Better Auth).
  if (error) redirect(`/verify-email?error=${error === "TOKEN_EXPIRED" ? "expired" : "invalid"}`);

  const signUpHref = returnTo === "/" ? "/sign-up" : `/sign-up?next=${encodeURIComponent(returnTo)}`;
  return (
    <AuthPage
      title="Sign in"
      intro="Welcome back. Pick up where you left off."
      footer={
        <>
          New to Afterwatch?{" "}
          <Link href={signUpHref} className="font-semibold text-pop underline underline-offset-2">
            Create an account
          </Link>
        </>
      }
    >
      <SignInForm returnTo={returnTo} notice={notice(verified, reset)} />
    </AuthPage>
  );
}
