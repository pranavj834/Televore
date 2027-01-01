import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { enlarge } from "./enlarge";

// The left half is dark and the right half is light.
const picture = async (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 60, g: 60, b: 60 } } })
    .composite([{ input: { create: { width: width / 2, height, channels: 3, background: { r: 190, g: 190, b: 190 } } }, left: width / 2, top: 0 }])
    .jpeg({ quality: 100 })
    .toBuffer();

test("makes small posters and stills twice as large", async () => {
  for (const [width, height] of [[300, 450], [400, 226]]) {
    const { width: newWidth, height: newHeight, format } = await sharp((await enlarge(await picture(width, height)))!).metadata();
    assert.deepEqual([newWidth, newHeight, format], [width * 2, height * 2, "jpeg"]);
  }
});

test("leaves pictures alone that are large enough", async () => {
  assert.equal(await enlarge(await picture(500, 750)), null);
  assert.equal(await enlarge(await picture(560, 316)), null);
});

test("sharpens without visible halos", async () => {
  const large = await sharp((await enlarge(await picture(300, 450)))!).greyscale().raw().toBuffer();
  const row = [...large.subarray(600 * 450, 600 * 451)];
  assert.ok(Math.abs(row[100] - 60) <= 2 && Math.abs(row[500] - 190) <= 2, "even areas keep their color");
  assert.ok(Math.min(...row) >= 60 - 20 && Math.max(...row) <= 190 + 20, `edges go from ${Math.min(...row)} to ${Math.max(...row)}`);
});

test("a file that isn't a picture is an error", async () => {
  await assert.rejects(enlarge(Buffer.from("not a picture")));
});
