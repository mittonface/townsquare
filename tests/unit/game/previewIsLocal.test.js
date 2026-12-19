// The setup's preview (#308) can't publish anything: src/game/voice/preview.ts
// never imports livekit-client nor reaches the voice client or a room, so
// whatever it captures stays on this page.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file) =>
  readFileSync(resolve(__dirname, "../../../src/game/voice", file), "utf8");

describe("the private preview (#308)", () => {
  it("never imports livekit-client or touches a room", () => {
    const source = read("preview.ts");
    const imports = [...source.matchAll(/from\s+["']([^"']+)["']/g)].map(
      (m) => m[1],
    );
    expect(imports.sort()).toEqual([
      "./audioSettings.ts",
      "./devices.ts",
      "vue",
    ]);
    expect(source).not.toMatch(/import\(/);
    expect(source).not.toMatch(/publishTrack|voiceClient/);
  });

  it("nor do the modules it imports", () => {
    for (const file of ["devices.ts", "audioSettings.ts"]) {
      const source = read(file);
      expect(source).not.toMatch(/from\s+["']livekit-client["']/);
      expect(source).not.toMatch(/import\(/);
    }
  });
});
