// Which shows of someone's own Library a search finds, for the field on that page. Only for
// whoever is signed in.

import { loadForPage } from "@/lib/catalog/load";
import { cleanQuery } from "@/lib/personal/diaryPath";
import { findInMyLibrary } from "@/lib/personal/queries";

const headers = { "cache-control": "private, no-store" };

export async function GET(request: Request) {
  const query = cleanQuery(new URL(request.url).searchParams.get("q") ?? "");
  const loaded = await loadForPage(() => findInMyLibrary(query), { where: "/api/library", doing: "searching a library", searchLength: query.length }); // not the search itself, which is private
  if (!loaded.ok) return Response.json(null, { status: 503, headers });
  return Response.json(loaded.data, { status: loaded.data ? 200 : 401, headers });
}
