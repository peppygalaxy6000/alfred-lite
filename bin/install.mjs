#!/usr/bin/env node
// Puts your own Alfred on your own Cloudflare account (free plan is enough) and connects this computer to it.
//   node bin/install.mjs [--timezone America/New_York]
// Safe to run again: it reuses the database, codes and settings already made.
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG_DIR = join(homedir(), ".config", "alfred-lite");
const CONFIG = join(CONFIG_DIR, "config.json");
const flag = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const step = (t) => console.log(`\n▸ ${t}`);
const run = (args, opts = {}) => execFileSync("npx", ["wrangler", ...args], { cwd: ROOT, encoding: "utf8", stdio: ["pipe", "pipe", "inherit"], ...opts });

if (Number(process.versions.node.split(".")[0]) < 22) {
  console.error("Alfred needs Node 22 or newer (https://nodejs.org).");
  process.exit(1);
}

step("Installing packages");
if (!existsSync(join(ROOT, "node_modules", "wrangler"))) execFileSync("npm", ["install"], { cwd: ROOT, stdio: "inherit" });

step("Cloudflare sign-in");
const who = spawnSync("npx", ["wrangler", "whoami"], { cwd: ROOT, encoding: "utf8" });
if (!/associated with the email|You are logged in/i.test(`${who.stdout}${who.stderr}`)) {
  console.log("A browser window opens: sign in to Cloudflare (or make a free account) and allow wrangler.");
  execFileSync("npx", ["wrangler", "login"], { cwd: ROOT, stdio: "inherit" });
}

step("Database");
let dbId;
const list = JSON.parse(run(["d1", "list", "--json"]));
dbId = list.find((d) => d.name === "alfred-lite")?.uuid;
if (!dbId) {
  const out = run(["d1", "create", "alfred-lite"]);
  dbId = /database_id\s*=\s*"([0-9a-f-]+)"/.exec(out)?.[1] ?? /"database_id":\s*"([0-9a-f-]+)"/.exec(out)?.[1];
  if (!dbId) {
    console.error(out);
    throw new Error("couldn't read the new database id");
  }
}
console.log(`  alfred-lite (${dbId})`);

const tz = flag("timezone") ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
const toml = readFileSync(join(ROOT, "wrangler.toml.example"), "utf8").replace("REPLACE_ME", dbId).replace(/TIMEZONE = ".*"/, `TIMEZONE = "${tz}"`);
writeFileSync(join(ROOT, "wrangler.toml"), toml);
console.log(`  time zone: ${tz}`);

step("Tables");
execFileSync("npx", ["wrangler", "d1", "migrations", "apply", "alfred-lite", "--remote"], { cwd: ROOT, stdio: "inherit", input: "y\n" });

step("Deploying the worker");
const deployed = run(["deploy"]);
const url = /https:\/\/[a-z0-9.-]+\.workers\.dev/.exec(deployed)?.[0];
if (!url) {
  console.error(deployed);
  console.error("Deployed, but no workers.dev address showed. In the Cloudflare dashboard, open Workers → alfred-lite and turn on its workers.dev route, then run this again.");
  process.exit(1);
}
console.log(`  ${url}`);

step("Codes");
const secret = (file) => {
  const p = join(ROOT, file);
  if (!existsSync(p)) writeFileSync(p, randomBytes(24).toString("base64url"), { mode: 0o600 });
  return readFileSync(p, "utf8").trim();
};
const claim = secret(".claim-code");
const token = secret(".alfred-token");
for (const [name, value] of [["CLAIM_CODE", claim], ["ALFRED_API_TOKEN", token]]) {
  execFileSync("npx", ["wrangler", "secret", "put", name], { cwd: ROOT, input: value, stdio: ["pipe", "ignore", "inherit"] });
}
console.log("  .claim-code (dashboard sign-in) and .alfred-token (this computer) are in the alfred-lite folder; both are git-ignored.");

step("Connecting this computer");
mkdirSync(CONFIG_DIR, { recursive: true });
const old = existsSync(CONFIG) ? JSON.parse(readFileSync(CONFIG, "utf8")) : {};
writeFileSync(CONFIG, JSON.stringify({ finder_time: "13:30", ...old, url, token, repo: ROOT }, null, 2));
chmodSync(CONFIG, 0o600);

// Secrets take a few seconds to reach the worker.
let ok = false;
for (let i = 0; i < 10 && !ok; i++) {
  const r = await fetch(`${url}/api`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: '{"action":"ping"}' }).catch(() => null);
  ok = Boolean(r?.ok);
  if (!ok) await new Promise((res) => setTimeout(res, 3000));
}
console.log(ok ? "  Connected." : "  The worker isn't answering yet; try `node bin/alfred.mjs ping` in a minute.");

console.log(`
Done. Your dashboard: ${url}/dashboard  (sign in with the code in .claim-code)
Next: connect Gmail and Google Calendar (see README, "Connect Google"), then build the Mac app (mac/README.md).`);
