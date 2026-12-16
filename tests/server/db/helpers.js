// Per-file Postgres databases for tests. globalSetup.js migrates a template
// database once per run; createTestDatabase() clones it with
// CREATE DATABASE ... TEMPLATE, which is fast and gives every test file its
// own rows, so files run in parallel safely.
//
// Postgres tests use describeDb, which skips them (with the reason in the
// name) when TEST_DATABASE_URL isn't set.
import crypto from "node:crypto";
import { describe, inject } from "vitest";
import pg from "pg";
import { adminClient, databaseUrl } from "./shared.js";

const template = inject("pgTemplate");

export const hasDatabase = Boolean(template);

/** `describe` for Postgres tests: skipped without TEST_DATABASE_URL. */
export function describeDb(name, fn) {
  return hasDatabase
    ? describe(name, fn)
    : describe.skip(`${name} (skipped: TEST_DATABASE_URL is not set)`, fn);
}

/**
 * A new database: a copy of the migrated template, or empty with
 * `{ migrated: false }`. Returns { name, url, pool, drop }; `pool` is
 * created on first use and closed by drop().
 */
export async function createTestDatabase({ migrated = true } = {}) {
  const prefix = template.replace(/_template$/, "");
  const name = `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
  const admin = await adminClient();
  try {
    const sql = migrated
      ? `CREATE DATABASE "${name}" TEMPLATE "${template}"`
      : `CREATE DATABASE "${name}"`;
    for (let attempt = 0; ; attempt++) {
      try {
        await admin.query(sql);
        break;
      } catch (error) {
        // 55006: the template is busy (another file cloning it right now)
        if (error.code !== "55006" || attempt >= 20) throw error;
        await new Promise((resolve) => setTimeout(resolve, 50 + attempt * 25));
      }
    }
  } finally {
    await admin.end();
  }

  const url = databaseUrl(name);
  let pool;
  return {
    name,
    url,
    get pool() {
      pool ??= new pg.Pool({ connectionString: url, max: 4 });
      return pool;
    },
    async drop() {
      await pool?.end();
      const admin = await adminClient();
      try {
        await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      } finally {
        await admin.end();
      }
    },
  };
}
