// Run after building with APP_ENV=local; never contacts a real database.
// Count any attempted database connection during real public HTTP renders,
// then prove the manual/deploy readiness check detects the same outage.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout } from "node:timers/promises";

const db = createServer((socket) => {
  connections++;
  socket.destroy();
});
let connections = 0;
db.listen(0, "127.0.0.1");
await once(db, "listening");
const dbPort = db.address().port;
const portReservation = createServer().listen(0, "127.0.0.1");
await once(portReservation, "listening");
const port = portReservation.address().port;
await new Promise((resolve) => portReservation.close(resolve));

const origin = `http://127.0.0.1:${port}`;
const deadDatabase = `postgres://foa_app:synthetic@127.0.0.1:${dbPort}/foa_dev`;
const child = spawn(
  process.execPath,
  [
    "node_modules/next/dist/bin/next",
    "start",
    "-H",
    "127.0.0.1",
    "-p",
    String(port),
  ],
  {
    env: {
      ...process.env,
      APP_ENV: "local",
      APP_URL: origin,
      DATABASE_URL: deadDatabase,
      DIRECT_URL: deadDatabase,
      WORKER_DATABASE_URL: deadDatabase,
      NEXT_PUBLIC_SENTRY_DSN: "",
      SENTRY_DSN: "",
      VERCEL: "",
    },
    stdio: "inherit",
  }
);
try {
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (child.exitCode !== null) throw new Error("built Next app exited");
    try {
      const response = await fetch(origin + "/verify", {
        signal: AbortSignal.timeout(2000),
        redirect: "manual",
      });
      assert.equal(response.status, 200);
      await response.text();
      ready = true;
      break;
    } catch (error) {
      if (error.code === "ERR_ASSERTION") throw error;
      await setTimeout(500);
    }
  }
  assert(ready, "Next app did not start");
  // Exact route, real proxy and shared chrome, both with and without cookies.
  for (const cookie of [
    "",
    "foa.session_token=synthetic.invalid",
    "foa.session_token=synthetic.invalid",
    "",
  ]) {
    const response = await fetch(origin + "/verify", {
      headers: { cookie },
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 200);
    assert.match(
      response.headers.get("content-security-policy") ?? "",
      /nonce-/
    );
    const body = await response.text();
    assert.match(body, /<form[^>]+action="\/verify\/lookup"/);
    assert.match(body, /data-site-header/);
    assert.match(body, /<footer/);
    assert(!body.includes("/stats/script.js"));
  }
  assert.equal(connections, 0, "/verify tried to connect to Postgres");
  const health = await fetch(origin + "/api/health", {
    signal: AbortSignal.timeout(30000),
  });
  assert.equal(health.status, 503, "DB readiness should reject the outage");
  assert.equal((await health.json()).db.ok, false);
  assert(connections > 0, "readiness did not attempt the database");
  console.log("DB-free /verify and DB-backed /api/health outage smoke passed");
} finally {
  if (child.exitCode === null) {
    child.kill("SIGTERM");
    await once(child, "exit");
  }
  await new Promise((resolve) => db.close(resolve));
}
