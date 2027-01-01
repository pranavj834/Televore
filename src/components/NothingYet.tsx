import Link from "@/components/shell/Link";
import type { ReactNode } from "react";

// In place of a list with nothing in it.
export default function NothingYet({ children, browse = true }: { children: ReactNode; browse?: boolean }) {
  return (
    <div className="sheet none">
      <p>{children}</p>
      {browse && <Link href="/shows" className="btn main">Browse shows</Link>}
    </div>
  );
}
