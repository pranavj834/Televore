import type { ReactNode } from "react";
import { TelevoreSymbol } from "@/components/brand/TelevoreLogo";

// A panel in two halves, for pages without a show of their own: on the left, on
// Televore's dark color, what the page is; on the right what there is to do. `mark` is
// what stands below the title, normally the star.
export default function BrandPanel({ title, intro, mark, children }: {
  title: string;
  intro?: ReactNode;
  mark?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="duo settle">
      <div className="brand">
        <h1 className="h1">{title}</h1>
        {intro && <p>{intro}</p>}
        {mark ?? <TelevoreSymbol className="star" />}
      </div>
      <div className="sheet cut">{children}</div>
    </div>
  );
}
