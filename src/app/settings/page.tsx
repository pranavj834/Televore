import type { Metadata } from "next";
import type { ReactNode } from "react";
import LoadError from "@/components/LoadError";
import Facts from "@/components/catalog/Facts";
import PersonalPage from "@/components/personal/PersonalPage";
import { loadForPage } from "@/lib/catalog/load";
import { getMySettings } from "@/lib/personal/queries";
import PasswordForm from "./PasswordForm";
import ProfileForm from "./ProfileForm";
import SignOutEverywhere from "./SignOutEverywhere";

export const metadata: Metadata = { title: "Settings | Afterwatch", robots: { index: false } };

export default async function SettingsPage() {
  const loaded = await loadForPage(getMySettings, { where: "/settings", doing: "loading settings" });
  return (
    <PersonalPage title="Settings" intro="Your profile and how you sign in.">
      {!loaded.ok ? (
        <LoadError problem={loaded.problem} reference={loaded.reference} subject="settings" />
      ) : (
        // The key: if someone else signs in, nothing typed by the first person stays.
        <div key={loaded.data.email} className="mt-8 max-w-xl divide-y divide-line border-y border-line">
          <Section title="Profile">
            <ProfileForm displayName={loaded.data.displayName} username={loaded.data.handle ?? ""} />
          </Section>
          <Section title="Email address" intro="It can’t be changed yet.">
            <Facts
              items={[
                ["Email", loaded.data.email],
                ["Status", loaded.data.emailVerified ? "✓ Confirmed" : "Not confirmed yet"],
              ]}
            />
          </Section>
          <Section title="Password" intro="Changing it signs you out on every other device.">
            <PasswordForm email={loaded.data.email} />
          </Section>
          <Section
            title="Signed-in devices"
            intro="Used a shared computer, or lost a phone? You can sign out everywhere at once."
          >
            <SignOutEverywhere />
          </Section>
        </div>
      )}
    </PersonalPage>
  );
}

function Section({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <section className="py-8">
      <h2 className="font-display text-2xl font-semibold">{title}</h2>
      {intro && <p className="mt-1 text-ink-soft">{intro}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}
