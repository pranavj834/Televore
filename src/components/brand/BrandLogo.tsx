import Image from "next/image";
import localFont from "next/font/local";
import { useId } from "react";

const wordmark = localFont({
  src: "./host-grotesk-latin-800-normal.woff2",
  weight: "800",
  style: "normal",
  display: "swap",
});

type LogoProps = {
  /** The tile keeps the cream star visible on the existing light navigation. */
  variant?: "tile" | "horizontal" | "stacked";
};

export default function BrandLogo({ variant = "horizontal" }: LogoProps) {
  const clipId = useId();
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap ${variant === "stacked" ? "flex-col" : ""}`}
    >
      {variant === "tile" ? (
        <Image
          src="/icon.png"
          alt=""
          width={32}
          height={32}
          className="size-8 shrink-0 rounded-[0.375rem]"
          loading="eager"
        />
      ) : (
        /* Present the approved raster star without its red square on colored
           surfaces; the screen, antennae and two equal controls are unchanged. */
        <svg
          aria-hidden="true"
          className="h-[1.25em] w-auto shrink-0"
          viewBox="198 180 858 916"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <clipPath id={clipId}>
              <path d="M 487,220 A 29,29 0 1 1 541,235 L 627,354 L 712,235 A 29,29 0 1 1 733,249 L 648,372 L 773,566 L 1042,621 Q 1055,624 1045,636 L 867,825 L 893,1076 Q 894,1091 881,1086 L 627,985 L 374,1086 Q 359,1091 361,1075 L 389,824 L 206,635 Q 198,625 210,616 L 482,562 L 605,372 L 521,249 A 29,29 0 0 1 487,220 Z" />
            </clipPath>
          </defs>
          <image href="/icon.png" width="1254" height="1254" clipPath={`url(#${clipId})`} />
        </svg>
      )}
      <span className={`${wordmark.className} leading-none tracking-[-0.055em]`}>
        Televore<span aria-hidden="true" className="ml-[0.035em] inline-block size-[0.15em] rounded-full bg-current" />
      </span>
    </span>
  );
}
