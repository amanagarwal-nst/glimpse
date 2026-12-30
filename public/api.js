// Picks a backend: the local Node server if one is reachable, otherwise the same
// app logic (shared/core.js) running in the browser over IndexedDB.
import { createCore, emptyDb } from "./shared/core.js";
import { API_BASE } from "./config.js";

const SAVED_BASE_KEY = "glimpse_api_base";

export async function connect() {
  const configured = API_BASE || localStorage.getItem(SAVED_BASE_KEY);
  if (configured && await reachable(configured)) return new HttpApi(configured);
  // Page served by the local server itself (GitHub Pages never has one, so skip the check there).
  if (!location.hostname.endsWith("github.io") && await reachable("")) return new HttpApi("");
  const api = new LocalApi();
  await api.init();
  api.unreachable = configured || null;                      // tell the UI a saved server is down
  return api;
}

export async function probe(base) { return reachable(base); }
export function rememberServer(base) {
  if (base) localStorage.setItem(SAVED_BASE_KEY, base); else localStorage.removeItem(SAVED_BASE_KEY);
}

const url = (base, p) => (base ? base.replace(/\/+$/, "") + "/api/" : "api/") + p;
async function reachable(base) {
  try {
    const r = await fetch(url(base, "health"), { cache: "no-store", signal: AbortSignal.timeout(2500) });
    return r.ok && (await r.json()).app === "glimpse";
  } catch { return false; }
}

/* ---------------- HTTP backend (local Node server) ---------------- */
class HttpApi {
  constructor(base) {
    this.mode = "server"; this.base = base;
    this.tokenKey = "glimpse_token:" + (base || location.origin);
    this.token = localStorage.getItem(this.tokenKey);
  }
  async req(method, p, body) {
    const r = await fetch(url(this.base, p), {
      method, headers: { "Content-Type": "application/json", ...(this.token ? { Authorization: "Bearer " + this.token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.error || "Request failed"), { status: r.status });
    return data;
  }
  setToken(t) { this.token = t; t ? localStorage.setItem(this.tokenKey, t) : localStorage.removeItem(this.tokenKey); }
  async signup(b) { const r = await this.req("POST", "auth/signup", b); this.setToken(r.token); return r.user; }
  async login(b) { const r = await this.req("POST", "auth/login", b); this.setToken(r.token); return r.user; }
  async logout() { try { await this.req("POST", "auth/logout"); } finally { this.setToken(null); } }
  async me() { if (!this.token) return null; try { return await this.req("GET", "me"); } catch (e) { if (e.status === 401) { this.setToken(null); return null; } throw e; } }
  updateProfile(b) { return this.req("PATCH", "me", b); }
  feed(mode) { return this.req("GET", "feed?mode=" + encodeURIComponent(mode || "all")); }
  getPost(id) { return this.req("GET", "posts/" + encodeURIComponent(id)); }
  createPost(b) { return this.req("POST", "posts", b); }
  deletePost(id) { return this.req("DELETE", "posts/" + encodeURIComponent(id)); }
  toggleLike(id) { return this.req("POST", "posts/" + encodeURIComponent(id) + "/like"); }
  comments(id) { return this.req("GET", "posts/" + encodeURIComponent(id) + "/comments"); }
  addComment(id, text) { return this.req("POST", "posts/" + encodeURIComponent(id) + "/comments", { text }); }
  profile(u) { return this.req("GET", "users/" + encodeURIComponent(u)); }
  toggleFollow(u) { return this.req("POST", "users/" + encodeURIComponent(u) + "/follow"); }
}

/* ---------------- In-browser backend (IndexedDB) ---------------- */
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
const core = createCore({
  hashPassword: async (pw, salt) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(salt + ":" + pw))),
  newId: () => crypto.randomUUID(),
});

function openIdb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("glimpse", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
function idbDo(idb, mode, fn) {
  return new Promise((res, rej) => {
    const tx = idb.transaction("kv", mode), q = fn(tx.objectStore("kv"));
    tx.oncomplete = () => res(q.result); tx.onerror = () => rej(tx.error);
  });
}

class LocalApi {
  constructor() { this.mode = "local"; this.uidKey = "glimpse_local_uid"; }
  async init() {
    this.idb = await openIdb();
    this.db = { ...emptyDb(), ...((await idbDo(this.idb, "readonly", s => s.get("db"))) || {}) };
    if (!this.db.users.length) { await core.seed(this.db); await this.save(); }
    this.uid = localStorage.getItem(this.uidKey);
  }
  save() { return idbDo(this.idb, "readwrite", s => s.put(this.db, "db")); }
  // Run a core call; persist only if it succeeded and changed data.
  async run(fn, write) {
    const before = write ? JSON.stringify(this.db) : null;
    try { const out = await fn(); if (write) await this.save(); return structuredClone(out); }
    catch (e) { if (write) this.db = JSON.parse(before); throw e; }
  }
  async signup(b) { const u = await this.run(() => core.signup(this.db, b), true); this.setUid(u.id); return u; }
  async login(b) { const u = await this.run(() => core.login(this.db, b)); this.setUid(u.id); return u; }
  async logout() { this.setUid(null); }
  setUid(id) { this.uid = id; id ? localStorage.setItem(this.uidKey, id) : localStorage.removeItem(this.uidKey); }
  async me() { if (!this.uid) return null; try { return core.me(this.db, this.uid); } catch { this.setUid(null); return null; } }
  updateProfile(b) { return this.run(() => core.updateProfile(this.db, this.uid, b), true); }
  feed(mode) { return this.run(() => core.feed(this.db, this.uid, { mode })); }
  getPost(id) { return this.run(() => core.getPost(this.db, this.uid, id)); }
  createPost(b) { return this.run(() => core.createPost(this.db, this.uid, b), true); }
  deletePost(id) { return this.run(() => core.deletePost(this.db, this.uid, id), true); }
  toggleLike(id) { return this.run(() => core.toggleLike(this.db, this.uid, id), true); }
  comments(id) { return this.run(() => core.comments(this.db, this.uid, id)); }
  addComment(id, text) { return this.run(() => core.addComment(this.db, this.uid, id, { text }), true); }
  profile(u) { return this.run(() => core.profile(this.db, this.uid, u)); }
  toggleFollow(u) { return this.run(() => core.toggleFollow(this.db, this.uid, u), true); }
}
