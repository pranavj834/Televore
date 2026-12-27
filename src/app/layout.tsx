import type { Metadata } from "next";
import "./globals.css";
import Navbar, { type NavbarAccount } from "@/components/Navbar";
import { loadCurrentUser } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "Afterwatch",
  description: "Your personal TV show tracker",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // If the database can't be reached, the page still works; the navbar says
  // the account can't be shown right now. (Visitors without a session cookie
  // aren't affected: there's nothing to look up.)
  const current = await loadCurrentUser("navbar");
  const account: NavbarAccount = !current.ok
    ? { status: "unknown" }
    : current.data
      ? { status: "signed-in", user: current.data }
      : { status: "visitor" };

  return (
    <html lang="en">
      <body className="min-h-screen wrap-break-word bg-paper font-sans text-ink antialiased">
        <Navbar account={account} />
        <main className="mx-auto max-w-5xl px-6 py-10">{children}</main>
      </body>
    </html>
  );
}
