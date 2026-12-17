// @vitest-environment node
// Every counter the hub (server/v2.js and server/hub/) calls is one the
// server defines (#160): calls are `count.x?.()` so tests can pass a few,
// which hid chatFailed, voiceRemoveFailed and voiceCameraFailed never
// reaching a metric.
import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const read = (file) =>
  fs.readFileSync(path.join(__dirname, "../../server", file), "utf8");

it("the server defines every counter the hub calls", () => {
  const hub = [
    "v2.js",
    ...fs
      .readdirSync(path.join(__dirname, "../../server/hub"))
      .map((file) => `hub/${file}`),
  ];
  const called = new Set(
    hub.flatMap((file) =>
      [...read(file).matchAll(/\bcount\.(\w+)(?:\?\.)?\(/g)].map((m) => m[1]),
    ),
  );
  expect(called.size).toBeGreaterThan(5);
  const server = read("server.js");
  const block = server.slice(server.indexOf("    count: {"));
  const defined = new Set(
    [
      ...block.slice(0, block.indexOf("\n    },")).matchAll(/^\s+(\w+): /gm),
    ].map((m) => m[1]),
  );
  expect([...called].filter((name) => !defined.has(name))).toEqual([]);
});
