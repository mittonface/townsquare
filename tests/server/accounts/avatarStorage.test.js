// @vitest-environment node
// The avatar storage contract (#150, server/accounts/avatarStorage.js), run
// against both implementations: a local directory, and S3 through the real
// AWS SDK talking to a small stand-in S3 server (path-style, in memory), so
// no AWS access is needed.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { text } from "node:stream/consumers";

const require = createRequire(import.meta.url);
const {
  createAvatarStorage,
  createLocalStorage,
  createS3Storage,
} = require("../../../server/accounts/avatarStorage.js");

/**
 * Enough of S3 for PutObject, GetObject and DeleteObject, path-style
 * (/<bucket>/<key>). Records each request's method, key and headers.
 * Missing keys answer 403, as S3 does without s3:ListBucket.
 */
async function startFakeS3() {
  const objects = new Map();
  const requests = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const [, bucket, ...rest] = decodeURIComponent(url.pathname).split("/");
    const key = rest.join("/");
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      requests.push({ method: req.method, bucket, key, headers: req.headers });
      if (!String(req.headers.authorization).startsWith("AWS4-HMAC-SHA256")) {
        res.statusCode = 403;
        return res.end();
      }
      const id = `${bucket}/${key}`;
      if (req.method === "PUT") {
        objects.set(id, {
          body: Buffer.concat(chunks),
          type: req.headers["content-type"],
          cache: req.headers["cache-control"],
        });
        res.statusCode = 200;
        res.setHeader("ETag", '"x"');
        return res.end();
      }
      if (req.method === "HEAD") {
        const object = objects.get(id);
        res.statusCode = object ? 200 : 403;
        if (object) {
          res.setHeader("Content-Type", object.type);
          res.setHeader("Content-Length", object.body.length);
          res.setHeader("ETag", '"etag-1"');
          res.setHeader("Last-Modified", "Tue, 01 Dec 2026 00:00:00 GMT");
        }
        return res.end();
      }
      if (req.method === "GET") {
        const object = objects.get(id);
        if (!object) {
          res.statusCode = 403;
          res.setHeader("Content-Type", "application/xml");
          return res.end(
            "<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>",
          );
        }
        res.setHeader("Content-Type", object.type);
        res.setHeader("Content-Length", object.body.length);
        res.setHeader("ETag", '"etag-1"');
        res.setHeader("Last-Modified", "Tue, 01 Dec 2026 00:00:00 GMT");
        return res.end(object.body);
      }
      if (req.method === "DELETE") {
        objects.delete(id);
        res.statusCode = 204;
        return res.end();
      }
      res.statusCode = 405;
      res.end();
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    objects,
    requests,
    endpoint: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((r) => server.close(r)),
  };
}

const NAME = `${"ab".repeat(16)}.webp`;
const STILL = `${"ab".repeat(16)}-still.webp`;

