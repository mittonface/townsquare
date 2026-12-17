// The server's Postgres pool (server/db/index.js) gives up instead of
// hanging (#157): on a connection it can't get, and on a statement that runs
// too long. Migrations lift the statement limit for their own run only.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestDatabase, describeDb } from "./db/helpers.js";

const require = createRequire(import.meta.url);
const { createPool } = require("../../server/db/index.js");
const { migrate } = require("../../server/db/migrate.js");

describeDb("the database pool", () => {
  let db;
  const pools = [];
  const pool = (options) => {
    const p = createPool(db.url, options);
    pools.push(p);
    return p;
  };
  beforeAll(async () => {
    db = await createTestDatabase({ migrated: false });
  });
  afterAll(async () => {
    await Promise.all(pools.map((p) => p.end()));
    await db?.drop();
  });

  it("fails a statement that runs past the limit", async () => {
    const p = pool({ statementTimeout: 100 });
    await expect(p.query("SELECT pg_sleep(2)")).rejects.toMatchObject({
      code: "57014", // query_canceled
    });
    // the connection is still good
    expect((await p.query("SELECT 1 AS one")).rows[0].one).toBe(1);
  });

  it("fails a query that can't get a connection in time", async () => {
    const p = pool({ max: 1, connectionTimeout: 100 });
    const held = await p.connect();
    try {
      await expect(p.query("SELECT 1")).rejects.toThrow(/timeout/i);
    } finally {
      held.release();
    }
  });

  it("migrations run without the limit, and leave it in place", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "migrations-"));
    try {
      fs.writeFileSync(
        path.join(dir, "0001_slow.sql"),
        "SELECT pg_sleep(0.3); CREATE TABLE slow (id integer);",
      );
      const p = pool({ max: 1, statementTimeout: 100 });
      await migrate(p, { dir });
      const { rows } = await p.query("SHOW statement_timeout");
      expect(rows[0].statement_timeout).toBe("100ms");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
