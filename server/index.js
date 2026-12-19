// Entry point: read the configuration from environment variables, start the
// server, and shut it down gracefully on SIGTERM / SIGINT.
// See README.md for the variables and their defaults.
const { createServer } = require("./server");
const { loadConfig, startupSummary } = require("./config");
const { installCrashHandlers } = require("./crashHandlers");

async function main() {
  const config = loadConfig(process.env);
  const { logger } = config;
  // log anything nothing else caught before the process goes (#154)
  installCrashHandlers({ logger });
  // how it is set up: TLS mode, static app, origins (#320, #323)
  const { summary, warnings } = startupSummary(config, process.env);
  logger.info("configuration", summary);
  for (const warning of warnings) logger.warn(warning);
  const server = await createServer(config);
  logger.info("listening", { port: server.port, tls: config.tlsMode });

  const shutdown = (signal) => {
    logger.info("shutting down", { signal });
    server.close().then(() => process.exit(0));
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

main().catch((error) => {
  console.error(
    JSON.stringify({
      time: new Date().toISOString(),
      level: "error",
      msg: "failed to start",
      error: { name: error.name, message: error.message },
    }),
  );
  process.exit(1);
});
