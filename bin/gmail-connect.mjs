#!/usr/bin/env node
// One-time: connect your Gmail and Google Calendar to your Alfred worker.
//   node bin/gmail-connect.mjs <path to the downloaded OAuth client JSON (Desktop app)>
// Opens Google's consent page, catches the answer on localhost, and stores client id, secret and refresh token as
// worker secrets with wrangler. Nothing is written to disk or printed.
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const file = process.argv[2];
if (!file) {
  console.error("usage: node bin/gmail-connect.mjs <client_secret_....json>");
  process.exit(1);
}
const json = JSON.parse(readFileSync(file, "utf8"));
const client = json.installed ?? json.web;
if (!client?.client_id) throw new Error("not an OAuth client file");

const SCOPES = ["https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/gmail.modify", "https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/calendar.readonly"];
const server = createServer();
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const redirect = `http://127.0.0.1:${server.address().port}`;
const state = Math.random().toString(36).slice(2);
const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
auth.search = new URLSearchParams({
  client_id: client.client_id,
  redirect_uri: redirect,
  response_type: "code",
  scope: SCOPES.join(" "),
  access_type: "offline",
  prompt: "consent",
  state,
}).toString();

console.log("Opening Google… sign in with the Gmail your outreach should come from.");
if (process.env.NO_OPEN) console.log(`SIGN-IN URL: ${auth}`);
else spawn("open", [auth.toString()], { stdio: "ignore", detached: true });

const code = await new Promise((resolve, reject) => {
  server.on("request", (req, res) => {
    const q = new URL(req.url, redirect).searchParams;
    if (q.get("state") !== state) return res.end("wrong state");
    res.end(q.get("code") ? "Alfred has your Gmail. You can close this tab." : `Not connected: ${q.get("error")}`);
    server.close();
    q.get("code") ? resolve(q.get("code")) : reject(new Error(q.get("error") ?? "no code"));
  });
});

const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ code, client_id: client.client_id, client_secret: client.client_secret, redirect_uri: redirect, grant_type: "authorization_code" }),
});
const tokens = await tokenRes.json();
if (!tokens.refresh_token) throw new Error(`no refresh token: ${JSON.stringify(tokens).slice(0, 300)}`);

for (const [name, value] of [
  ["GMAIL_CLIENT_ID", client.client_id],
  ["GMAIL_CLIENT_SECRET", client.client_secret],
  ["GMAIL_REFRESH_TOKEN", tokens.refresh_token],
]) {
  execFileSync("npx", ["wrangler", "secret", "put", name], { cwd: ROOT, input: value, stdio: ["pipe", "inherit", "inherit"] });
}
console.log("Connected. Check with: node bin/alfred.mjs gmail-status");
