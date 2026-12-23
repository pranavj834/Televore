import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import AuthPage from "@/components/auth/AuthPage";
import EmailLinkForm from "@/components/auth/EmailLinkForm";
import { safeReturnPath, signInPath } from "@/lib/auth/rules";
import { loadCurrentUser } from "@/lib/auth/session";
import { showsDevInbox } from "@/lib/email/send";

export const metadata: Metadata = { title: "Create an account | Afterwatch" };

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { next } = await searchParams;
  const returnTo = safeReturnPath(next);

  // Already signed in: nothing to do here. (If we can't tell, show the form.)
  const current = await loadCurrentUser("/sign-up");
  if (current.ok && current.data) redirect(returnTo);

  const signInHref = signInPath(returnTo);
  return (
    <AuthPage
      title="Create an account"
      intro="Keep track of what you watch, rate episodes and remember how they made you feel."
      footer={
        <>
          Already have an account?{" "}
          <Link href={signInHref} className="font-semibold text-pop underline underline-offset-2">
            Sign in
          </Link>
        </>
      }
    >
      <EmailLinkForm kind="register" returnTo={returnTo} devInbox={showsDevInbox()} />
    </AuthPage>
  );
}
