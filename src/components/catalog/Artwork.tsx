"use client";

import Image from "next/image";
import { useState } from "react";
import { longestWord } from "@/lib/catalog/format";

const SHAPES = {
  poster: "aspect-[2/3]", // TVmaze posters and season artwork
  still: "aspect-video", // episode stills
};

// A poster or still. When there is no image, or it fails to load, a colored
// panel with `label` (such as the title) takes its place at the same size, so
// nothing around it moves.
export default function Artwork({
  src,
  alt,
  label,
  shape,
  sizes,
  preload = false,
  className = "",
}: {
  src: string | null;
  alt: string;
  label: string;
  shape: keyof typeof SHAPES;
  sizes: string;
  preload?: boolean;
  className?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showImage = src !== null && failedSrc !== src;

  return (
    <div className={`relative overflow-hidden bg-paper-deep ${SHAPES[shape]} ${className}`}>
      {showImage ? (
        <Image
          src={src}
          alt={alt}
          fill
          sizes={sizes}
          preload={preload}
          onError={() => setFailedSrc(src)}
          className="object-cover"
        />
      ) : (
        <div role="img" aria-label={`${alt} (no artwork available)`} className="artwork-fallback">
          <span
            aria-hidden="true"
            className={`fit-words max-w-full ${shape === "poster" ? "[--size:1.5rem]" : "[--size:1.125rem]"}`}
            style={{ "--longest": longestWord(label) } as React.CSSProperties}
          >
            {label}
          </span>
        </div>
      )}
    </div>
  );
}
