// Where uploaded avatars are kept (#150). Two implementations of one small
// interface, both covered by tests/server/accounts/avatarStorage.test.js:
//
// - S3 (production): a private bucket; objects under `avatars/`, so
//   CloudFront's `/avatars/*` behaviour serves `/avatars/<name>` from the
//   key `avatars/<name>` on the site's own origin (infra/site/avatars.tf).
//   Off AWS (self-hosting, any S3-compatible store: MinIO, R2, ...; #391)
//   the game server serves `/avatars/<name>` from the bucket itself.
// - A local directory (development, tests and self-hosting): the game
//   server serves `/avatars/<name>` from it (server.js), and vite proxies it.
//
// Names are `<key>.webp` or `<key>-still.webp` (engine/avatars.ts); anything
// else is refused before it gets near a path or a bucket key.
const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");

/** The only object names there are. */
const NAME_PATTERN = /^[0-9a-f]{32}(?:-still)?\.webp$/;
const CONTENT_TYPE = "image/webp";
/** Content-hashed names never change content: cache them for a year. */
const CACHE_CONTROL = "public, max-age=31536000, immutable";
/** The bucket prefix, matching the site's path. */
const PREFIX = "avatars/";

/**
 * @typedef {object} AvatarStorage
 * @property {string} kind "s3" or "local"
 * @property {(name: string, body: Buffer) => Promise<void>} put
 * @property {(name: string) => Promise<Buffer | null>} get null if missing
 * @property {(name: string, options?: {head?: boolean}) =>
 *   Promise<AvatarObject | null>} open the object to stream it (null if
 *   missing); with `head`, its metadata only (no `body`)
 * @property {(name: string) => Promise<void>} remove no error if missing
 */

/**
 * @typedef {object} AvatarObject
 * @property {import("stream").Readable} [body] absent for `head`
 * @property {number} [length] bytes, when known
 * @property {string} [etag]
 * @property {Date} [lastModified]
 */

function checkName(name) {
  if (typeof name !== "string" || !NAME_PATTERN.test(name)) {
    throw new Error("invalid avatar object name");
  }
  return name;
}

/**
 * Files in `dir` (created when first needed). Writes go to a temporary file
 * first and are renamed into place, so a reader never sees half an image.
 * @returns {AvatarStorage}
 */
function createLocalStorage(dir) {
  const file = (name) => path.join(dir, checkName(name));
  return {
    kind: "local",
    dir,
    async put(name, body) {
      const target = file(name);
      await fs.mkdir(dir, { recursive: true });
      const temp = `${target}.${crypto.randomBytes(6).toString("hex")}.tmp`;
      await fs.writeFile(temp, body);
      await fs.rename(temp, target);
    },
    async get(name) {
      try {
        return await fs.readFile(file(name));
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    },
    async open(name, { head = false } = {}) {
      const target = file(name);
      let handle;
      try {
        handle = await fs.open(target, "r");
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
      try {
        const stat = await handle.stat();
        if (!stat.isFile()) {
          await handle.close();
          return null;
        }
        const meta = { length: stat.size, lastModified: stat.mtime };
        if (head) {
          await handle.close();
          return meta;
        }
        // the stream owns (and closes) the handle from here
        return { ...meta, body: handle.createReadStream() };
      } catch (error) {
        await handle.close().catch(() => {});
        throw error;
      }
    },
    async remove(name) {
      await fs.rm(file(name), { force: true });
    },
  };
}

/**
 * A missing object: without s3:ListBucket S3 answers 403, not 404, and a
 * HEAD's error has no body, so no name but NotFound.
 */
function isMissing(error) {
  const status = error.$metadata?.httpStatusCode;
  return (
    error.name === "NoSuchKey" ||
    error.name === "NotFound" ||
    status === 404 ||
    status === 403
  );
}

/**
 * Objects in an S3 bucket, under `avatars/`. Credentials come from the
 * default chain (the ECS task role in production; AWS_ACCESS_KEY_ID and
 * AWS_SECRET_ACCESS_KEY elsewhere). `endpoint` is an S3-compatible store
 * (MinIO, R2, ...; tests use a stand-in), addressed path-style unless
 * `forcePathStyle` is false. `client` replaces the S3 client (tests).
 * @param {{bucket: string, region?: string, endpoint?: string,
 *   forcePathStyle?: boolean, credentials?: object, client?: object}} options
 * @returns {AvatarStorage}
 */
function createS3Storage({
  bucket,
  region,
  endpoint,
  forcePathStyle,
  credentials,
  client,
}) {
  const {
    DeleteObjectCommand,
    GetObjectCommand,
    HeadObjectCommand,
    PutObjectCommand,
    S3Client,
  } = require("@aws-sdk/client-s3");
  const s3 =
    client ??
    new S3Client({
      region,
      ...(endpoint ? { endpoint, forcePathStyle: forcePathStyle ?? true } : {}),
      ...(credentials ? { credentials } : {}),
    });
  const key = (name) => PREFIX + checkName(name);
  return {
    kind: "s3",
    bucket,
    async put(name, body) {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key(name),
          Body: body,
          ContentType: CONTENT_TYPE,
          CacheControl: CACHE_CONTROL,
        }),
      );
    },
    async get(name) {
      try {
        const out = await s3.send(
          new GetObjectCommand({ Bucket: bucket, Key: key(name) }),
        );
        return Buffer.from(await out.Body.transformToByteArray());
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },
    async open(name, { head = false } = {}) {
      const input = { Bucket: bucket, Key: key(name) };
      let out;
      try {
        out = await s3.send(
          head ? new HeadObjectCommand(input) : new GetObjectCommand(input),
        );
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
      const meta = {
        ...(typeof out.ContentLength === "number"
          ? { length: out.ContentLength }
          : {}),
        ...(out.ETag ? { etag: out.ETag } : {}),
        ...(out.LastModified ? { lastModified: out.LastModified } : {}),
      };
      return head ? meta : { ...meta, body: out.Body };
    },
    /**
     * For --check-config: reads a key that never exists under the prefix,
     * which proves the bucket answers and accepts the credentials. Missing
     * (NoSuchKey, or AccessDenied without s3:ListBucket) is success; any
     * other error (unreachable, wrong keys, no such bucket) is thrown.
     */
    async probe() {
      try {
        const out = await s3.send(
          new GetObjectCommand({
            Bucket: bucket,
            Key: `${PREFIX}.check-config-${crypto.randomBytes(6).toString("hex")}`,
          }),
        );
        out.Body?.destroy?.();
      } catch (error) {
        if (error.name === "NoSuchKey" || error.name === "AccessDenied") {
          return;
        }
        throw error;
      }
    },
    async remove(name) {
      await s3.send(
        new DeleteObjectCommand({ Bucket: bucket, Key: key(name) }),
      );
    },
  };
}

/**
 * The storage the configuration asks for: S3 with `bucket`, else a local
 * directory with `dir`, else null (uploads unavailable; built-ins still
 * work).
 */
function createAvatarStorage({
  bucket,
  region,
  endpoint,
  forcePathStyle,
  dir,
} = {}) {
  if (bucket) {
    return createS3Storage({ bucket, region, endpoint, forcePathStyle });
  }
  if (dir) return createLocalStorage(dir);
  return null;
}

/** The object names of an uploaded avatar's key. */
const objectNames = (key) => [`${key}.webp`, `${key}-still.webp`];

module.exports = {
  CACHE_CONTROL,
  CONTENT_TYPE,
  NAME_PATTERN,
  PREFIX,
  createAvatarStorage,
  createLocalStorage,
  createS3Storage,
  objectNames,
};
