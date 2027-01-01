// What the form for logging something can choose from. Only for whoever is signed in.

import { loadForPage } from "@/lib/catalog/load";
import { getLogChoices } from "@/lib/personal/queries";

const headers = { "cache-control": "private, no-store" };

export async function GET() {
  const loaded = await loadForPage(getLogChoices, { where: "/api/log", doing: "loading what can be logged" });
  if (!loaded.ok) return Response.json(null, { status: 503, headers });
  return Response.json(loaded.data, { status: loaded.data ? 200 : 401, headers });
}
