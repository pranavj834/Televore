// The development inbox: the emails Afterwatch would have sent, newest first.
// Only while developing; in production this page doesn't exist (404), even if
// the inbox is switched on for testing.

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { readDevInbox } from "@/lib/email/devInbox";
import { emailTransport } from "@/lib/email/send";

export const metadata: Metadata = { title: "Development inbox | Afterwatch", robots: { index: false } };

export default async function DevInboxPage() {
  if (process.env.NODE_ENV === "production" || emailTransport() !== "dev-inbox") notFound();
  const emails = (await readDevInbox()).reverse();

  return (
    <div>
      <p className="eyebrow">Development only</p>
      <h1 className="mt-2 font-display text-4xl font-semibold tracking-tight">Inbox</h1>
      <p className="mt-3 max-w-2xl text-ink-soft">
        Emails aren’t sent while developing. They’re saved in the <code className="font-mono text-sm">.dev-inbox</code>{" "}
        folder instead, and shown here. Reload the page to see new ones.
      </p>

      {emails.length === 0 ? (
        <p className="mt-8 text-ink-soft">No emails yet.</p>
      ) : (
        <ol className="mt-8 space-y-4">
          {emails.map((email) => (
            <li key={email.id} className="rounded-2xl border border-line bg-white p-5">
              <p className="text-sm text-ink-soft">
                To <span className="font-medium text-ink">{email.to}</span> ·{" "}
                <time dateTime={email.sentAt}>{new Date(email.sentAt).toLocaleString("en-GB")}</time>
              </p>
              <h2 className="mt-1 text-lg font-semibold">{email.subject}</h2>
              <pre className="mt-3 font-sans text-sm whitespace-pre-wrap text-ink">{email.text}</pre>
              <a
                href={email.link}
                className="mt-4 inline-block rounded-full bg-ink px-4 py-2 text-sm font-semibold text-paper hover:bg-pop"
              >
                Open the link
              </a>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
