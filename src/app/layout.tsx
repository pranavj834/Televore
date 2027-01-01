import type { Metadata } from "next";
import "./globals.css";
import { EARLY_SCRIPT } from "@/components/motion/opening/early";
import Opening from "@/components/motion/opening/Opening";
import Shell, { type ShellAccount } from "@/components/shell/Shell";
import { loadCurrentUser } from "@/lib/auth/session";
import { fontClasses } from "./fonts";

export const metadata: Metadata = {
  title: "Televore",
  description: "Your personal TV show tracker",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // If the database can't be reached, the page still works; the top bar says
  // the account can't be shown right now. (Visitors without a session cookie
  // aren't affected: there's nothing to look up.)
  const current = await loadCurrentUser("navbar");
  const account: ShellAccount = !current.ok
    ? { status: "unknown" }
    : current.data
      ? { status: "signed-in", user: current.data }
      : { status: "visitor" };

  return (
    <html lang="en" className={fontClasses}>
      <body className="min-h-screen wrap-break-word font-sans text-ink antialiased">
        <script dangerouslySetInnerHTML={{ __html: EARLY_SCRIPT }} />
        <Opening />
        <Shell account={account}>{children}</Shell>
      </body>
    </html>
  );
}
