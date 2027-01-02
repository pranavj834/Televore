// What's said about a page that takes long to come: what is being done, rather than just
// that something is.

const PAGES: Record<string, string> = {
  "/": "Finding where you left off…",
  "/watchlist": "Getting your watchlist…",
  "/diary": "Opening your diary…",
  "/library": "Gathering your library…",
  "/profile": "Getting your profile…",
  "/settings": "Opening your settings…",
};

// `address` is where someone is going, with its ?query.
export function wordsFor(address: string): string {
  const { pathname, searchParams } = new URL(address, "http://televore");
  if (pathname === "/shows") return searchParams.get("q")?.trim() ? "Searching every show…" : "Gathering the shows…";
  if (pathname === "/diary" && (searchParams.has("q") || searchParams.has("only"))) return "Searching your diary…";
  if (/^\/shows\/\d+$/.test(pathname)) return "Getting the show…";
  if (/\/episodes\//.test(pathname)) return "Getting the episode…";
  if (/\/seasons\//.test(pathname)) return "Getting the season…";
  return PAGES[pathname] ?? "Loading…";
}
