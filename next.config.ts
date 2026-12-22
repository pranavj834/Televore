import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    // Artwork URLs from the TVmaze catalog. Next.js resizes and caches these
    // images; no other remote images are allowed.
    remotePatterns: [new URL("https://static.tvmaze.com/uploads/images/**")],
  },
};

export default nextConfig;
