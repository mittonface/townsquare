// The migration runner (server/db/migrate.js) and the schema it creates.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterAll, afterEach, beforeEach, expect, it } from "vitest";
import { createTestDatabase, describeDb } from "./db/helpers.js";

const require = createRequire(import.meta.url);
const {
  migrate,
  readMigrations,
  MigrationError,
} = require("../../server/db/migrate.js");

describeDb("the migration runner", () => {
  let db;
  let dir;
  const dbs = [];
  beforeEach(async () => {
    db = await createTestDatabase({ migrated: false });
    dbs.push(db);
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "migrations-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  afterAll(async () => {
    await Promise.all(dbs.map((d) => d.drop()));
  });

  const write = (name, sql) => fs.writeFileSync(path.join(dir, name), sql);
  const tables = async () =>
    (
      await db.pool.query(
        `SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'public' ORDER BY table_name`,
      )
    ).rows.map((r) => r.table_name);

  it("applies migrations in order and records them", async () => {
    // 0002 depends on 0001; files are listed out of order on purpose
    write("0002_add_b.sql", "ALTER TABLE a ADD COLUMN b int;");
    write("0001_create_a.sql", "CREATE TABLE a (id int);");
    write("README.txt", "not a migration");
    expect(await migrate(db.pool, { dir })).toEqual({
      applied: ["0001_create_a.sql", "0002_add_b.sql"],
    });
    const { rows } = await db.pool.query(
      "SELECT version, name, length(checksum) AS len FROM schema_migrations ORDER BY version",
    );
    expect(rows).toEqual([
      { version: 1, name: "0001_create_a.sql", len: 64 },
      { version: 2, name: "0002_add_b.sql", len: 64 },
    ]);
    await db.pool.query("INSERT INTO a (id, b) VALUES (1, 2)");
  });

  it("is idempotent and applies only new migrations", async () => {
    write("0001_create_a.sql", "CREATE TABLE a (id int);");
    await migrate(db.pool, { dir });
    expect(await migrate(db.pool, { dir })).toEqual({ applied: [] });
    write("0002_create_c.sql", "CREATE TABLE c (id int);");
    expect(await migrate(db.pool, { dir })).toEqual({
      applied: ["0002_create_c.sql"],
    });
    expect(await tables()).toEqual(["a", "c", "schema_migrations"]);
  });

  it("refuses an edited migration", async () => {
    write("0001_create_a.sql", "CREATE TABLE a (id int);");
    await migrate(db.pool, { dir });
    write("0001_create_a.sql", "CREATE TABLE a (id bigint);");
    write("0002_create_c.sql", "CREATE TABLE c (id int);");
    await expect(migrate(db.pool, { dir })).rejects.toThrow(
      /0001_create_a\.sql was edited/,
    );
    // nothing after it ran
    expect(await tables()).toEqual(["a", "schema_migrations"]);
  });

  it("refuses when an applied migration's file is missing", async () => {
    write("0001_create_a.sql", "CREATE TABLE a (id int);");
    await migrate(db.pool, { dir });
    fs.rmSync(path.join(dir, "0001_create_a.sql"));
    await expect(migrate(db.pool, { dir })).rejects.toThrow(/missing/);
  });

  it("rolls back a failing migration and stops", async () => {
    write("0001_create_a.sql", "CREATE TABLE a (id int);");
    write("0002_broken.sql", "CREATE TABLE b (id int); SELECT nonsense;");
    write("0003_create_c.sql", "CREATE TABLE c (id int);");
    await expect(migrate(db.pool, { dir })).rejects.toBeInstanceOf(
      MigrationError,
    );
    expect(await tables()).toEqual(["a", "schema_migrations"]);
    const { rows } = await db.pool.query("SELECT name FROM schema_migrations");
    expect(rows).toEqual([{ name: "0001_create_a.sql" }]);
  });

  it("serialises concurrent runs", async () => {
    write("0001_create_a.sql", "CREATE TABLE a (id int);");
    const results = await Promise.all([
      migrate(db.pool, { dir }),
      migrate(db.pool, { dir }),
    ]);
    expect(results.flatMap((r) => r.applied)).toEqual(["0001_create_a.sql"]);
  });

  it("applies the real migrations to an empty database", async () => {
    const { applied } = await migrate(db.pool);
    expect(applied[0]).toBe("0001_initial_schema.sql");
    expect(await tables()).toEqual([
      "accounts",
      "auth_sessions",
      "ended_sessions",
      "game_ballots",
      "game_messages",
      "game_participants",
      "game_votes",
      "games",
      "known_devices",
      "live_sessions",
      "login_throttle",
      "password_reset_tokens",
      "schema_migrations",
    ]);
  });
});

it("refuses badly named or duplicate migration files", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "migrations-"));
  try {
    fs.writeFileSync(path.join(dir, "1_short.sql"), "");
    expect(() => readMigrations(dir)).toThrow(/NNNN_name\.sql/);
    fs.rmSync(path.join(dir, "1_short.sql"));
    fs.writeFileSync(path.join(dir, "0001_a.sql"), "");
    fs.writeFileSync(path.join(dir, "0001_b.sql"), "");
    expect(() => readMigrations(dir)).toThrow(/Two migrations/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
