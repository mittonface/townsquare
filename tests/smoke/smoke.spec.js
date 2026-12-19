// Post-deploy smoke tests: is this deployment (SMOKE_BASE_URL) working?
// See tests/smoke/README.md.
const crypto = require("crypto");
const WebSocket = require("ws");
const { test, expect } = require("@playwright/test");
const {
  baseOrigin,
  isLocal,
  randomSessionId,
  registerAccount,
  deleteAccount,
  expectConnected,
  hostSession,
} = require("./helpers");

const BASE_URL = process.env.SMOKE_BASE_URL;
const ORIGIN = baseOrigin(BASE_URL);
const LOCAL = isLocal(BASE_URL);

/** GET `path` on the deployment, with a plain HTTP client (no browser). */
async function get(request, path, headers = {}) {
  return request.get(`${ORIGIN}${path}`, { headers, maxRedirects: 0 });
}

/** The inline <script> bodies of an HTML page (the ones CSP must allow). */
function inlineScripts(html) {
  // A plain scan, not a regex: tag names are case-insensitive in HTML.
  const bodies = [];
  const lower = html.toLowerCase();
  let at = 0;
  for (;;) {
    const open = lower.indexOf("<script>", at);
    if (open === -1) return bodies;
    const start = open + "<script>".length;
    const close = lower.indexOf("</script", start);
    if (close === -1) return bodies;
    bodies.push(html.slice(start, close));
    at = close + 1;
  }
}

function sha256(text) {
  return `'sha256-${crypto.createHash("sha256").update(text).digest("base64")}'`;
}

