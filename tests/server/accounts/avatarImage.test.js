// @vitest-environment node
// Checking and re-encoding uploaded avatars (#150, server/accounts/avatarImage.js).
import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import {
  animatedGif,
  animatedWebp,
  jpegWithExif,
  metadata,
  png,
} from "./avatarFixtures.js";

const require = createRequire(import.meta.url);
const {
  processAvatar,
  sniff,
} = require("../../../server/accounts/avatarImage.js");

const code = (promise) =>
  promise.then(
    () => "ok",
    (error) => error.code ?? error.message,
  );

describe("processAvatar", () => {
  it("crops a PNG to a square WebP, at most 512 px, without enlarging it", async () => {
    const out = await processAvatar(await png({ width: 300, height: 200 }));
    expect(out.animated).toBe(false);
    expect(out.still).toBe(out.image);
    const m = await metadata(out.image);
    expect([m.format, m.width, m.height]).toEqual(["webp", 200, 200]);

    const big = await processAvatar(await png({ width: 1600, height: 900 }));
    const b = await metadata(big.image);
    expect([b.width, b.height]).toEqual([512, 512]);
  });

  it("applies a JPEG's orientation and strips its metadata", async () => {
    const input = await jpegWithExif();
    expect(input.toString("latin1")).toContain("SECRET-EXIF");
    const out = await processAvatar(input);
    const m = await metadata(out.image);
    expect(m.format).toBe("webp");
    expect(m.exif).toBeUndefined();
    expect(m.icc).toBeUndefined();
    expect(m.xmp).toBeUndefined();
    expect(out.image.toString("latin1")).not.toContain("SECRET-EXIF");
  });

  it.each([
    ["GIF", animatedGif],
    ["WebP", animatedWebp],
  ])(
    "keeps an animated %s animated, with a still first frame",
    async (_, make) => {
      const out = await processAvatar(await make({ width: 300, height: 200 }));
      expect(out.animated).toBe(true);
      const m = await metadata(out.image);
      expect(m.format).toBe("webp");
      expect(m.pages).toBe(3);
      expect([m.width, m.pageHeight]).toEqual([200, 200]);
      expect(m.delay).toEqual([100, 100, 100]);
      const s = await metadata(out.still);
      expect([s.format, s.pages ?? 1, s.width, s.height]).toEqual([
        "webp",
        1,
        200,
        200,
      ]);
    },
  );

  it("refuses anything that isn't a PNG, JPEG, GIF or WebP, whatever it claims", async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>',
    );
    expect(await code(processAvatar(svg))).toBe("invalid_image");
    expect(await code(processAvatar(Buffer.from("hello")))).toBe(
      "invalid_image",
    );
    expect(await code(processAvatar(Buffer.alloc(0)))).toBe("invalid_image");
    // a PNG signature on garbage
    const fake = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(200, 7),
    ]);
    expect(await code(processAvatar(fake))).toBe("invalid_image");
    // a truncated PNG
    const real = await png();
    expect(await code(processAvatar(real.subarray(0, real.length - 30)))).toBe(
      "invalid_image",
    );
  });

  it("refuses a TIFF, even though libvips could read one", async () => {
    // little-endian TIFF header
    const tiff = Buffer.concat([
      Buffer.from([0x49, 0x49, 0x2a, 0x00]),
      Buffer.alloc(100),
    ]);
    expect(sniff(tiff)).toBeNull();
    expect(await code(processAvatar(tiff))).toBe("invalid_image");
  });

  it("refuses uploads over the size limit", async () => {
    const input = await png();
    expect(await code(processAvatar(input, { maxBytes: 100 }))).toBe(
      "too_large",
    );
  });

  it("refuses too many frames, too long an animation and too many pixels", async () => {
    const many = await animatedGif({ count: 6, width: 40, height: 40 });
    expect(await code(processAvatar(many, { maxFrames: 5 }))).toBe(
      "too_many_frames",
    );
    const slow = await animatedGif({
      count: 3,
      delay: 2000,
      width: 40,
      height: 40,
    });
    expect(await code(processAvatar(slow, { maxDurationMs: 5000 }))).toBe(
      "too_long",
    );
    const wide = await png({ width: 300, height: 300 });
    expect(await code(processAvatar(wide, { maxFramePixels: 200 * 200 }))).toBe(
      "image_too_complex",
    );
    const anim = await animatedWebp({ width: 100, height: 100 });
    expect(
      await code(processAvatar(anim, { maxTotalPixels: 2 * 100 * 100 })),
    ).toBe("image_too_complex");
  });
});
