import type { Metadata } from "next";
import Link from "next/link";
import LoadError from "@/components/LoadError";
import Facts from "@/components/catalog/Facts";
import PersonalPage from "@/components/personal/PersonalPage";
import { formatDate } from "@/lib/catalog/format";
import { loadForPage } from "@/lib/catalog/load";
import { getMyProfile } from "@/lib/personal/queries";

export const metadata: Metadata = { title: "Profile | Afterwatch", robots: { index: false } };

export default async function ProfilePage() {
  const loaded = await loadForPage(getMyProfile, { where: "/profile", doing: "loading a profile" });
  return (
    <PersonalPage title="Profile" intro="Your account. For now, only you can see this page.">
      {!loaded.ok ? (
        <LoadError problem={loaded.problem} reference={loaded.reference} subject="profile" />
      ) : (
        <div className="mt-8 max-w-xl">
          <h2 className="mb-4 font-display text-2xl font-semibold break-words">{loaded.data.displayName}</h2>
          <Facts
            items={[
              ["Username", loaded.data.handle && `@${loaded.data.handle}`],
              ["Email", loaded.data.email],
              ["Joined", formatDate(loaded.data.joined)],
            ]}
          />
          <Link
            href="/settings"
            className="mt-6 inline-block rounded-full bg-ink px-5 py-2.5 font-semibold text-paper hover:bg-pop"
          >
            Edit profile and settings
          </Link>
        </div>
      )}
    </PersonalPage>
  );
}
