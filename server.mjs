import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { isIP } from "node:net";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { applyAction } from "./account-state.mjs";
import { RequestError } from "./task-state.mjs";
import { initialState } from "./model.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be between 1 and 65535.");
const publicOrigin = process.env.POMO_ORIGIN ? new URL(process.env.POMO_ORIGIN) : null;
const directHttp = publicOrigin?.protocol === "http:";
const useSecureCookie = publicOrigin?.protocol === "https:";
if (publicOrigin && !useSecureCookie && !(directHttp && isIP(publicOrigin.hostname.replace(/^\[(.*)\]$/, "$1")))) {
  throw new Error("POMO_ORIGIN must be an HTTPS URL or an HTTP URL with an IP address.");
}
const tlsDirectory = process.env.POMO_TLS_DIR;
if (tlsDirectory && !useSecureCookie) throw new Error("POMO_ORIGIN must use HTTPS when POMO_TLS_DIR is set.");
const tlsOptions = tlsDirectory ? {
  cert: await readFile(resolve(tlsDirectory, "fullchain.pem")),
  key: await readFile(resolve(tlsDirectory, "privkey.pem")),
} : null;
const cookieName = useSecureCookie ? "__Host-pomo-session" : "pomo_session";
const sessionSeconds = 30 * 24 * 60 * 60;
const allowedHosts = new Set(publicOrigin ? [publicOrigin.host] : [`localhost:${port}`, `127.0.0.1:${port}`]);
const passwordOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const scrypt = promisify(scryptCallback);
const dummySalt = randomBytes(16);
const dummyHash = randomBytes(64);
const maxAttempts = 20;
const attemptWindow = 60_000;
const attempts = new Map();

process.umask(0o077);
const databasePath = resolve(process.env.POMO_DB ?? resolve(root, ".data/pomo.sqlite"));
mkdirSync(dirname(databasePath), { recursive: true, mode: 0o700 });
const database = new DatabaseSync(databasePath);
database.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    salt BLOB NOT NULL,
    password_hash BLOB NOT NULL,
    state TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE IF NOT EXISTS sessions (
    digest TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires_at);
`);

const getAccount = database.prepare("SELECT id, username, salt, password_hash, state, version FROM accounts WHERE username = ?");
const insertAccount = database.prepare("INSERT OR IGNORE INTO accounts (username, salt, password_hash, state) VALUES (?, ?, ?, ?)");
const getSession = database.prepare(`
  SELECT accounts.id, username, state, version
  FROM sessions JOIN accounts ON accounts.id = sessions.account_id
  WHERE digest = ? AND expires_at > ?
`);
const insertSession = database.prepare("INSERT INTO sessions (digest, account_id, expires_at) VALUES (?, ?, ?)");
const deleteSession = database.prepare("DELETE FROM sessions WHERE digest = ?");
const deleteExpired = database.prepare("DELETE FROM sessions WHERE expires_at <= ?");
const updateAccount = database.prepare("UPDATE accounts SET state = ?, version = version + 1 WHERE id = ?");
const checkDatabase = database.prepare("SELECT 1 FROM accounts LIMIT 1");

const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/tasks.mjs", ["tasks.mjs", "text/javascript; charset=utf-8"]],
  ["/task-workspace.mjs", ["task-workspace.mjs", "text/javascript; charset=utf-8"]],
  ["/model.mjs", ["model.mjs", "text/javascript; charset=utf-8"]],
  ["/calendar.mjs", ["calendar.mjs", "text/javascript; charset=utf-8"]],
  ["/vendor/markdown-it.mjs", ["vendor/markdown-it.mjs", "text/javascript; charset=utf-8"]],
]);

function cookie(token = "") {
  return `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${token ? sessionSeconds : 0}${useSecureCookie ? "; Secure" : ""}`;
}

function sessionDigest(request) {
  const prefix = `${cookieName}=`;
  const token = (request.headers.cookie ?? "").split(";").map(part => part.trim())
    .find(part => part.startsWith(prefix))?.slice(prefix.length);
  return token && /^[\w-]{43}$/.test(token) ? digest(token) : "";
}

function digest(token) {
  return createHash("sha256").update(token).digest("hex");
}

function accountFor(request, requireContext = false) {
  const row = getSession.get(sessionDigest(request), Date.now());
  const expected = request.headers["x-pomo-user"];
  if (!row || ((requireContext || expected !== undefined) && expected !== row.username)) {
    throw new RequestError(401, "Sign in to continue.");
  }
  return row;
}

function packet(row, state = JSON.parse(row.state)) {
  return { username: row.username, version: row.version, now: Date.now(), state };
}

function beginSession(request, response, row) {
  const previous = sessionDigest(request);
  if (previous) deleteSession.run(previous);
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  deleteExpired.run(now);
  insertSession.run(digest(token), row.id, now + sessionSeconds * 1000);
  response.setHeader("Set-Cookie", cookie(token));
}

function checkOrigin(request) {
  const expected = publicOrigin?.origin ?? `http://${request.headers.host}`;
  if (request.headers.origin !== expected) throw new RequestError(403, "Request origin is not allowed.");
}

