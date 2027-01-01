"use client";

import Image from "next/image";
import { useCallback, useState } from "react";
import { longestWord } from "@/lib/catalog/format";
import { QUALITY, sharpSizes } from "@/lib/catalog/sharpness";

const SOON_MS = 350;

// A picture that isn't there yet when the page is: until it is, the place for it breathes,
// and then it comes up instead of popping in. One that's there soon just comes up.
function comeUp(image: HTMLImageElement) {
  if (image.complete) return;
  const place = image.parentElement!;
  image.style.opacity = "0";
  const timer = setTimeout(() => {
    const { top, bottom } = place.getBoundingClientRect();
    if (bottom > 0 && top < innerHeight) place.toggleAttribute("data-waiting", true); // others aren't even asked for yet
  }, SOON_MS);
  const show = () => {
    clearTimeout(timer);
    place.removeAttribute("data-waiting");
    image.style.removeProperty("opacity");
  };
  const onLoad = () => {
    show();
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) image.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 280, easing: "ease-out" });
  };
  image.addEventListener("load", onLoad, { once: true });
  image.addEventListener("error", show, { once: true });
  return () => {
    show();
    image.removeEventListener("load", onLoad);
    image.removeEventListener("error", show);
  };
}

// A picture in the redesigned pages: a poster ("tall", 2:3) or a photo ("photo",
// 16:9). It shows the first of `sources` that there is and that loads. If there's
// none, the show's color and `label` take its place, at the same size. `sizes` is how
// wide it is shown.
export default function Picture({ sources, shape, label, alt = "", sizes, whole, still, eager = false, className = "" }: {
  sources: (string | null)[];
  shape: "tall" | "photo";
  label: string;
  alt?: string;
  sizes: string;
  whole?: string | null; // the one of the sources with another shape, to be shown whole
  still?: string | null; // the one that's from an episode: shown whole if it isn't about 16:9
  eager?: boolean;
  className?: string;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const [oddShape, setOddShape] = useState<string | null>(null);
  const whenThere = useCallback((image: HTMLImageElement | null) => (image ? comeUp(image) : undefined), []);
  const src = sources.find((source) => source !== null && !failed.includes(source)) ?? null;
  return (
    <span className={`pic ${shape} ${className}`}>
      {src !== null ? (
        <Image
          key={src}
          ref={whenThere}
          src={src}
          alt={alt}
          fill
          sizes={sharpSizes(sizes)}
          quality={QUALITY}
          loading={eager ? "eager" : "lazy"}
          onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
            const ratio = naturalWidth / naturalHeight;
            if (src === still && (ratio < 1.68 || ratio > 1.9)) setOddShape(src);
          }}
          onError={() => setFailed((before) => [...before, src])}
          draggable={false}
          className={src === whole || src === oddShape ? "whole" : ""}
        />
      ) : (
        <span className="no-pic" role={alt ? "img" : undefined} aria-label={alt ? `${alt} (no artwork available)` : undefined}>
          <span aria-hidden="true" className="fit-words [--size:1.375rem]" style={{ "--longest": longestWord(label) } as React.CSSProperties}>{label}</span>
        </span>
      )}
    </span>
  );
}
