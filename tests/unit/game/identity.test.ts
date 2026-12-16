import { describe, expect, it } from "vitest";
import serverIdentity from "../../../server/identity.js";
import {
  ID_KEY,
  SECRET_KEY,
  createIdentity,
  fromBase64Url,
  loadIdentity,
  memberIdFromSecret,
  toBase64Url,
} from "@/game/identity";
import { memoryStorage } from "../../helpers/game.ts";

describe("identity", () => {
  it("round-trips base64url", () => {
    const bytes = Uint8Array.from({ length: 33 }, (_, i) => i * 7);
    expect(fromBase64Url(toBase64Url(bytes))).toEqual(bytes);
    expect(toBase64Url(new Uint8Array([251, 255]))).toBe("-_8");
  });

  it("makes ids the server accepts", async () => {
    const { id, secret } = await createIdentity();
    expect(id).toMatch(/^__s_[A-Za-z0-9_-]{43}$/);
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(id).toBe(serverIdentity.memberIdFromSecret(secret));
    expect(serverIdentity.verifyMember(id, secret)).toBe(true);
  });

  it("creates and saves an identity on first use, then reuses it", async () => {
    const storage = memoryStorage();
    const first = await loadIdentity(storage);
    expect(storage.data.get(ID_KEY)).toBe(first.id);
    expect(storage.data.get(SECRET_KEY)).toBe(first.secret);
    expect(await loadIdentity(storage)).toEqual(first);
  });

  it("reuses the old relay's playerId / playerSecret", async () => {
    const old = await createIdentity();
    const storage = memoryStorage({
      [ID_KEY]: old.id,
      [SECRET_KEY]: old.secret,
    });
    expect(await loadIdentity(storage)).toEqual(old);
  });

  it.each([
    ["an id without its secret", { [ID_KEY]: "__s_" + "x".repeat(43) }],
    ["a pre-secret player id", { [ID_KEY]: "abc", [SECRET_KEY]: "abc" }],
    [
      "a mismatched pair",
      { [ID_KEY]: "__s_" + "x".repeat(43), [SECRET_KEY]: "abc" },
    ],
  ])("replaces %s", async (_, saved) => {
    const storage = memoryStorage(saved);
    const identity = await loadIdentity(storage);
    expect(await memberIdFromSecret(identity.secret)).toBe(identity.id);
    expect(storage.data.get(ID_KEY)).toBe(identity.id);
  });

  it("works without storage", async () => {
    const identity = await loadIdentity(null);
    expect(serverIdentity.verifyMember(identity.id, identity.secret)).toBe(
      true,
    );
  });
});