function throttle(request) {
  const now = Date.now();
  const key = request.socket.remoteAddress;
  const previous = attempts.get(key);
  if (previous && previous.until > now) {
    if (previous.count >= maxAttempts) throw new RequestError(429, "Too many sign-in attempts. Wait a minute and try again.");
    previous.count += 1;
  } else {
    for (const [source, limit] of attempts) {
      if (limit.until <= now) attempts.delete(source);
    }
    attempts.set(key, { count: 1, until: now + attemptWindow });
  }
}

async function readJson(request, maximum) {
  const contentType = request.headers["content-type"]?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") throw new RequestError(415, "Send JSON data.");
  if (Number(request.headers["content-length"]) > maximum) throw new RequestError(413, "Request is too large.");
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maximum) throw new RequestError(413, "Request is too large.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new RequestError(400, "Invalid JSON data.");
  }
}

async function signIn(request, response, register) {
  throttle(request);
  const input = await readJson(request, 8192);
  const username = typeof input?.username === "string" ? input.username.trim() : "";
  const password = typeof input?.password === "string" ? input.password : "";
  const length = [...password].length;
  if (!/^[A-Za-z0-9_-]{3,32}$/.test(username) || !length || length > 128 || (register && length < 8)) {
    throw new RequestError(register ? 400 : 401, register
      ? "Use a username with 3–32 letters, digits, underscores or hyphens and a password with 8–128 characters."
      : "Username or password is incorrect.");
  }

  if (register) {
    const salt = randomBytes(16);
    const hash = await scrypt(password, salt, 64, passwordOptions);
    if (!insertAccount.run(username, salt, hash, JSON.stringify(initialState())).changes) {
      throw new RequestError(409, "That username is already in use.");
    }
  } else {
    const candidate = getAccount.get(username);
    const hash = await scrypt(password, candidate?.salt ?? dummySalt, 64, passwordOptions);
    const matches = timingSafeEqual(hash, candidate?.password_hash ?? dummyHash);
    if (!candidate || !matches) throw new RequestError(401, "Username or password is incorrect.");
  }

  const row = getAccount.get(username);
  beginSession(request, response, row);
  return packet(row);
}

function writeAccount(request, action) {
  database.exec("BEGIN IMMEDIATE");
  try {
    const row = accountFor(request, true);
    const state = JSON.parse(row.state);
    const result = applyAction(state, action, Date.now());
    const serialized = JSON.stringify(state);
    if (serialized !== row.state) {
      updateAccount.run(serialized, row.id);
      row.version += 1;
    }
    database.exec("COMMIT");
    return { ...packet(row, state), ...result };
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

async function api(request, response, path) {
  if (request.method === "GET" && path === "/api/session") {
    return sendJson(response, 200, packet(accountFor(request)));
  }
  if (request.method !== "POST") throw new RequestError(405, "Method not allowed.");
  checkOrigin(request);
  if (path === "/api/register" || path === "/api/login") {
    const register = path === "/api/register";
    return sendJson(response, register ? 201 : 200, await signIn(request, response, register));
  }
  if (path === "/api/logout") {
    accountFor(request, true);
    deleteSession.run(sessionDigest(request));
    response.setHeader("Set-Cookie", cookie());
    return sendJson(response, 200, {});
  }
  if (path === "/api/actions") {
    accountFor(request, true);
    const input = await readJson(request, 128 * 1024);
    return sendJson(response, 200, writeAccount(request, input));
  }
  throw new RequestError(404, "Not found.");
}

function sendJson(response, status, value) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(value));
}

async function handleRequest(request, response) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  try {
    if (!allowedHosts.has(request.headers.host)) throw new RequestError(400, "Invalid host.");
    const path = new URL(request.url, "http://localhost").pathname;
    if (request.method === "GET" && path === "/healthz") {
      checkDatabase.get();
      return sendJson(response, 200, { status: "ok" });
    }
    if (path.startsWith("/api/")) return await api(request, response, path);
    const asset = assets.get(path);
    if (!asset) throw new RequestError(404, "Not found.");
    if (request.method !== "GET" && request.method !== "HEAD") throw new RequestError(405, "Method not allowed.");
    const [filename, type] = asset;
    const body = await readFile(resolve(root, filename));
    response.writeHead(200, { "Content-Type": type, "Content-Length": body.length });
    response.end(request.method === "HEAD" ? undefined : body);
  } catch (error) {
    if (!(error instanceof RequestError)) console.error(error);
    if (!response.headersSent && !response.destroyed) {
      sendJson(response, error.status ?? 500, { error: error.status ? error.message : "The server couldn’t complete that request." });
    }
  }
}

const server = tlsOptions ? createHttpsServer(tlsOptions, handleRequest) : createHttpServer(handleRequest);
server.listen({ port, host: tlsOptions || directHttp ? undefined : "127.0.0.1" }, () => {
  console.log(`Pomo Grid is running on ${publicOrigin?.origin ?? `http://localhost:${port}`}`);
});

function stop() {
  server.close(() => database.close());
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
