import type { ReactNode } from "react";

// The frame shared by the sign-in and sign-up pages: a narrow column, so the
// form is easy to follow on any screen.
export default function AuthPage({ title, intro, children, footer }: {
  title: string;
  intro: ReactNode;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-md sm:pt-4">
      <h1 className="font-display text-4xl font-semibold tracking-tight sm:text-5xl">{title}</h1>
      <p className="mt-3 text-ink-soft">{intro}</p>
      <div className="mt-8">{children}</div>
      <p className="mt-8 border-t border-line pt-6 text-sm text-ink-soft">{footer}</p>
    </div>
  );
}
