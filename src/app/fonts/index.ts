// Host Grotesk, the typeface of the logo and everything else. The files are part
// of the site, so nothing is asked of another server. License: OFL.txt.

import localFont from "next/font/local";

const latin = localFont({
  src: "./HostGrotesk-latin.woff2",
  weight: "300 800",
  variable: "--font-host",
  fallback: ["Segoe UI", "sans-serif"],
  declarations: [{ prop: "unicode-range", value: "U+0000-00FF,U+2000-206F,U+20AC,U+2122" }],
});
// Only downloaded by pages that have letters like "ā" or "ł".
const extended = localFont({
  src: "./HostGrotesk-latin-ext.woff2",
  weight: "300 800",
  variable: "--font-host-extended",
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0100-02BA,U+1E00-1E9F" }],
});

export const fontClasses = `${latin.variable} ${extended.variable}`;
