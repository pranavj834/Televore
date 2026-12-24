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
        // No other site can show Afterwatch inside its own pages, and trick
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
  ],
  images: {
    // Artwork URLs from the TVmaze catalog. Next.js resizes and caches these
    // images; no other remote images are allowed.
    remotePatterns: [new URL("https://static.tvmaze.com/uploads/images/**")],
  },
};

export default nextConfig;
