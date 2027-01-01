import { notFound } from "next/navigation";

// Every address that no other page has. Without this, Next.js shows not-found.tsx as
// something apart from the rest, and loads everything again when someone goes on from there.
export default async function Missing({ params }: { params: Promise<{ missing: string[] }> }) {
  await params; // on each visit: nothing is kept for addresses that don't exist
  notFound();
}
