// Where the link in the registration email leads: choosing a username and
// password. Opening it changes nothing, so it can be opened again.

import type { Metadata } from "next";
import Link from "next/link";
import LoadError from "@/components/LoadError";
import AuthPage from "@/components/auth/AuthPage";
import { emailForLink } from "@/lib/auth/registration";
import { safeReturnPath, signInPath } from "@/lib/auth/rules";
import { loadCurrentUser } from "@/lib/auth/session";
import { loadForPage } from "@/lib/catalog/load";
import FinishForm from "./FinishForm";

export const metadata: Metadata = {
  title: "Finish creating your account | Afterwatch",
  // The address holds the secret from the link: never pass it on.
  referrer: "no-referrer",
  robots: { index: false },
};

export default async function FinishSignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { token, next } = await searchParams;
  const returnTo = safeReturnPath(next);
  const link = typeof token === "string" ? token : "";
  const [found, current] = await Promise.all([
    loadForPage(() => emailForLink(link), { where: "/sign-up/finish", doing: "checking a registration link" }),
    loadCurrentUser("/sign-up/finish"),
  ]);
  const signedInAs = current.ok && current.data ? current.data.displayName : null;

  return (
    <AuthPage
      title="Finish your account"
      intro="One last step: choose a username and password."
      footer={
        <>
          Already have an account?{" "}
          <Link href={signInPath(returnTo)} className="font-semibold text-pop underline underline-offset-2">
            Sign in
          </Link>
        </>
      }
    >
      {found.ok ? (
        <FinishForm token={link} email={found.data} returnTo={returnTo} signedInAs={signedInAs} />
      ) : (
        <LoadError problem={found.problem} reference={found.reference} subject="registration" />
      )}
    </AuthPage>
  );
}
