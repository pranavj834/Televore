import type { Metadata } from "next";
import Link from "@/components/shell/Link";
import BrandPanel from "@/components/BrandPanel";

export const metadata: Metadata = { title: "Page not found | Televore" };

export default function NotFound() {
  return (
    <BrandPanel title="Page not found">
      <p className="text-lg">This page doesn’t exist. The address may be misspelled, or the page may have moved.</p>
      <p className="acts mt-7">
        <Link href="/shows" className="btn main">Browse shows</Link>
        <Link href="/" className="btn">Go to the home page</Link>
      </p>
    </BrandPanel>
  );
}
