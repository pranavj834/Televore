// A show, and with ?season= one of its seasons, for the form for logging
// something. Only for whoever is signed in.

import { loadForPage } from "@/lib/catalog/load";
import { parseRouteNumber } from "@/lib/catalog/paths";
import { getLogShow } from "@/lib/personal/queries";

const headers = { "cache-control": "private, no-store" };

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const showId = parseRouteNumber((await params).id, 1);
  if (showId === null) return Response.json(null, { status: 404, headers });
  const season = parseRouteNumber(new URL(request.url).searchParams.get("season") ?? "");
  const loaded = await loadForPage(() => getLogShow(showId, season), { where: "/api/log/[id]", doing: "loading a show to log", showId });
  if (!loaded.ok) return Response.json(null, { status: 503, headers });
  const show = loaded.data;
  return Response.json(show ?? null, { status: show === null ? 401 : show ? 200 : 404, headers });
}
