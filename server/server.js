// Glimpse local backend: Express API + JSON-file database. Also serves the frontend.
//   npm install && npm start   ->   http://localhost:3000
import express from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createCore, emptyDb, AppError } from "../public/shared/core.js";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = Number(process.env.PORT) || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(ROOT, "server", "data", "db.json");
// The GitHub Pages copy of the app may call this server from the browser.
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "https://amanagarwal-nst.github.io").split(",").map(s => s.trim());

const scrypt = promisify(crypto.scrypt);
const core = createCore({
  hashPassword: async (pw, salt) => (await scrypt(pw, salt, 32)).toString("hex"),
  newId: () => crypto.randomUUID(),
});

/* ---------- storage ---------- */
function load() {
  try { return { ...emptyDb(), ...JSON.parse(fs.readFileSync(DATA_FILE, "utf8")) }; }
  catch (e) { if (e.code !== "ENOENT") throw e; return emptyDb(); }
}
function persist() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = DATA_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DATA_FILE);   // atomic: a crash never leaves a half-written file
}
const db = load();
await core.seed(db);
persist();

/* ---------- app ---------- */
const app = express();
app.disable("x-powered-by");
app.use("/api", (req, res, next) => {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.set({ "Access-Control-Allow-Origin": origin, "Vary": "Origin",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE" });
    // Chrome's Private Network Access: a public site calling localhost must be allowed explicitly.
    if (req.headers["access-control-request-private-network"]) res.set("Access-Control-Allow-Private-Network", "true");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: "3mb" }));

const userFrom = req => {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || "");
  return m ? db.sessions[m[1]] : undefined;
};
// Wrap a route: run it with the caller's user id, save if it changed data, map errors to JSON.
const route = (fn, { write = false } = {}) => async (req, res) => {
  try {
    const out = await fn(req, userFrom(req));
    if (write) persist();
    res.json(out);
  } catch (e) {
    if (e instanceof AppError) return res.status(e.status).json({ error: e.message });
    console.error(e);
    res.status(500).json({ error: "Something went wrong" });
  }
};
const startSession = user => { const token = crypto.randomBytes(24).toString("hex"); db.sessions[token] = user.id; return { token, user }; };

app.get("/api/health", (req, res) => res.json({ ok: true, app: "glimpse" }));
app.post("/api/auth/signup", route(async req => startSession(await core.signup(db, req.body)), { write: true }));
app.post("/api/auth/login", route(async req => startSession(await core.login(db, req.body)), { write: true }));
app.post("/api/auth/logout", route(req => {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || ""); if (m) delete db.sessions[m[1]]; return { ok: true };
}, { write: true }));
app.get("/api/me", route((req, uid) => core.me(db, uid)));
app.patch("/api/me", route((req, uid) => core.updateProfile(db, uid, req.body), { write: true }));
app.get("/api/feed", route((req, uid) => core.feed(db, uid, { mode: req.query.mode })));
app.post("/api/posts", route((req, uid) => core.createPost(db, uid, req.body), { write: true }));
app.get("/api/posts/:id", route((req, uid) => core.getPost(db, uid, req.params.id)));
app.delete("/api/posts/:id", route((req, uid) => core.deletePost(db, uid, req.params.id), { write: true }));
app.post("/api/posts/:id/like", route((req, uid) => core.toggleLike(db, uid, req.params.id), { write: true }));
app.get("/api/posts/:id/comments", route((req, uid) => core.comments(db, uid, req.params.id)));
app.post("/api/posts/:id/comments", route((req, uid) => core.addComment(db, uid, req.params.id, req.body), { write: true }));
app.get("/api/users/:username", route((req, uid) => core.profile(db, uid, req.params.username)));
app.post("/api/users/:username/follow", route((req, uid) => core.toggleFollow(db, uid, req.params.username), { write: true }));
app.use("/api", (req, res) => res.status(404).json({ error: "Not found" }));
app.use((err, req, res, next) => res.status(err.status || 400).json({ error: err.type === "entity.too.large" ? "Image is too large" : "Bad request" }));

app.use(express.static(path.join(ROOT, "public")));

app.listen(PORT, () => console.log(`Glimpse running at http://localhost:${PORT}  (data: ${DATA_FILE})`));
