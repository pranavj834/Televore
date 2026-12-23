import "server-only";

import { logServerError } from "@/lib/serverErrors";
import { sendEmail, type EmailMessage } from "./send";

// Failing to send an email is logged, but the visitor's answer stays the same:
// what is sent depends on whether the address has an account, so an error
// would reveal who has one. Says whether it was sent.
export async function deliver(message: EmailMessage): Promise<boolean> {
  try {
    await sendEmail(message);
    return true;
  } catch (error) {
    logServerError(error, { where: "auth/email", doing: `sending a "${message.kind}" email` });
    return false;
  }
}
