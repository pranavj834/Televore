import NextLink from "next/link";
import type { ComponentProps } from "react";

// A link to another page of Televore. By itself, Next.js would ask for something from
// every page there's a link to, as soon as the link is on the screen: some twenty
// requests, just while one page melts into the next. usePrefetch.ts asks for the one page
// that someone points at instead.
export default function Link(props: ComponentProps<typeof NextLink>) {
  return <NextLink prefetch={false} {...props} />;
}
