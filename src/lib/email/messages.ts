// The text of each email. Plain text, until there is a real email provider.

import type { EmailMessage } from "./send";

export function finishRegistrationMessage(to: string, link: string, hours: number): EmailMessage {
  const time = hours > 1 ? `${hours} hours` : "less than an hour";
  return {
    kind: "finish-registration",
    to,
    subject: "Finish creating your Afterwatch account",
    link,
    text: [
      "Welcome to Afterwatch!",
      "",
      "Open this link to confirm your email address, and choose your username and password:",
      link,
      "",
      `The link works for ${time}, or until your account is created. Don’t share it.`,
      "",
      "If you didn’t ask for this, you can ignore this email: no account is created without the link.",
    ].join("\n"),
  };
}

export function resetPasswordMessage(to: string, link: string): EmailMessage {
  return {
    kind: "reset-password",
    to,
    subject: "Reset your Afterwatch password",
    link,
    text: [
      "Someone asked to reset the password for your Afterwatch account.",
      "",
      "To choose a new password, open this link:",
      link,
      "",
      "The link works once, for 1 hour. Resetting your password signs you out everywhere.",
      "If you didn’t ask for this, you can ignore this email: your password stays the same.",
    ].join("\n"),
  };
}

// Sent when someone tries to create an account with an email that already has
// one. The sign-up page shows the same message either way, so it doesn't reveal
// who has an account; the owner hears about it here instead.
export function existingAccountMessage(to: string, signInLink: string, resetLink: string): EmailMessage {
  return {
    kind: "existing-account",
    to,
    subject: "You already have an Afterwatch account",
    link: signInLink,
    text: [
      "Someone tried to create an Afterwatch account with this email address, which already has one.",
      "",
      "If it was you, you can sign in here:",
      signInLink,
      "",
      "Forgotten your password? You can reset it here:",
      resetLink,
      "",
      "If it wasn’t you, you can ignore this email. Your account hasn’t changed.",
    ].join("\n"),
  };
}