let s3;
let dir;
beforeAll(async () => {
  s3 = await startFakeS3();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "avatar-storage-"));
});
afterAll(async () => {
  await s3?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const implementations = {
  local: () => createLocalStorage(path.join(dir, "nested", "avatars")),
  s3: () =>
    createS3Storage({
      bucket: "test-avatars",
      region: "ca-central-1",
      endpoint: s3.endpoint,
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
    }),
};

describe.each(Object.keys(implementations))("%s avatar storage", (kind) => {
  let storage;
  beforeAll(() => {
    storage = implementations[kind]();
  });

  it("is the kind it says", () => {
    expect(storage.kind).toBe(kind);
  });

  it("puts, gets and removes objects", async () => {
    const body = Buffer.from([1, 2, 3, 255]);
    await storage.put(NAME, body);
    await storage.put(STILL, Buffer.from([9]));
    expect(await storage.get(NAME)).toEqual(body);
    expect(await storage.get(STILL)).toEqual(Buffer.from([9]));
    await storage.remove(NAME);
    expect(await storage.get(NAME)).toBeNull();
    expect(await storage.get(STILL)).toEqual(Buffer.from([9]));
  });

  it("overwrites an object with the same name", async () => {
    await storage.put(NAME, Buffer.from("one"));
    await storage.put(NAME, Buffer.from("two"));
    expect((await storage.get(NAME)).toString()).toBe("two");
  });

  it("answers null for a missing object and ignores removing one", async () => {
    const missing = `${"cd".repeat(16)}.webp`;
    expect(await storage.get(missing)).toBeNull();
    await expect(storage.remove(missing)).resolves.toBeUndefined();
  });

  it("opens an object as a stream, or only its metadata (#391)", async () => {
    await storage.put(NAME, Buffer.from("streamed"));
    const object = await storage.open(NAME);
    expect(object.length).toBe(8);
    expect(object.lastModified).toBeInstanceOf(Date);
    expect(await text(object.body)).toBe("streamed");
    const head = await storage.open(NAME, { head: true });
    expect(head.length).toBe(8);
    expect(head.body).toBeUndefined();
    const missing = `${"ef".repeat(16)}.webp`;
    expect(await storage.open(missing)).toBeNull();
    expect(await storage.open(missing, { head: true })).toBeNull();
  });

  it("refuses any name that isn't a content-hashed avatar", async () => {
    for (const bad of [
      "../x.webp",
      `../${NAME}`,
      `${"ab".repeat(16)}.png`,
      `${"AB".repeat(16)}.webp`,
      `sub/${NAME}`,
      "",
      undefined,
    ]) {
      await expect(storage.put(bad, Buffer.from("x"))).rejects.toThrow(
        /invalid avatar object name/,
      );
      await expect(storage.get(bad)).rejects.toThrow(
        /invalid avatar object name/,
      );
      await expect(storage.remove(bad)).rejects.toThrow(
        /invalid avatar object name/,
      );
      await expect(storage.open(bad)).rejects.toThrow(
        /invalid avatar object name/,
      );
    }
  });
});

describe("S3 storage specifics", () => {
  it("writes under avatars/ with the type and a year-long immutable cache", async () => {
    const storage = implementations.s3();
    await storage.put(NAME, Buffer.from("x"));
    const object = s3.objects.get(`test-avatars/avatars/${NAME}`);
    expect(object.type).toBe("image/webp");
    expect(object.cache).toBe("public, max-age=31536000, immutable");
    const put = s3.requests.findLast((r) => r.method === "PUT");
    expect(put.key).toBe(`avatars/${NAME}`);
  });
});

describe("S3 storage on an S3-compatible store (#391)", () => {
  it("reads under avatars/, with the ETag, path-style at the endpoint", async () => {
    const storage = implementations.s3();
    await storage.put(NAME, Buffer.from("abc"));
    const object = await storage.open(NAME);
    expect(object.etag).toBe('"etag-1"');
    expect(await text(object.body)).toBe("abc");
    const get = s3.requests.findLast((r) => r.method === "GET");
    expect(get.bucket).toBe("test-avatars");
    expect(get.key).toBe(`avatars/${NAME}`);
  });

  it("probes the bucket: a missing key is success, bad keys are not", async () => {
    await expect(implementations.s3().probe()).resolves.toBeUndefined();
    const probe = s3.requests.findLast((r) => r.method === "GET");
    expect(probe.key).toMatch(/^avatars\/\.check-config-[0-9a-f]{12}$/);
    const unsigned = createS3Storage({
      bucket: "test-avatars",
      region: "ca-central-1",
      endpoint: s3.endpoint,
      client: {
        send: async () => {
          throw Object.assign(new Error("bad key"), {
            name: "InvalidAccessKeyId",
          });
        },
      },
    });
    await expect(unsigned.probe()).rejects.toThrow(/bad key/);
  });
});

describe("createAvatarStorage", () => {
  it("picks S3 with a bucket, a directory with dir, else nothing", () => {
    expect(
      createAvatarStorage({ bucket: "b", region: "ca-central-1" }).kind,
    ).toBe("s3");
    expect(createAvatarStorage({ dir }).kind).toBe("local");
    expect(createAvatarStorage({})).toBeNull();
    expect(createAvatarStorage()).toBeNull();
  });
});
