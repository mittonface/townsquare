// Where uploaded avatars are kept (#150). Two implementations of one small
// interface, both covered by tests/server/accounts/avatarStorage.test.js:
//
// - S3 (production): a private bucket; objects under `avatars/`, so
//   CloudFront's `/avatars/*` behaviour serves `/avatars/<name>` from the
//   key `avatars/<name>` on the site's own origin (infra/site/avatars.tf).
// - A local directory (development and tests): the game server itself
//   serves `/avatars/<name>` from it (server.js), and vite proxies it.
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
 * @property {(name: string) => Promise<void>} remove no error if missing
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
    async remove(name) {
      await fs.rm(file(name), { force: true });
    },
  };
}

/**
 * Objects in an S3 bucket, under `avatars/`. Credentials come from the
 * default chain (the ECS task role in production). `endpoint` (with path
 * style) is for tests against a stand-in S3.
 * @param {{bucket: string, region?: string, endpoint?: string,
 *   credentials?: object, client?: object}} options
 * @returns {AvatarStorage}
 */
function createS3Storage({ bucket, region, endpoint, credentials, client }) {
  const {
    DeleteObjectCommand,
    GetObjectCommand,
    PutObjectCommand,
    S3Client,
  } = require("@aws-sdk/client-s3");
  const s3 =
    client ??
    new S3Client({
      region,
      ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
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
        // without s3:ListBucket a missing key is 403, not 404
        const status = error.$metadata?.httpStatusCode;
        if (error.name === "NoSuchKey" || status === 404 || status === 403) {
          return null;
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
function createAvatarStorage({ bucket, region, endpoint, dir } = {}) {
  if (bucket) return createS3Storage({ bucket, region, endpoint });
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
