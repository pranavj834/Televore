// Sends a new link to confirm an email address. Also where confirmation links
// that don't work end up (through /sign-in, see there).

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import AuthPage from "@/components/auth/AuthPage";
import EmailLinkForm from "@/components/auth/EmailLinkForm";
import { safeReturnPath, signInPath } from "@/lib/auth/rules";
import { loadCurrentUser } from "@/lib/auth/session";
import { showsDevInbox } from "@/lib/email/send";

export const metadata: Metadata = { title: "Confirm your email | Afterwatch" };

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { error, next } = await searchParams;
  const returnTo = safeReturnPath(next);

  // Only people with a confirmed address can be signed in.
  const current = await loadCurrentUser("/verify-email");
  if (current.ok && current.data) redirect(returnTo);

  const problem =
    error === "expired"
      ? "That confirmation link has expired. Ask for a new one below."
      : error === "later"
        ? "We couldn’t check your confirmation link just now. It isn’t used up: please open it again in a few minutes."
        : error
          ? "That confirmation link isn’t valid. It may have been copied incompletely. Ask for a new one below."
          : undefined;
  return (
    <AuthPage
      title="Confirm your email"
      intro="Before you can sign in, we need to know that your email address is really yours. We can send you a new link."
      footer={
        <>
          Already confirmed?{" "}
          <Link href={signInPath(returnTo)} className="font-semibold text-pop underline underline-offset-2">
            Sign in
          </Link>
        </>
      }
    >
      <EmailLinkForm kind="verify" returnTo={returnTo} devInbox={showsDevInbox()} problem={problem} />
    </AuthPage>
  );
}
