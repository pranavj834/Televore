import type { Instrumentation } from "next";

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
