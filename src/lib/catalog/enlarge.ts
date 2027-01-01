import sharp from "sharp";

// Pictures at least this wide are sharp enough where they're shown.
export const WIDE_ENOUGH = { tall: 500, wide: 560 };

export const isSmall = (width: number, height: number) => width < (height > width ? WIDE_ENOUGH.tall : WIDE_ENOUGH.wide);

// Makes a small picture twice as large. Lanczos keeps edges crisp, and the light
// sharpening goes to edges more than to even areas, where it would bring out noise.
// y2 and y3 limit how much lighter and darker it makes them, so there are no halos.
// Nothing is made up, so it can't show more than the original did. Null if the
// picture is large enough.
export async function enlarge(picture: Buffer): Promise<Buffer | null> {
  const { width, height } = await sharp(picture).metadata();
  if (!isSmall(width, height) || height > 2000) return null;
  return sharp(picture)
    .resize({ width: width * 2, kernel: "lanczos3" })
    .sharpen({ sigma: 1, m1: 0.4, m2: 2, y2: 4, y3: 4 })
    .jpeg({ quality: 95, chromaSubsampling: "4:4:4" }) // Next.js compresses it for real
    .toBuffer();
}
