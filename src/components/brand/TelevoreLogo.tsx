import Image from "next/image";
import appIcon from "./app-icon.png";
import symbol from "./televore-symbol.png";

// Televore's logo. Everything is sized in em, so the font size of the logo
// (e.g. className="text-xl") is the height of the wordmark. The masters are in
// docs/brand.

type Part = { className?: string };

// The TV star without its red square, in its own colors. It's cream, so it
// needs a dark or colorful surface behind it.
export function TelevoreSymbol({ className = "h-[1em]" }: Part) {
  return <Image src={symbol} alt="" loading="eager" unoptimized className={`w-auto max-w-none shrink-0 ${className}`} />;
}

// The outlines of T, e, l, e, v, o, r and e.
const LETTERS = [
  "M224 0V-587H20V-700H567V-587H364V0Z",
  "M722 12Q645 12 586 -20.5Q527 -53 494 -110.5Q461 -168 461 -243Q461 -320 493.5 -380Q526 -440 585 -474Q644 -508 722 -508Q796 -508 853 -476Q910 -444 942 -388.5Q974 -333 974 -262Q974 -252 974 -239.5Q974 -227 972 -214H561V-298H832Q829 -342 798.5 -368.5Q768 -395 723 -395Q689 -395 660.5 -380Q632 -365 615.5 -334.5Q599 -304 599 -257V-228Q599 -190 614.5 -161.5Q630 -133 657.5 -117.5Q685 -102 721 -102Q756 -102 780 -117.5Q804 -133 817 -158H960Q946 -110 912.5 -71.5Q879 -33 830.5 -10.5Q782 12 722 12Z",
  "M1002 0V-720H1142V0Z",
  "M1429 12Q1352 12 1293 -20.5Q1234 -53 1201 -110.5Q1168 -168 1168 -243Q1168 -320 1200.5 -380Q1233 -440 1292 -474Q1351 -508 1429 -508Q1503 -508 1560 -476Q1617 -444 1649 -388.5Q1681 -333 1681 -262Q1681 -252 1681 -239.5Q1681 -227 1679 -214H1268V-298H1539Q1536 -342 1505.5 -368.5Q1475 -395 1430 -395Q1396 -395 1367.5 -380Q1339 -365 1322.5 -334.5Q1306 -304 1306 -257V-228Q1306 -190 1321.5 -161.5Q1337 -133 1364.5 -117.5Q1392 -102 1428 -102Q1463 -102 1487 -117.5Q1511 -133 1524 -158H1667Q1653 -110 1619.5 -71.5Q1586 -33 1537.5 -10.5Q1489 12 1429 12Z",
  "M1828 0 1647 -496H1794L1914 -132L2033 -496H2179L1998 0Z",
  "M2409 12Q2334 12 2273.5 -21Q2213 -54 2177.5 -113Q2142 -172 2142 -248Q2142 -325 2177.5 -383.5Q2213 -442 2274 -475Q2335 -508 2409 -508Q2484 -508 2544.5 -475Q2605 -442 2640.5 -383.5Q2676 -325 2676 -248Q2676 -172 2640.5 -113Q2605 -54 2544.5 -21Q2484 12 2409 12ZM2408.9 -109Q2443 -109 2471 -124.5Q2499 -140 2515.5 -170.9Q2532 -201.7 2532 -247.5Q2532 -294 2515 -325Q2498 -356 2470.5 -371.5Q2443 -387 2409.5 -387Q2376 -387 2347.9 -371.4Q2319.8 -355.7 2302.9 -325.1Q2286 -294.5 2286 -247.9Q2286 -202 2302.5 -171Q2319 -140 2347.2 -124.5Q2375.4 -109 2408.9 -109Z",
  "M2702 0V-496H2842V-421Q2862 -458 2892 -479.5Q2922 -501 2960 -501H3021V-377H2946Q2909 -377 2886 -358Q2863 -339 2852.5 -301.5Q2842 -264 2842 -210V0Z",
  "M3248 12Q3171 12 3112 -20.5Q3053 -53 3020 -110.5Q2987 -168 2987 -243Q2987 -320 3019.5 -380Q3052 -440 3111 -474Q3170 -508 3248 -508Q3322 -508 3379 -476Q3436 -444 3468 -388.5Q3500 -333 3500 -262Q3500 -252 3500 -239.5Q3500 -227 3498 -214H3087V-298H3358Q3355 -342 3324.5 -368.5Q3294 -395 3249 -395Q3215 -395 3186.5 -380Q3158 -365 3141.5 -334.5Q3125 -304 3125 -257V-228Q3125 -190 3140.5 -161.5Q3156 -133 3183.5 -117.5Q3211 -102 3247 -102Q3282 -102 3306 -117.5Q3330 -133 3343 -158H3486Q3472 -110 3438.5 -71.5Q3405 -33 3356.5 -10.5Q3308 12 3248 12Z",
];
const BOX = "20 -720 3664 732";
const DOT = <circle cx="3610" cy="-70" r="74" />;

// "Televore." drawn as outlines of Host Grotesk ExtraBold, so no font has to
// load. It takes the color of the text around it.
export function TelevoreWordmark({ className = "h-[1em]" }: Part) {
  return (
    <svg aria-hidden="true" viewBox={BOX} fill="currentColor" className={`w-auto shrink-0 ${className}`}>
      <path d={LETTERS.join("")} />
      {DOT}
    </svg>
  );
}

// The same, with each letter and the dot on its own, one on top of the other: for the opening,
// where they light up one by one.
export function TelevoreLetters({ className = "" }: Part) {
  return [...LETTERS.map((letter) => <path key={letter} d={letter} />), DOT].map((part, i) => (
    <svg key={i} aria-hidden="true" viewBox={BOX} fill="currentColor" className={className}>{part}</svg>
  ));
}

type LogoProps = {
  // "stacked" puts the star above the name, for narrow places.
  layout?: "inline" | "stacked";
  // "icon" shows the app icon instead, for light surfaces, where the cream
  // star alone would disappear.
  mark?: "symbol" | "icon";
  className?: string;
};

export default function TelevoreLogo({ layout = "inline", mark = "symbol", className = "" }: LogoProps) {
  const stacked = layout === "stacked";
  // The star stands on the line of the letters; the square icon is centered.
  const place = stacked ? "flex-col items-center gap-[0.45em]" : mark === "icon" ? "items-center gap-[0.45em]" : "items-end gap-[0.3em]";
  return (
    <span className={`relative inline-flex leading-none ${place} ${className}`}>
      {mark === "icon" ? (
        <Image src={appIcon} alt="" loading="eager" unoptimized className="size-[2em] max-w-none shrink-0 rounded-[24%]" />
      ) : (
        <TelevoreSymbol className={stacked ? "h-[2.4em]" : "h-[1.6em]"} />
      )}
      <TelevoreWordmark />
      <span className="sr-only">Televore</span>
    </span>
  );
}
