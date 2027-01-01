"use client";

import Link from "@/components/shell/Link";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

// A short message at the bottom of the screen, often with a way to take back what
// was just done. There's one at a time, and it goes away by itself.
export type Toast = {
  text: string;
  action?: { label: string; run: () => void } | { label: string; href: string };
  // For when what was clicked is gone from the page: the keyboard goes on from here.
  takeFocus?: boolean;
};
const ToastContext = createContext<(toast: Toast | null) => void>(() => {});
export const useToast = () => useContext(ToastContext);

const STAYS_MS = 7_000;

export function Toaster({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<(Toast & { id: number }) | null>(null);
  const [held, setHeld] = useState(false); // someone is at the button
  const count = useRef(0);
  const show = useCallback((toast: Toast | null) => {
    setHeld(false);
    setShown(toast && { ...toast, id: ++count.current });
  }, []);

  useEffect(() => {
    if (!shown || held) return;
    const timer = setTimeout(() => setShown(null), STAYS_MS);
    return () => clearTimeout(timer);
  }, [shown, held]);

  const action = shown?.action;
  return (
    <ToastContext value={show}>
      {children}
      <div role="status" data-toasts>
        {shown && (
          <div key={shown.id} className="toast" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
            <span>{shown.text}</span>
            {!action ? (
              <i className="end" />
            ) : "href" in action ? (
              <Link href={action.href} onClick={() => show(null)}>{action.label}</Link>
            ) : (
              <button
                type="button"
                autoFocus={shown.takeFocus}
                onClick={() => {
                  show(null);
                  action.run();
                }}
              >
                {action.label}
              </button>
            )}
          </div>
        )}
      </div>
    </ToastContext>
  );
}
