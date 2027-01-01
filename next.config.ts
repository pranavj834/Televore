import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Doesn't tell everyone what the site is made with.
  poweredByHeader: false,
  // In development, Next.js would print what people send, such as reviews.
  logging: { serverFunctions: false },
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        // No other site can show Televore inside its own pages, and trick
        // people into clicking something there. (The first is for old browsers.)
        { key: "X-Frame-Options", value: "DENY" },
        {
          key: "Content-Security-Policy",
          value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
        },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      ],
    },
    {
      // The opening's own files. If one changes, it gets another name.
      source: "/opening/:file*",
      headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
    },
  ],
  experimental: {
    // Pages that were asked for a moment before they're needed (see usePrefetch.ts) are
    // kept this many seconds, instead of five minutes: they show someone's own data.
    staleTimes: { static: 30 },
  },
  images: {
    // Artwork URLs from the TVmaze catalog. Next.js resizes and caches these
    // images; no other remote images are allowed.
    remotePatterns: [new URL("https://static.tvmaze.com/uploads/images/**")],
    // The same artwork, enlarged if it's small: see src/lib/catalog/artworkPath.ts.
    localPatterns: [{ pathname: "/api/artwork/**", search: "" }],
    // 85 is for artwork, see src/lib/catalog/sharpness.ts. 75 is Next.js's own.
    qualities: [75, 85],
    // Next.js's own widths, and 512: from 384 to 640 is a large step.
    imageSizes: [32, 48, 64, 96, 128, 256, 384, 512],
  },
};

export default nextConfig;
