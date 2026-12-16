// Entry point: read the configuration from environment variables, start the
// server, and shut it down gracefully on SIGTERM / SIGINT.
// See README.md for the variables and their defaults.
const { createServer } = require("./server");
const { loadConfig } = require("./config");

async function main() {
  const server = await createServer(loadConfig(process.env));
  console.log(`server listening on port ${server.port}`);

  const shutdown = (signal) => {
    console.log(`${signal} received, shutting down`);
    server.close().then(() => process.exit(0));
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

main().catch((error) => {
  console.error("server failed to start", error);
  process.exit(1);
});
