import type { ReactNode } from "react";
import BrandPanel from "@/components/BrandPanel";

// The frame shared by the pages for signing in, signing up and passwords.
export default function AuthPage({ title, intro, children, footer }: {
  title: string;
  intro: ReactNode;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <BrandPanel title={title} intro={intro}>
      {children}
      <p className="other">{footer}</p>
    </BrandPanel>
  );
}
