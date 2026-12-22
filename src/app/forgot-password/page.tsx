import type { Metadata } from "next";
import Link from "next/link";
import AuthPage from "@/components/auth/AuthPage";
import EmailLinkForm from "@/components/auth/EmailLinkForm";
import { safeReturnPath, signInPath } from "@/lib/auth/rules";
import { showsDevInbox } from "@/lib/email/send";

export const metadata: Metadata = { title: "Reset your password | Afterwatch" };

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const returnTo = safeReturnPath((await searchParams).next);
  return (
    <AuthPage
      title="Forgot your password?"
      intro="Tell us your email address, and we’ll send you a link to choose a new one."
      footer={
        <>
          Remembered it?{" "}
          <Link href={signInPath(returnTo)} className="font-semibold text-pop underline underline-offset-2">
            Sign in
          </Link>
        </>
      }
    >
      <EmailLinkForm kind="reset" returnTo={returnTo} devInbox={showsDevInbox()} />
    </AuthPage>
  );
}
