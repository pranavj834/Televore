import type { Metadata } from "next";
import Link from "next/link";
import AuthPage from "@/components/auth/AuthPage";
import EmailLinkForm from "@/components/auth/EmailLinkForm";
import { showsDevInbox } from "@/lib/email/send";

export const metadata: Metadata = { title: "Reset your password | Afterwatch" };

export default function ForgotPasswordPage() {
  return (
    <AuthPage
      title="Forgot your password?"
      intro="Tell us your email address, and we’ll send you a link to choose a new one."
      footer={
        <>
          Remembered it?{" "}
          <Link href="/sign-in" className="font-semibold text-pop underline underline-offset-2">
            Sign in
          </Link>
        </>
      }
    >
      <EmailLinkForm kind="reset" devInbox={showsDevInbox()} />
    </AuthPage>
  );
}
