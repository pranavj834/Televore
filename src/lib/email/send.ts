// Sends the emails Afterwatch needs: finishing a registration and password resets.
//
// For now the only way of "sending" is the development inbox, which saves each
// message as a file instead (see devInbox.ts). A real email provider will be
// added before deployment; until then, production refuses to pretend that an
// email was sent.
//
// Messages contain sign-in links, so they are never written to the log.

import { saveToDevInbox } from "./devInbox";

export type EmailKind = "finish-registration" | "reset-password" | "existing-account";

export type EmailMessage = {
  kind: EmailKind;
  to: string;
  subject: string;
  text: string;
  // The main link in the message, kept separately so tests can follow it.
  link: string;
};

export function emailTransport(): "dev-inbox" | null {
  const configured = process.env.EMAIL_TRANSPORT;
  if (configured === "dev-inbox") return "dev-inbox";
  if (configured) return null; // a provider we don't support yet
  return process.env.NODE_ENV === "production" ? null : "dev-inbox";
}

// Whether pages may point to /dev-inbox, which only exists while developing.
export const showsDevInbox = () => process.env.NODE_ENV !== "production" && emailTransport() === "dev-inbox";

export async function sendEmail(message: EmailMessage): Promise<void> {
  if (emailTransport() === "dev-inbox") {
    await saveToDevInbox(message);
    return;
  }
  throw new Error(
    "No email provider is configured, so the email can't be sent. " +
      'For local use, set EMAIL_TRANSPORT="dev-inbox".',
  );
}
