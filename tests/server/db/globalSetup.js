// Vitest global setup for the Postgres tests. With TEST_DATABASE_URL set, it
// creates a template database once per run and applies every migration to
// it; each test file then clones it (see helpers.js), so files run in
// parallel without sharing rows. Without TEST_DATABASE_URL it does nothing
// and the Postgres tests skip.
import { createRequire } from "node:module";
import { adminClient, databaseUrl, RUN_PREFIX } from "./shared.js";

const require = createRequire(import.meta.url);
const { migrate } = require("../../../server/db/migrate.js");

export default async function setup({ provide }) {
  if (!process.env.TEST_DATABASE_URL) {
    if (process.env.REQUIRE_TEST_DATABASE) {
      // CI sets this so the Postgres tests can't silently stop running
      throw new Error(
        "REQUIRE_TEST_DATABASE is set but TEST_DATABASE_URL isn't",
      );
    }
    console.info(
      "Postgres tests skipped: set TEST_DATABASE_URL to run them " +
        "(docker compose up -d db; see tests/README.md).",
    );
    provide("pgTemplate", "");
    return undefined;
  }
  const template = `${RUN_PREFIX}_template`;
  const admin = await adminClient();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${template}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${template}"`);
  } finally {
    await admin.end();
  }
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: databaseUrl(template) });
  await client.connect();
  try {
    await migrate(client);
  } finally {
    await client.end();
  }
  provide("pgTemplate", template);

  return async function teardown() {
    const admin = await adminClient();
    try {
      // the template and any database a test file failed to drop
      const { rows } = await admin.query(
        "SELECT datname FROM pg_database WHERE datname LIKE $1",
        [`${RUN_PREFIX}\\_%`],
      );
      for (const { datname } of rows) {
        await admin.query(`DROP DATABASE IF EXISTS "${datname}" WITH (FORCE)`);
      }
    } finally {
      await admin.end();
    }
  };
}
