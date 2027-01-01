// Rules for what people can choose as their username and display name. Used by
// the server (Better Auth's hooks) and by the forms for early feedback.
// The database repeats the username format as a CHECK constraint.

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;
export const DISPLAY_NAME_MAX = 50;
export const PASSWORD_MIN = 15;
export const PASSWORD_MAX = 128;

// Letters, digits and underscores. Usernames are compared in lowercase, so
// "Pranav_J" and "pranav_j" are the same username. Checked as typed, because a
// few foreign letters turn into English ones in lowercase (the "K" for kelvin).
const USERNAME_PATTERN = /^[A-Za-z0-9_]+$/;

// Names that could be mistaken for parts of Televore or for its staff, or
// that would clash with addresses such as /settings if profiles later live at
// /<username>.
const RESERVED_USERNAMES = new Set([
  "about", "account", "accounts", "admin", "administrator", "afterwatch", "api",
  "app", "auth", "contact", "diary", "email", "explore", "faq", "guest", "help",
  "home", "library", "login", "logout", "mail", "me", "mod", "moderator",
  "new", "null", "official", "privacy", "profile", "profiles", "register",
  "reset_password", "root", "search", "security", "settings", "show", "shows",
  "sign_in", "sign_out", "sign_up", "signin", "signout", "signup", "staff",
  "support", "system", "team", "televore", "terms", "undefined", "user", "users",
  "verify", "verify_email", "watchlist", "www",
]);

export type UsernameProblem = "too_short" | "too_long" | "invalid_characters" | "reserved";

// Checks a username as typed. Returns what's wrong with it, or null.
export function usernameProblem(username: string): UsernameProblem | null {
  const normalized = username.toLowerCase();
  if (normalized.length < USERNAME_MIN) return "too_short";
  if (normalized.length > USERNAME_MAX) return "too_long";
  if (!USERNAME_PATTERN.test(username)) return "invalid_characters";
  if (RESERVED_USERNAMES.has(normalized)) return "reserved";
  return null;
}

export const USERNAME_MESSAGES: Record<UsernameProblem, string> = {
  too_short: `Usernames need at least ${USERNAME_MIN} characters.`,
  too_long: `Usernames can have up to ${USERNAME_MAX} characters.`,
  invalid_characters: "Usernames can only use letters, numbers and underscores.",
  reserved: "That username isn’t available. Please choose another.",
};

// Display names are shown as written, apart from spaces at either end and
// repeated spaces. They can use any language, but not invisible control
// characters or line breaks.
export function normalizeDisplayName(name: string): string {
  return name.normalize("NFC").trim().replace(/\s+/g, " ");
}

export type DisplayNameProblem = "empty" | "too_long" | "invalid_characters";

export function displayNameProblem(name: string): DisplayNameProblem | null {
  const normalized = normalizeDisplayName(name);
  // Nothing left without the characters that can't be seen, such as joiners,
  // "filler" letters and the empty braille pattern.
  if (normalized.replace(/[\p{Default_Ignorable_Code_Point}\u2800\s]/gu, "") === "") {
    return /[\p{Cc}\p{Zl}\p{Zp}]/u.test(normalized) ? "invalid_characters" : "empty";
  }
  if ([...normalized].length > DISPLAY_NAME_MAX) return "too_long";
  // Control and format characters, which could hide or reorder text. The
  // zero-width joiner is allowed, since emoji such as 👩‍💻 are built with it.
  if (/(?!\u200d)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(normalized)) return "invalid_characters";
  return null;
}

export const DISPLAY_NAME_MESSAGES: Record<DisplayNameProblem, string> = {
  empty: "Please enter a display name.",
  too_long: `Display names can have up to ${DISPLAY_NAME_MAX} characters.`,
  invalid_characters: "Display names can’t contain invisible or control characters.",
};

// Length only: the server also refuses passwords from known data leaks.
export function newPasswordProblem(password: string): string | undefined {
  if (!password) return "Please choose a password.";
  if (password.length < PASSWORD_MIN) return `Passwords need at least ${PASSWORD_MIN} characters. This one has ${password.length}.`;
  if (password.length > PASSWORD_MAX) return `Passwords can have up to ${PASSWORD_MAX} characters.`;
}

// The pages for getting signed in. Nobody needs to return to these.
export const AUTH_PAGES = ["/sign-in", "/sign-up", "/sign-up/finish", "/forgot-password", "/reset-password"];
// The pages only for signed-in people. This list protects nothing: the server
// decides (see requireUser). It tells an open page how to say what happened.
export const PRIVATE_PAGES = ["/watchlist", "/diary", "/library", "/profile", "/settings"];
const RETURN_PATH_MAX = 1000; // it's also part of links in emails

// Where to send someone after they sign in: only pages on this site, so a
// link can't use the sign-in page to send people elsewhere. Takes anything,
// such as ?next= from the address, and gives "/" for whatever isn't allowed.
// Used wherever the path is read, since addresses can be changed on the way.
export function safeReturnPath(path: unknown): string {
  if (typeof path !== "string" || path.length > RETURN_PATH_MAX || !path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return "/";
  try {
    const url = new URL(path, "http://afterwatch.invalid");
    if (url.origin !== "http://afterwatch.invalid") return "/";
    // Checked again, since "/.//evil.example" has just become "//evil.example".
    if (url.pathname.startsWith("//")) return "/";
    if (/^\/api(\/|$)/i.test(url.pathname) || AUTH_PAGES.includes(url.pathname.replace(/\/+$/, ""))) return "/";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
}

// The address of one of the pages for getting signed in, remembering where to
// go afterwards. Every link between those pages, also in emails, is made here,
// so the destination survives confirming an email or resetting a password.
export function withReturn(page: string, returnTo?: string | null, query: Record<string, string> = {}): string {
  const next = safeReturnPath(returnTo);
  const parts = Object.entries({ ...(next !== "/" && { next }), ...query });
  if (parts.length === 0) return page;
  return `${page}?${parts.map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("&")}`;
}

// `ended`: they were signed in, but no longer are, so the page can say so.
export function signInPath(returnTo?: string | null, { ended = false } = {}): string {
  return withReturn("/sign-in", returnTo, ended ? { ended: "1" } : {});
}
