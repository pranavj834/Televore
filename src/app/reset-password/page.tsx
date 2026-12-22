// Where the link in the password-reset email leads.

import type { Metadata } from "next";
import Link from "next/link";
import AuthPage from "@/components/auth/AuthPage";
import { resetLinkWorks } from "@/lib/auth/resetLink";
import { safeReturnPath, signInPath } from "@/lib/auth/rules";
import { loadForPage } from "@/lib/catalog/load";
import ResetPasswordForm from "./ResetPasswordForm";

export const metadata: Metadata = {
  title: "Choose a new password | Afterwatch",
  // The address holds the secret from the link: never pass it on.
  referrer: "no-referrer",
  robots: { index: false },
};

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { token, next } = await searchParams;
  const returnTo = safeReturnPath(next);
  const link = typeof token === "string" ? token : "";
  const checked = link
    ? await loadForPage(() => resetLinkWorks(link), { where: "/reset-password", doing: "checking a password-reset link" })
    : { ok: true as const, data: false };

  return (
    <AuthPage
      title="Choose a new password"
      intro="For your security, this signs you out on all your devices."
      footer={
        <>
          Changed your mind?{" "}
          <Link href={signInPath(returnTo)} className="font-semibold text-pop underline underline-offset-2">
            Sign in
          </Link>
        </>
      }
    >
      {/* If we can't tell whether the link works, show the form: it's checked again when sent. */}
      <ResetPasswordForm token={link} returnTo={returnTo} linkWorks={!checked.ok || checked.data} />
    </AuthPage>
  );
}
