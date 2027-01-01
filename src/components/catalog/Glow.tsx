"use client";

import { getImageProps } from "next/image";
import { useLayoutEffect, useRef } from "react";

// Drawn by the processor, so that the canvas is painted together with its panel. As a
// layer of its own on the graphics card, it made the panel's rounded corners rough.
const drawOn = (canvas: HTMLCanvasElement) => canvas.getContext("2d", { willReadFrequently: true })!;

// Pictures that were blurred already, by address and strength, or are about to be.
const softened = new Map<string, HTMLCanvasElement | null | Promise<HTMLCanvasElement | null>>();

async function soften(src: string, blur: number): Promise<HTMLCanvasElement | null> {
  const image = new window.Image();
  image.src = src;
  try {
    await image.decode();
  } catch {
    return null; // then there's just the color
  }
  const canvas = document.createElement("canvas");
  canvas.width = 96;
  canvas.height = Math.max(1, Math.round((96 * image.naturalHeight) / image.naturalWidth));
  const context = drawOn(canvas);
  context.filter = `blur(${blur}px) saturate(1.6)`;
  context.drawImage(image, -2 * blur, -2 * blur, canvas.width + 4 * blur, canvas.height + 4 * blur);
  return canvas;
}

// The colors behind the glass: a picture, blurred once into a tiny canvas. It looks
// like live glass, and costs nothing while things move. Goes first in a
// "glass-block".
export default function Glow({ src, blur = 6 }: { src: string | null; blur?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    if (src === null) return;
    let current = true;
    const small = getImageProps({ src, alt: "", width: 48, height: 48 }).props.src; // 96 pixels wide
    const key = `${blur} ${small}`;
    if (!softened.has(key)) {
      if (softened.size > 400) softened.clear();
      softened.set(key, soften(small, blur).then((made) => (softened.set(key, made), made)));
    }
    const put = (made: HTMLCanvasElement | null) => {
      if (!current || !made || !canvas.current) return;
      canvas.current.width = made.width;
      canvas.current.height = made.height;
      drawOn(canvas.current).drawImage(made, 0, 0);
    };
    // One that's there already is there from the first moment: the page isn't painted twice.
    const made = softened.get(key)!;
    if (made instanceof Promise) void made.then(put);
    else put(made);
    return () => void (current = false);
  }, [src, blur]);

  return src !== null && <canvas ref={canvas} aria-hidden="true" className="glow" />;
}
