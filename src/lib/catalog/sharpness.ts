// How much picture to ask for. The largest loss of sharpness is in making a picture
// smaller twice: once on the server, and once more in the browser, to fit its place.
// With pixels to spare the second time costs almost nothing. That matters most on
// ordinary screens; on finer ones a little extra is enough.

export const QUALITY = 85; // also in next.config.ts

// Takes the widths a picture is shown at, as for the "sizes" of an image, such as
// "(max-width: 760px) 46vw, 190px", and asks for more than that.
export function sharpSizes(sizes: string): string {
  return sizes
    .split(",")
    .flatMap((part) => {
      const [, when, width] = /^\s*(\(.*\))?\s*(\S+)\s*$/.exec(part)!;
      return [
        `${when ? `${when} and ` : ""}(max-resolution: 1.4dppx) calc(${width} * 2)`,
        `${when ? `${when} ` : ""}calc(${width} * 1.25)`,
      ];
    })
    .join(", ");
}
