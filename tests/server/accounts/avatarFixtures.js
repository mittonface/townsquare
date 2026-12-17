// Images for the avatar tests (#150), made with sharp at run time so no
// binary fixtures are checked in.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
// the server's sharp (process-wide loader blocks apply to it too)
const sharp = require("sharp");

const colours = [
  { r: 200, g: 30, b: 30 },
  { r: 30, g: 200, b: 30 },
  { r: 30, g: 30, b: 200 },
];

/** A solid PNG frame. */
export function png({ width = 300, height = 200, colour = colours[0] } = {}) {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { ...colour, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

async function frames(count, size) {
  return Promise.all(
    Array.from({ length: count }, (_, i) =>
      png({ ...size, colour: colours[i % colours.length] }),
    ),
  );
}

/** An animated GIF of `count` frames, `delay` ms each. */
export async function animatedGif({ count = 3, delay = 100, ...size } = {}) {
  return sharp(await frames(count, size), { join: { animated: true } })
    .gif({ delay: Array(count).fill(delay), loop: 0 })
    .toBuffer();
}

/** An animated WebP of `count` frames. */
export async function animatedWebp({ count = 3, delay = 100, ...size } = {}) {
  return sharp(await frames(count, size), { join: { animated: true } })
    .webp({ delay: Array(count).fill(delay), loop: 0 })
    .toBuffer();
}

/** A JPEG with EXIF (orientation 6: rotate 90 degrees) and a comment. */
export async function jpegWithExif() {
  return sharp(await png({ width: 300, height: 200 }))
    .jpeg()
    .withMetadata({
      orientation: 6,
      exif: { IFD0: { Copyright: "SECRET-EXIF", Artist: "SECRET-EXIF" } },
    })
    .toBuffer();
}

/** Metadata of an encoded image (all frames). */
export function metadata(buffer) {
  return sharp(buffer, { animated: true }).metadata();
}
