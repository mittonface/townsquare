// Shared by the global setup and the per-file helpers.
import pg from "pg";

/** Prefix of every database this test run creates. */
export const RUN_PREFIX = `ts_test_${process.pid}`;

/** TEST_DATABASE_URL with the database name replaced. */
export function databaseUrl(database) {
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.pathname = `/${database}`;
  return url.toString();
}

/** A connected client to the maintenance database in TEST_DATABASE_URL. */
export async function adminClient() {
  const client = new pg.Client({
    connectionString: process.env.TEST_DATABASE_URL,
  });
  await client.connect();
  return client;
}