test.describe("the deployment", () => {
  test("the API is up: signed out, /api/me answers 401 as JSON", async ({
    request,
  }) => {
    const res = await get(request, "/api/me");
    expect(res.status()).toBe(401);
    expect(res.headers()["content-type"]).toMatch(/application\/json/);
  });

  test("GET /healthz", async ({ request }, testInfo) => {
    const res = await get(request, "/healthz");
    const type = res.headers()["content-type"] || "";
    if (/text\/html/.test(type)) {
      // CloudFront sends only /api/* and /v2/* to the server; anything else
      // is the app's SPA fallback (infra/site/spa-rewrite.js). The ALB's own
      // health check is the only caller of the server's /healthz.
      testInfo.annotations.push({
        type: "note",
        description:
          "/healthz is not routed to the server here (SPA fallback); liveness is checked through /api/me instead",
      });
      return;
    }
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  test("/metrics is not readable without the token", async ({ request }) => {
    for (const headers of [{}, { Authorization: "Bearer not-the-token" }]) {
      const res = await get(request, "/metrics", headers);
      const body = await res.text();
      // 401/404 from the server, or the app's HTML fallback: never metrics
      expect(body).not.toMatch(/^# (HELP|TYPE) /m);
      expect(res.headers()["content-type"] || "").not.toMatch(
        /version=0\.0\.4/,
      );
    }
  });

  test("security headers", async ({ request }) => {
    test.skip(
      LOCAL,
      "HSTS, CSP and the rest are added by CloudFront (infra/site/cdn.tf), not by a local stack",
    );
    // the app and the API get the same response headers policy
    for (const path of ["/", "/api/me"]) {
      const h = (await get(request, path)).headers();
      const where = `on ${path}`;
      expect(h["strict-transport-security"], where).toMatch(
        /max-age=63072000;\s*includeSubDomains/i,
      );
      expect(h["x-content-type-options"], where).toBe("nosniff");
      expect(h["x-frame-options"], where).toBe("DENY");
      expect(h["referrer-policy"], where).toBe(
        "strict-origin-when-cross-origin",
      );
      // this origin only (with voice), or nobody: never another site
      expect(h["permissions-policy"], where).toMatch(
        /\bmicrophone=\((self)?\)(,|$)/,
      );
      expect(h["permissions-policy"], where).toMatch(
        /\bcamera=\((self)?\)(,|$)/,
      );
      expect(h["cross-origin-opener-policy"], where).toBe("same-origin");
      const csp = h["content-security-policy"];
      for (const directive of [
        "default-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "frame-ancestors 'none'",
        "form-action 'self'",
        "upgrade-insecure-requests",
      ]) {
        expect(csp, where).toContain(directive);
      }
    }
  });

  test("the CSP allows exactly the page's inline scripts", async ({
    request,
  }) => {
    test.skip(LOCAL, "the CSP is added by CloudFront (infra/site/cdn.tf)");
    const res = await get(request, "/");
    const csp = res.headers()["content-security-policy"];
    const scriptSrc = csp
      .split(";")
      .map((d) => d.trim())
      .find((d) => d.startsWith("script-src "));
    expect(scriptSrc).toBeTruthy();
    const scripts = inlineScripts(await res.text());
    for (const script of scripts) {
      expect(
        scriptSrc,
        "an inline script's hash is missing from the CSP: apply infra/ again (infra/README.md)",
      ).toContain(sha256(script));
    }
  });

  test("the page loads with no CSP violations", async ({ page }) => {
    const problems = [];
    // violations the browser reports to the page, including ones that never
    // reach the console
    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener("securitypolicyviolation", (e) =>
        window.__cspViolations.push(
          `${e.violatedDirective} blocked ${e.blockedURI || "inline"}`,
        ),
      );
    });
    page.on("console", (message) => {
      if (
        /content security policy|refused to (load|execute|connect)/i.test(
          message.text(),
        )
      ) {
        problems.push(`console: ${message.text()}`);
      }
    });
    page.on("pageerror", (error) =>
      problems.push(`pageerror: ${error.message}`),
    );
    const requested = [];
    page.on("request", (request) => requested.push(request.url()));

    await page.goto("/");
    await expect(page.locator("#app")).toBeVisible();
    await page.waitForLoadState("networkidle");
    // no third-party analytics (fonts from Google are fine: the CSP allows them)
    expect(
      requested.filter((u) =>
        /googletagmanager\.|google-analytics\.|analytics\.google\.|doubleclick\./i.test(
          u,
        ),
      ),
    ).toEqual([]);
    problems.push(...(await page.evaluate(() => window.__cspViolations)));
    expect(problems).toEqual([]);
  });
});

// One storyteller hosts a live game and one player joins it. Both accounts
// are registered for this run and deleted at the end, whatever happens.
test.describe.serial("a live game", () => {
  /** @type {{context: import('@playwright/test').BrowserContext, account: any}[]} */
  const people = [];

  async function newPerson(browser, displayName) {
    const context = await browser.newContext({
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const person = { context, account: null };
    people.push(person); // before registering: cleanup closes the context
    person.account = await registerAccount(context, BASE_URL, displayName);
    person.page = await context.newPage();
    return person;
  }

  test.afterAll(async () => {
    const failures = [];
    for (const { context, account } of people) {
      if (account) {
        const failure = await deleteAccount(context, BASE_URL, account);
        if (failure) failures.push(`${account.email}: ${failure}`);
        else {
          // the account's session died with it
          const me = await context.request.get(`${ORIGIN}/api/me`);
          if (me.status() !== 401)
            failures.push(`${account.email}: still signed in`);
        }
      }
      await context.close();
    }
    // report, rather than leave accounts behind silently
    expect(failures, "accounts that could not be deleted").toEqual([]);
  });

  test("a storyteller hosts and a player joins by the share link", async ({
    browser,
  }) => {
    const st = await newPerson(browser, "SmokeST");
    const player = await newPerson(browser, "SmokePlayer");
    const sessionId = randomSessionId();

    await st.page.goto("/");
    await expect(st.page.locator("#app")).toBeVisible();
    const link = await hostSession(st.page, sessionId);
    expect(link.startsWith(ORIGIN)).toBe(true);

    await player.page.goto(link);
    await expect(player.page.locator("#app")).toBeVisible();
    await expectConnected(player.page, { storyteller: false });
    await expectConnected(st.page, { storyteller: true });

    // a socket from another site's page, with this signed-in account's
    // cookie, is refused: only the Origin differs from the one that works
    const cookie = (await st.context.cookies(ORIGIN))
      .map((c) => `${c.name}=${c.value}`)
      .join("; ");
    const url = `${ORIGIN.replace(/^http/, "ws")}/v2/${sessionId}`;
    const attempt = (origin) =>
      new Promise((resolve) => {
        const ws = new WebSocket(url, {
          headers: { Origin: origin, Cookie: cookie },
        });
        ws.on("open", () => {
          ws.close();
          resolve("open");
        });
        ws.on("unexpected-response", (_req, res) => {
          resolve(`HTTP ${res.statusCode}`);
          ws.terminate();
        });
        ws.on("error", (error) => resolve(`error: ${error.message}`));
      });
    expect(await attempt(ORIGIN), "the app's own Origin connects").toBe("open");
    expect(
      await attempt("https://evil.example"),
      "a foreign Origin is refused",
    ).toMatch(/^HTTP 4\d\d$/);
  });
});
