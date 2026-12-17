// Uploaded avatars (#150): check an upload by decoding it, and re-encode it.
//
// - Only PNG, JPEG, GIF and WebP, recognised by their signature bytes and
//   then by decoding them (never by file name or Content-Type). Every other
//   libvips loader (SVG, TIFF, HEIF, PDF, ...) is blocked in this process,
//   so a file that claims to be one thing can't reach another decoder.
// - A square crop from the centre, at most 512 px, written as WebP with no
//   metadata (EXIF, ICC profiles, XMP, comments: libvips drops them unless
//   asked to keep them). A JPEG's EXIF orientation is applied first.
// - Animated GIFs and WebPs stay animated (animated WebP), within limits on
//   frames, duration and pixels; a still copy of the first frame is made for
//   viewers who prefer reduced motion. A still image's two copies are the
//   same bytes.
//
// Errors a client caused are `AvatarImageError`s with a code the API sends
// back; anything else is a bug.
const sharp = require("sharp");

// decoders: only these four, from memory
sharp.block({ operation: ["VipsForeignLoad"] });
sharp.unblock({
  operation: [
    "VipsForeignLoadPngBuffer",
    "VipsForeignLoadJpegBuffer",
    "VipsForeignLoadGifBuffer",
    "VipsForeignLoadNsgifBuffer",
    "VipsForeignLoadWebpBuffer",
  ],
});
// nothing is decoded twice; don't hold images in libvips' cache
sharp.cache(false);

const LIMITS = Object.freeze({
  /** Largest upload, in bytes. */
  maxBytes: 2 * 1024 * 1024,
  /** Largest frame, in pixels (width x height): 4096 x 4096. */
  maxFramePixels: 4096 * 4096,
  /** Most frames in an animation. */
  maxFrames: 120,
  /** Longest animation (one loop), in ms. */
  maxDurationMs: 20 * 1000,
  /** Most pixels across every frame of an animation. */
  maxTotalPixels: 120 * 1024 * 1024,
  /** Output side, in pixels: still images and animations. */
  size: 512,
  /** A bigger animation is encoded again at this size. */
  smallSize: 256,
  /** Largest output (each copy), in bytes. */
  maxOutputBytes: 2 * 1024 * 1024,
  /** Seconds libvips may spend on one encode. */
  timeoutSeconds: 15,
});

class AvatarImageError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "AvatarImageError";
    this.code = code;
  }
}

const invalid = () =>
  new AvatarImageError(
    "invalid_image",
    "That file isn't a PNG, JPEG, GIF or WebP image we can read",
  );

/** The format a buffer's signature says it is, or null. */
function sniff(buffer) {
  const starts = (bytes, at = 0) =>
    buffer.length >= at + bytes.length &&
    bytes.every((b, i) => buffer[at + i] === b);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (starts([0xff, 0xd8, 0xff])) return "jpeg";
  if (starts([0x47, 0x49, 0x46, 0x38])) return "gif"; // GIF8
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8))
    return "webp"; // RIFF....WEBP
  return null;
}

/** The duration of one loop, in ms, as browsers play it. */
function durationOf(delays, frames) {
  // browsers play delays under 20 ms (often written as 0) at 100 ms
  const list = Array.isArray(delays) ? delays : [];
  let total = 0;
  for (let i = 0; i < frames; i++) {
    const d = list[i] ?? 100;
    total += d < 20 ? 100 : d;
  }
  return total;
}

/**
 * Check and re-encode an upload.
 * @param {Buffer} input
 * @param {Partial<typeof LIMITS>} [overrides] tests only
 * @returns {Promise<{image: Buffer, still: Buffer, animated: boolean,
 *   frames: number, size: number}>} `image` keeps the animation; `still`
 *   is the first frame (the same buffer for a still image)
 */
async function processAvatar(input, overrides = {}) {
  const limits = { ...LIMITS, ...overrides };
  if (!Buffer.isBuffer(input) || input.length === 0) throw invalid();
  if (input.length > limits.maxBytes) {
    throw new AvatarImageError("too_large", "Images must be 2 MB or smaller");
  }
  const format = sniff(input);
  if (!format) throw invalid();

  const options = {
    limitInputPixels: limits.maxFramePixels,
    failOn: "error",
  };
  let meta;
  try {
    meta = await sharp(input, { ...options, animated: true }).metadata();
  } catch (error) {
    if (/pixel limit/i.test(error.message)) throw tooBig();
    throw invalid();
  }
  if (meta.format !== format) throw invalid();
  const frames = meta.pages ?? 1;
  const width = meta.width;
  const height = meta.pageHeight ?? meta.height;
  if (!width || !height) throw invalid();
  if (width * height > limits.maxFramePixels) throw tooBig();

  const animated = frames > 1 && (format === "gif" || format === "webp");
  if (animated) {
    if (frames > limits.maxFrames) {
      throw new AvatarImageError(
        "too_many_frames",
        `Animations may have at most ${limits.maxFrames} frames`,
      );
    }
    if (durationOf(meta.delay, frames) > limits.maxDurationMs) {
      throw new AvatarImageError(
        "too_long",
        `Animations may last at most ${limits.maxDurationMs / 1000} seconds`,
      );
    }
    if (width * height * frames > limits.maxTotalPixels) throw tooBig();
  }

  const square = (pipeline, side) =>
    pipeline
      .resize(side, side, { fit: "cover", position: "centre" })
      .timeout({ seconds: limits.timeoutSeconds });
  const sideFor = (max) => Math.min(max, width, height);

  try {
    // the first frame, upright (EXIF orientation), as a still WebP
    const still = await square(
      sharp(input, { ...options, pages: 1 }).rotate(),
      sideFor(limits.size),
    )
      .webp({ quality: 82, effort: 4 })
      .toBuffer();
    if (still.length > limits.maxOutputBytes) throw tooBig();
    if (!animated) {
      return {
        image: still,
        still,
        animated,
        frames: 1,
        size: sideFor(limits.size),
      };
    }

    const encode = (side) =>
      square(sharp(input, { ...options, animated: true }), side)
        .webp({
          quality: 75,
          effort: 4,
          loop: meta.loop ?? 0,
          ...(Array.isArray(meta.delay) ? { delay: meta.delay } : {}),
        })
        .toBuffer();
    let size = sideFor(limits.size);
    let image = await encode(size);
    if (image.length > limits.maxOutputBytes && size > limits.smallSize) {
      size = sideFor(limits.smallSize);
      image = await encode(size);
    }
    if (image.length > limits.maxOutputBytes) throw tooBig();
    return { image, still, animated, frames, size };
  } catch (error) {
    if (error instanceof AvatarImageError) throw error;
    if (/timeout/i.test(error.message)) throw tooBig();
    throw invalid();
  }
}

function tooBig() {
  return new AvatarImageError(
    "image_too_complex",
    "That image is too big to use: try a smaller one",
  );
}

module.exports = { AvatarImageError, LIMITS, processAvatar, sniff };
