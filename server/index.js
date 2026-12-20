// Entry point: read the configuration from environment variables, start the
// server, and shut it down gracefully on SIGTERM / SIGINT.
// See README.md for the variables and their defaults.
//
//   node index.js --check-config
//
// checks the configuration and what it connects to instead, and exits
// (checkConfig.js, #326): 0 when the server would start and work, 1 if not.
const { createServer } = require("./server");
const { loadConfig, startupSummary } = require("./config");
const { installCrashHandlers } = require("./crashHandlers");

async function main() {
  const config = loadConfig(process.env);
  const { logger } = config;
  // log anything nothing else caught before the process goes (#154)
  installCrashHandlers({ logger });
  // how it is set up: TLS mode, static app, origins, features (#320, #323,
  // #326), and the settings that are likely mistakes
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

if (process.argv.includes("--check-config")) {
  require("./checkConfig")
    .runCheckConfig()
    .then(
      (code) => process.exit(code),
      (error) => {
        console.error(`--check-config failed: ${error.stack}`);
        process.exit(1);
      },
    );
} else {
  main().catch((error) => {
    console.error(
      JSON.stringify({
        time: new Date().toISOString(),
        level: "error",
        msg: "failed to start",
        error: {
          name: error.name,
          message: error.message,
          // every setting to fix (config.js), not only the first
          ...(error.problems && { problems: error.problems }),
        },
        hint: "node index.js --check-config checks every setting and connection",
      }),
    );
    process.exit(1);
  });
}
