import type { Metadata } from "next";
import Link from "@/components/shell/Link";
import BrandPanel from "@/components/BrandPanel";
import LoadError from "@/components/LoadError";
import Facts from "@/components/catalog/Facts";
import { initialsFor } from "@/lib/auth/authErrors";
import { formatDate } from "@/lib/catalog/format";
import { loadForPage } from "@/lib/catalog/load";
import { getMyProfile } from "@/lib/personal/queries";

export const metadata: Metadata = { title: "Profile | Televore", robots: { index: false } };

export default async function ProfilePage() {
  const loaded = await loadForPage(getMyProfile, { where: "/profile", doing: "loading a profile" });
  if (!loaded.ok) {
    return (
      <>
        <div className="head"><h1 className="h1">Profile</h1></div>
        <LoadError problem={loaded.problem} reference={loaded.reference} subject="profile" />
      </>
    );
  }
  const { displayName, handle, email, joined } = loaded.data;
  return (
    <BrandPanel title={displayName} intro={handle && `@${handle}`} mark={<span aria-hidden="true" className="initials">{initialsFor(displayName)}</span>}>
      <h2 className="h2">Your profile</h2>
      <p className="mt-1.5 mb-6 text-ink-soft">For now, only you can see this page.</p>
      <Facts items={[["Email", email], ["Joined", formatDate(joined)]]} />
      <p className="mt-8"><Link href="/settings" className="btn main">Edit profile and settings</Link></p>
    </BrandPanel>
  );
}
