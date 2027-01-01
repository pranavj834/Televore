import type { Instrumentation } from "next";

// Next.js calls this when the server starts. Whoever came first would wait a second or two,
// while it loads the code of the pages and connects to the database. So it's its own first
// visitor. (Nothing depends on that: if it fails, the next visitor has the same wait.)
export function register() {
  const port = process.env.PORT;
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production" || !port) return;
  const visit = (path: string) => fetch(`http://localhost:${port}${path}`).then((response) => response.text());
  setTimeout(() => void visit("/").then(() => visit("/shows")).catch(() => {}), 500).unref();
}

// Next.js calls this for every server error that a page didn't handle itself.
export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context,
) => {
  // Our logging uses Node.js features that the Edge runtime doesn't have.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { logServerError } = await import("./lib/serverErrors");
  logServerError(error, {
    where: context.routePath,
    method: request.method,
    // Without the part after "?", which contains what people search for.
    path: request.path.split("?")[0],
    during: context.renderSource,
    // The code shown on the error page.
    digest: (error as { digest?: string } | null)?.digest,
  });
};
