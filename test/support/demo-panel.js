"use strict";

// The whole panel with made-up data, for working on the UI without a Cloudflare
// account and without touching the local config.json:
//
//   node test/support/demo-panel.js [port]        (default 8866)
//   npm run dev:client                            live-reloading UI on top of it
//
// Sign in with admin / ChangeMe123!. "staging-api" always fails to start, and
// an update of (the fake) cloudflared is available.

const fs = require("node:fs");
const path = require("node:path");
const { fakeCloudflared, startPanel } = require("./panel-server");
const { createReleaseServer } = require("./release-server");

const DELAYS = { FAKE_CFD_BIND_DELAY_MS: 700, FAKE_CFD_CONNECT_DELAY_MS: 900, FAKE_CFD_GRACE_MS: 600 };
const FAILURE = {
  FAKE_CFD_FAIL: "Provided Tunnel token is not valid.",
  FAKE_CFD_FAIL_ONLY: "33333333-3333-4333-8333-333333333333"
};

async function main() {
  const releases = await createReleaseServer({
    version: "2026.12.2",
    binary: fakeCloudflared({ ...DELAYS, ...FAILURE, FAKE_CFD_VERSION: "2026.12.2" }),
    seconds: 5
  });
  const panel = await startPanel({
    binary: fakeCloudflared({ ...DELAYS, ...FAILURE }),
    cloudflared: { autoStart: true },
    env: { CLOUDFLARED_PACKAGES_URL: releases.sources.packagesUrl, CLOUDFLARED_GITHUB_URL: releases.sources.githubUrl },
    port: Number(process.argv[2]) || 8866
  });
  const dist = path.resolve(__dirname, "../../dist");
  if (fs.existsSync(dist)) {
    fs.symlinkSync(dist, path.join(panel.dir, "dist"));
  }
  panel.process.stdout.pipe(process.stdout);
  panel.process.stderr.pipe(process.stderr);
  console.log(`Demo panel: ${panel.baseUrl} (admin / ChangeMe123!)`);

  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, async () => {
      await panel.close();
      process.exit(0);
    });
  }
}

main();
