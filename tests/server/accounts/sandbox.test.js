// @vitest-environment node
// GET /api/sandbox (#248): whether the signed-in account may host sandbox
// games (SANDBOX_ACCOUNTS). The app shows "Host a sandbox game" only then;
// the /v2 join checks the allow-list again.
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import { register, startAccountsServer } from "./helpers.js";

describeDb("GET /api/sandbox", () => {
  let db;
  let open;
  let closed;
  beforeAll(async () => {
    db = await createTestDatabase();
    open = await startAccountsServer(db, { server: { sandboxAccounts: "*" } });
    closed = await startAccountsServer(db);
  });
  afterAll(async () => {
    await open?.stop();
    await closed?.stop();
    await db?.drop();
  });

  it("needs a signed-in account", async () => {
    const res = await open.api("GET", "/api/sandbox");
    expect(res.status).toBe(401);
  });

  it("says whether the account is allow-listed", async () => {
    const { token } = await register(open);
    const answer = async (server) =>
      (await server.api("GET", "/api/sandbox", { cookie: token })).json;
    expect(await answer(open)).toEqual({ allowed: true });
    // nobody is allow-listed by default
    expect(await answer(closed)).toEqual({ allowed: false });
  });

  it("allows only the accounts listed", async () => {
    const listed = await register(open);
    const unlisted = await register(open);
    const server = await startAccountsServer(db, {
      server: { sandboxAccounts: [listed.account.id] },
    });
    try {
      const allowed = async ({ token }) =>
        (await server.api("GET", "/api/sandbox", { cookie: token })).json
          .allowed;
      expect(await allowed(listed)).toBe(true);
      expect(await allowed(unlisted)).toBe(false);
    } finally {
      await server.stop();
    }
  });
});
