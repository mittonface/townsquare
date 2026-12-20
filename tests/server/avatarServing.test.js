// @vitest-environment node
// GET /avatars/<name> streamed from S3 (#391): self-hosters with an S3 (or
// S3-compatible) bucket get their avatars from the game server, as
// production gets them from CloudFront. The S3 client is a mock, so the
// tests see every key the server asks for: only `avatars/<content-hashed
// name>`, never anything a request path could steer elsewhere.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Readable } from "node:stream";
import { createRequire } from "node:module";
import { startServer } from "./helpers.js";
import { request } from "./accounts/helpers.js";

const require = createRequire(import.meta.url);
const { createS3Storage } = require("../../server/accounts/avatarStorage.js");

const KEY = "0123456789abcdef".repeat(2);
const NAME = `${KEY}.webp`;
const STILL = `${KEY}-still.webp`;
const IMAGE = Buffer.from("RIFF....WEBPVP8 fake image bytes");

/** An S3 client stand-in: objects by key, and every command it was sent. */
function mockS3() {
  const objects = new Map();
  const sent = [];
  let failWith = null;
  const missing = (status) =>
    Object.assign(new Error("missing"), {
      name: status === 404 ? "NoSuchKey" : "AccessDenied",
      $metadata: { httpStatusCode: status },
    });
  return {
    objects,
    sent,
    fail(error) {
      failWith = error;
    },
    async send(command) {
      const name = command.constructor.name;
      sent.push({ name, input: command.input });
      if (failWith) throw failWith;
      expect(command.input.Bucket).toBe("avatars-bucket");
      const object = objects.get(command.input.Key);
      // without s3:ListBucket, a missing key is 403
      if (!object) throw missing(403);
      const meta = {
        ContentLength: object.body.length,
        ContentType: object.type,
        ETag: '"abc123"',
        LastModified: new Date("2026-12-01T00:00:00Z"),
      };
      if (name === "HeadObjectCommand") return meta;
      if (name === "GetObjectCommand") {
        return {
          ...meta,
          Body: object.stream?.() ?? Readable.from([object.body]),
        };
      }
      throw new Error(`unexpected ${name}`);
    },
  };
}

describe("serving /avatars/ from S3 (#391)", () => {
  let s3;
  let server;
  beforeAll(async () => {
    s3 = mockS3();
    server = await startServer({
      avatarStorage: createS3Storage({ bucket: "avatars-bucket", client: s3 }),
    });
  });
  afterAll(async () => {
    await server?.stop();
  });
  beforeEach(() => {
    s3.objects.clear();
    s3.sent.length = 0;
    s3.fail(null);
  });

  const get = (path, init) => fetch(`${server.httpUrl}${path}`, init);

  it("streams the object with its type, length, validators and a year-long immutable cache", async () => {
    // whatever type the store holds, the server says WebP
    s3.objects.set(`avatars/${NAME}`, { body: IMAGE, type: "text/html" });
    const res = await get(`/avatars/${NAME}`);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(IMAGE);
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("content-length")).toBe(String(IMAGE.length));
    expect(res.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toBe(
      "default-src 'none'",
    );
    expect(res.headers.get("etag")).toBe('"abc123"');
    expect(res.headers.get("last-modified")).toBe(
      "Tue, 01 Dec 2026 00:00:00 GMT",
    );
    expect(s3.sent).toEqual([
      {
        name: "GetObjectCommand",
        input: { Bucket: "avatars-bucket", Key: `avatars/${NAME}` },
      },
    ]);
  });

  it("serves the still too", async () => {
    s3.objects.set(`avatars/${STILL}`, { body: IMAGE, type: "image/webp" });
    const res = await get(`/avatars/${STILL}`);
    expect(res.status).toBe(200);
    expect(s3.sent[0].input.Key).toBe(`avatars/${STILL}`);
  });

  it("answers HEAD from the object's metadata, without reading it", async () => {
    s3.objects.set(`avatars/${NAME}`, { body: IMAGE, type: "image/webp" });
    const res = await get(`/avatars/${NAME}`, { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-length")).toBe(String(IMAGE.length));
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(s3.sent.map((c) => c.name)).toEqual(["HeadObjectCommand"]);
  });

  it("answers 404 for a missing object (403 or 404 from S3)", async () => {
    const res = await get(`/avatars/${NAME}`);
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBeNull();
    s3.fail(
      Object.assign(new Error("gone"), {
        name: "NoSuchKey",
        $metadata: { httpStatusCode: 404 },
      }),
    );
    expect((await get(`/avatars/${NAME}`)).status).toBe(404);
    expect((await get(`/avatars/${NAME}`, { method: "HEAD" })).status).toBe(
      404,
    );
  });

  it("never asks S3 for anything but a content-hashed name under avatars/", async () => {
    for (const bad of [
      "/avatars/",
      "/avatars/../package.json",
      "/avatars/..%2fpackage.json",
      "/avatars/%2e%2e%2fpackage.json",
      `/avatars/..%2f..%2favatars%2f${NAME}`,
      `/avatars/%2e%2e/${NAME}`,
      `/avatars/sub/${NAME}`,
      `/avatars/sub%2f${NAME}`,
      `/avatars/${KEY.toUpperCase()}.webp`,
      `/avatars/${KEY}.png`,
      `/avatars/${KEY}.webp.html`,
      `/avatars/${KEY}`,
      `/avatars/${NAME}%00`,
      `/avatars/x.webp`,
      `/avatars//${NAME}`,
    ]) {
      const res = await request(server.port, "GET", bad);
      // `..` that URL parsing resolves leaves /avatars/: a plain 404 too
      expect(res.status, bad).toBe(404);
    }
    expect(s3.sent).toEqual([]);
  });

  it("is read-only", async () => {
    const res = await request(server.port, "PUT", `/avatars/${NAME}`);
    expect(res.status).toBe(405);
    expect(
      (await request(server.port, "DELETE", `/avatars/${NAME}`)).status,
    ).toBe(405);
    expect(s3.sent).toEqual([]);
  });

  it("answers 500 when S3 fails, and logs nothing secret to the client", async () => {
    s3.fail(
      Object.assign(new Error("connect ECONNREFUSED"), {
        name: "Error",
        $metadata: { httpStatusCode: undefined },
      }),
    );
    const res = await get(`/avatars/${NAME}`);
    expect(res.status).toBe(500);
    expect(await res.text()).toBe("");
  });

  it("drops the response if the stream fails part-way", async () => {
    s3.objects.set(`avatars/${NAME}`, {
      body: IMAGE,
      type: "image/webp",
      stream: () =>
        new Readable({
          read() {
            this.push(IMAGE.subarray(0, 4));
            this.destroy(new Error("socket hang up"));
          },
        }),
    });
    await expect(
      get(`/avatars/${NAME}`).then((res) => res.arrayBuffer()),
    ).rejects.toThrow();
  });
});

describe("without avatar storage", () => {
  it("answers 404 at /avatars/", async () => {
    const server = await startServer({});
    try {
      expect(
        (await request(server.port, "GET", `/avatars/${NAME}`)).status,
      ).toBe(404);
    } finally {
      await server.stop();
    }
  });
});
