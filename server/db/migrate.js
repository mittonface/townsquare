// A small forward-only migration runner (ADR 0002 section 1).
//
// Migrations are plain SQL files in server/migrations/, named
// NNNN_name.sql and applied in order of NNNN. Each is applied in its own
// transaction and recorded in schema_migrations with a SHA-256 checksum of
// its contents. The runner refuses to continue if an applied migration was
// edited or deleted: fix forward with a new migration instead.
//
// Run from the command line with DATABASE_URL set:
//   npm run migrate              (in the project root or server/)
// The server also runs it on start when DATABASE_URL is set.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const MIGRATIONS_DIR = path.join(__dirname, "..", "migrations");
const FILE_NAME = /^(\d{4})_([a-z0-9_]+)\.sql$/;
// any constant: serialises runners (several server tasks starting at once)
const LOCK_KEY = 4_206_002;

class MigrationError extends Error {
  constructor(message) {
    super(message);
    this.name = "MigrationError";
  }
}

/**
 * The migration files in `dir`, in order.
 * @returns {{version: number, name: string, sql: string, checksum: string}[]}
 */
function readMigrations(dir = MIGRATIONS_DIR) {
  const migrations = [];
  for (const file of fs.readdirSync(dir).sort()) {
    if (!file.endsWith(".sql")) continue;
    const match = FILE_NAME.exec(file);
    if (!match) {
      throw new MigrationError(
        `Migration file "${file}" must be named NNNN_name.sql`,
      );
    }
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    const version = Number(match[1]);
    if (migrations.some((m) => m.version === version)) {
      throw new MigrationError(`Two migrations are numbered ${match[1]}`);
    }
    migrations.push({
      version,
      name: file,
      sql,
      checksum: crypto.createHash("sha256").update(sql).digest("hex"),
    });
  }
  return migrations;
}

/**
 * The migrations still to apply, given the schema_migrations rows. Throws a
 * MigrationError if an applied migration's file is missing or was edited:
 * the runner refuses to continue then.
 * @param {{version: number, name: string, checksum: string}[]} migrations
 * @param {{version: number, name: string, checksum: string}[]} rows
 */
function compareApplied(migrations, rows) {
  const byVersion = new Map(migrations.map((m) => [m.version, m]));
  for (const row of rows) {
    const file = byVersion.get(row.version);
    if (!file) {
      throw new MigrationError(
        `Migration ${row.name} was applied but its file is missing`,
      );
    }
    if (file.checksum !== row.checksum) {
      throw new MigrationError(
        `Migration ${row.name} was edited after it was applied; ` +
          "add a new migration instead",
      );
    }
  }
  const done = new Set(rows.map((row) => row.version));
  return { pending: migrations.filter((m) => !done.has(m.version)) };
}

/**
 * Where the database is, without changing it (`--check-config`, #326): how
 * many migrations are applied and which are pending (the server applies
 * them on start). Throws a MigrationError as migrate() would.
 * @param {import("pg").Client | import("pg").Pool} db
 * @returns {Promise<{applied: number, pending: string[]}>}
 */
async function migrationStatus(db, { dir = MIGRATIONS_DIR } = {}) {
  const migrations = readMigrations(dir);
  const { rows: exists } = await db.query(
    "SELECT to_regclass('schema_migrations') IS NOT NULL AS present",
  );
  const { rows } = exists[0].present
    ? await db.query(
        "SELECT version, name, checksum FROM schema_migrations ORDER BY version",
      )
    : { rows: [] };
  const { pending } = compareApplied(migrations, rows);
  return { applied: rows.length, pending: pending.map((m) => m.name) };
}

/**
 * Apply every pending migration.
 *
 * @param {import("pg").Pool | import("pg").Client} db a pool (a client is
 *   checked out for the run) or a connected client
 * @param {object} [options]
 * @param {string} [options.dir] where the .sql files are
 * @param {{info: Function}} [options.logger]
 * @returns {Promise<{applied: string[]}>} the files applied by this run
 */
async function migrate(db, { dir = MIGRATIONS_DIR, logger } = {}) {
  const migrations = readMigrations(dir);
  const pooled = typeof db.totalCount === "number"; // a Pool, not a Client
  const client = pooled ? await db.connect() : db;
  const applied = [];
  try {
    // no statement timeout (db/index.js) for this run: waiting for another
    // task's migrations, and a migration itself, may take longer
    await client.query("SET statement_timeout = 0");
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version integer PRIMARY KEY,
          name text NOT NULL,
          checksum text NOT NULL,
          applied_at timestamptz NOT NULL DEFAULT now()
        )`);
      const { rows } = await client.query(
        "SELECT version, name, checksum FROM schema_migrations ORDER BY version",
      );
      const { pending } = compareApplied(migrations, rows);
      for (const migration of pending) {
        await client.query("BEGIN");
        try {
          await client.query(migration.sql);
          await client.query(
            "INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)",
            [migration.version, migration.name, migration.checksum],
          );
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK");
          throw new MigrationError(
            `Migration ${migration.name} failed: ${error.message}`,
          );
        }
        applied.push(migration.name);
        logger?.info("migration applied", { migration: migration.name });
      }
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]);
    }
  } finally {
    // back to the connection's own limit before the pool reuses it
    await client.query("RESET statement_timeout").catch(() => {});
    if (pooled) client.release();
  }
  return { applied };
}

module.exports = {
  migrate,
  migrationStatus,
  readMigrations,
  MigrationError,
  MIGRATIONS_DIR,
};

if (require.main === module) {
  const { Client } = require("pg");
  const { createLogger } = require("../logger");
  const logger = createLogger({ level: process.env.LOG_LEVEL || "info" });
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    logger.error("DATABASE_URL is not set");
    process.exit(1);
  }
  const client = new Client({ connectionString });
  client
    .connect()
    .then(() => migrate(client, { logger }))
    .then(({ applied }) => {
      logger.info("migrations done", { applied: applied.length });
      return client.end();
    })
    .catch((error) => {
      logger.error("migration failed", { error });
      process.exitCode = 1;
      return client.end().catch(() => {});
    });
}
