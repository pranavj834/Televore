import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import AuthPage from "@/components/auth/AuthPage";
import { safeReturnPath } from "@/lib/auth/rules";
import { loadCurrentUser } from "@/lib/auth/session";
import SignInForm from "./SignInForm";

export const metadata: Metadata = { title: "Sign in | Afterwatch" };

// The confirmation link in the email leads here, with ?verified=1 or, when it
// can't be used, ?error=... (set by Better Auth).
function notice(verified: unknown, error: unknown): { kind: "good" | "problem"; text: string } | null {
  if (verified === "1" && !error) return { kind: "good", text: "Your email address is confirmed. You can sign in now." };
  if (error === "TOKEN_EXPIRED") {
    return { kind: "problem", text: "That confirmation link has expired. Sign in, and we’ll email you a new one." };
  }
  if (typeof error === "string") {
    return {
      kind: "problem",
      text: "That confirmation link isn’t valid. It may have been copied incompletely. Sign in, and we’ll email you a new one.",
    };
  }
  return null;
}

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { next, verified, error } = await searchParams;
  const returnTo = safeReturnPath(typeof next === "string" ? next : null);

  const current = await loadCurrentUser("/sign-in");
  if (current.ok && current.data) redirect(returnTo);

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
      <SignInForm returnTo={returnTo} notice={notice(verified, error)} />
    </AuthPage>
  );
}
