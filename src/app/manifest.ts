import type { MetadataRoute } from "next";

// What phones and computers use when someone adds the site to their home screen.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Televore",
    short_name: "Televore",
    description: "Your personal TV show tracker",
    start_url: "/",
    display: "browser",
    background_color: "#fbf7f0",
    theme_color: "#fbf7f0",
    icons: [
      { src: "/brand/app-icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/app-icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
