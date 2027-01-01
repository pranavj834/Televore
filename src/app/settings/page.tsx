import type { Metadata } from "next";
import type { ReactNode } from "react";
import LoadError from "@/components/LoadError";
import Facts from "@/components/catalog/Facts";
import { loadForPage } from "@/lib/catalog/load";
import { getMySettings } from "@/lib/personal/queries";
import PasswordForm from "./PasswordForm";
import ProfileForm from "./ProfileForm";
import SignOutEverywhere from "./SignOutEverywhere";

export const metadata: Metadata = { title: "Settings | Televore", robots: { index: false } };

export default async function SettingsPage() {
  const loaded = await loadForPage(getMySettings, { where: "/settings", doing: "loading settings" });
  return (
    <>
      <div className="head"><h1 className="h1">Settings</h1></div>
      {!loaded.ok ? (
        <LoadError problem={loaded.problem} reference={loaded.reference} subject="settings" />
      ) : (
        // The key: if someone else signs in, nothing typed by the first person stays.
        <div key={loaded.data.email} className="settings settle">
          <Section title="Profile">
            <ProfileForm displayName={loaded.data.displayName} username={loaded.data.handle ?? ""} />
          </Section>
          <Section title="Password" intro="Changing it signs you out on every other device.">
            <PasswordForm email={loaded.data.email} />
          </Section>
          <Section title="Email address" intro="It can’t be changed yet.">
            <Facts
              items={[
                ["Email", loaded.data.email],
                ["Status", loaded.data.emailVerified ? "✓ Confirmed" : "Not confirmed yet"],
              ]}
            />
          </Section>
          <Section title="Signed-in devices" intro="Used a shared computer, or lost a phone? You can sign out everywhere at once.">
            <SignOutEverywhere />
          </Section>
        </div>
      )}
    </>
  );
}

function Section({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <section className="sheet">
      <h2 className="h2">{title}</h2>
      {intro && <p className="mt-1.5 text-ink-soft">{intro}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}
