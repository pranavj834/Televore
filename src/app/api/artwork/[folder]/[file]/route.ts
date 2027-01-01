// A picture of TVmaze's, enlarged if it's small (see enlarge.ts). Next.js asks for it
// when it makes the sizes that the pages show, and keeps those, so this rarely runs.

import { originalOf } from "@/lib/catalog/artworkPath";
import { enlarge } from "@/lib/catalog/enlarge";

const LARGEST = 40_000_000; // bytes

const none = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });

export async function GET(_: Request, { params }: { params: Promise<{ folder: string; file: string }> }) {
  const { folder, file } = await params;
  const url = originalOf(folder, file);
  if (url === null) return none(404);
  let original: Buffer;
  try {
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(7_000) });
    if (!response.ok) return none(response.status === 404 ? 404 : 502);
    if (Number(response.headers.get("content-length")) > LARGEST) return none(502);
    original = Buffer.from(await response.arrayBuffer());
  } catch {
    return none(502); // the page shows the next picture, or the title
  }
  // One that can't be enlarged is still better than none.
  const picture = (await enlarge(original).catch(() => null)) ?? original;
  return new Response(new Uint8Array(picture), {
    // TVmaze never changes a picture: a new one has a new address.
    headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=31536000, immutable" },
  });
}
