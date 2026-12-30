import { connect, probe, rememberServer } from "./api.js";

const $ = s => document.querySelector(s);
const view = $("#view");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ICON = {
  heart: '<svg viewBox="0 0 24 24"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 7.9 3.4 4 7.2 4c2.1 0 3.6 1.2 4.8 2.8C13.2 5.2 14.7 4 16.8 4c3.8 0 6.3 3.9 4.8 7.8C19.5 16.4 12 21 12 21z"/></svg>',
  comment: '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.6A8 8 0 1 1 21 12z"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
};

let api, me = null;

/* ---------- helpers ---------- */
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("on");
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 2600);
}
function ago(ts) {
  const s = Math.max(1, Math.round((Date.now() - ts) / 1000));
  for (const [n, u] of [[86400 * 7, "w"], [86400, "d"], [3600, "h"], [60, "m"]]) if (s >= n) return Math.floor(s / n) + u;
  return s + "s";
}
function avatar(u, size = "") {
  return u.avatar
    ? `<img class="avatar ${size}" src="${esc(u.avatar)}" alt="">`
    : `<span class="avatar ${size}" aria-hidden="true">${esc((u.name || u.username)[0].toUpperCase())}</span>`;
}
const userLink = u => `#/u/${encodeURIComponent(u.username)}`;

// Resize an uploaded photo in the browser and return a JPEG data URL.
async function toJpeg(file, max, square = false) {
  const bmp = await createImageBitmap(file);
  let sx = 0, sy = 0, sw = bmp.width, sh = bmp.height;
  if (square) { const s = Math.min(sw, sh); sx = (sw - s) / 2; sy = (sh - s) / 2; sw = sh = s; }
  const k = Math.min(1, max / Math.max(sw, sh));
  const c = Object.assign(document.createElement("canvas"), { width: Math.round(sw * k), height: Math.round(sh * k) });
  c.getContext("2d").drawImage(bmp, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85);
}

async function guard(fn) {
  try { return await fn(); }
  catch (e) {
    if (e.status === 401) { me = null; location.hash = "#/"; return route(); }
    toast(e.message || "Something went wrong");
  }
}

/* ---------- views ---------- */
function authView(mode = "login") {
  const signup = mode === "signup";
  view.innerHTML = `<div class="auth">
    <div class="logo"><span class="mark" aria-hidden="true"></span>Glimpse</div>
    <p class="sub">Share the moments worth a second look.</p>
    <form class="form" id="auth">
      ${signup ? `<label for="name">Name</label><input id="name" autocomplete="name" maxlength="50">` : ""}
      <label for="username">Username</label><input id="username" autocomplete="username" autocapitalize="off" required>
      <label for="password">Password</label><input id="password" type="password" autocomplete="${signup ? "new-password" : "current-password"}" required>
      <div class="err" role="alert"></div>
      <button class="btn" type="submit">${signup ? "Create account" : "Log in"}</button>
    </form>
    <p class="switch">${signup ? `Have an account? <button class="linkbtn" data-mode="login">Log in</button>` : `New here? <button class="linkbtn" data-mode="signup">Create an account</button>`}</p>
    <p class="hint">Try a demo account: <b>maya</b> / <b>demo1234</b></p>
  </div>`;
  view.querySelector("[data-mode]").onclick = e => authView(e.target.dataset.mode);
  $("#auth").onsubmit = async e => {
    e.preventDefault();
    const btn = e.target.querySelector("button"); btn.disabled = true;
    const body = { username: $("#username").value, password: $("#password").value, ...(signup ? { name: $("#name").value } : {}) };
    try { me = signup ? await api.signup(body) : await api.login(body); location.hash = "#/"; route(); }
    catch (err) { e.target.querySelector(".err").textContent = err.message; btn.disabled = false; }
  };
  $("#username").focus();
}

function postCard(p, { full = false } = {}) {
  return `<article class="card" data-post="${esc(p.id)}">
    <div class="card-h">${avatar(p.author)}<a class="who" href="${userLink(p.author)}">${esc(p.author.username)}</a>
      <span class="when">· ${ago(p.createdAt)}</span><span class="sp"></span>
      ${p.mine ? `<button class="icon-btn" data-act="delete" aria-label="Delete post">${ICON.trash}</button>` : ""}</div>
    <div class="media" data-act="dbl"><img src="${esc(p.image)}" alt="${esc(p.caption || "Photo by " + p.author.username)}" loading="lazy">
      <div class="burst">${ICON.heart}</div></div>
    <div class="card-a">
      <button class="icon-btn like" data-act="like" aria-pressed="${p.liked}" aria-label="Like">${ICON.heart}</button>
      <a class="icon-btn" href="#/p/${encodeURIComponent(p.id)}" aria-label="Comments">${ICON.comment}</a></div>
    <div class="card-b"><div class="likes">${p.likeCount} ${p.likeCount === 1 ? "like" : "likes"}</div>
      ${p.caption ? `<div class="cap"><b>${esc(p.author.username)}</b>${esc(p.caption)}</div>` : ""}
      ${!full && p.commentCount ? `<a class="more" href="#/p/${encodeURIComponent(p.id)}">View ${p.commentCount === 1 ? "1 comment" : `all ${p.commentCount} comments`}</a>` : ""}
      ${!full && !p.commentCount ? `<a class="more" href="#/p/${encodeURIComponent(p.id)}">Add a comment…</a>` : ""}</div>
    ${full ? `<ul class="comments" id="comments"></ul>
      <form class="cform" id="cform"><input id="ctext" placeholder="Add a comment…" maxlength="500" aria-label="Add a comment"><button class="btn text" type="submit">Post</button></form>` : ""}
  </article>`;
}

// Like, double-tap and delete on any post card inside the view.
view.addEventListener("click", e => {
  const el = e.target.closest("[data-act]"), card = e.target.closest("[data-post]");
  if (!el || !card || el.dataset.act === "dbl") return;
  const id = card.dataset.post;
  if (el.dataset.act === "like") like(card, id);
  if (el.dataset.act === "delete") guard(async () => {
    if (!confirm("Delete this post?")) return;
    await api.deletePost(id); toast("Post deleted");
    if (location.hash.startsWith("#/p/")) location.hash = "#/me"; else card.remove();
  });
});
view.addEventListener("dblclick", e => {
  const m = e.target.closest('[data-act="dbl"]'), card = e.target.closest("[data-post]");
  if (!m || !card) return;
  const b = m.querySelector(".burst"); b.classList.remove("on"); void b.offsetWidth; b.classList.add("on");
  if (card.querySelector(".like").getAttribute("aria-pressed") !== "true") like(card, card.dataset.post);
});
async function like(card, id) {
  await guard(async () => {
    const r = await api.toggleLike(id), btn = card.querySelector(".like");
    btn.setAttribute("aria-pressed", r.liked); btn.classList.remove("pop"); void btn.offsetWidth; if (r.liked) btn.classList.add("pop");
    card.querySelector(".likes").textContent = `${r.likeCount} ${r.likeCount === 1 ? "like" : "likes"}`;
  });
}

async function feedView(mode) {
  const posts = await api.feed(mode);
  view.innerHTML = `<nav class="tabs"><a href="#/" ${mode !== "following" ? 'aria-current="page"' : ""}>For you</a>
    <a href="#/following" ${mode === "following" ? 'aria-current="page"' : ""}>Following</a></nav>
    ${posts.length ? posts.map(p => postCard(p)).join("") : `<div class="empty">${mode === "following" ? "Follow people to see their posts here." : "No posts yet."}<br><br><a class="btn" href="#/new">Share your first photo</a></div>`}`;
}

async function postView(id) {
  const [p, comments] = await Promise.all([api.getPost(id), api.comments(id)]);
  view.innerHTML = postCard(p, { full: true });
  const list = $("#comments");
  const row = c => `<li>${avatar(c.author, "sm")}<div class="t"><a class="who" href="${userLink(c.author)}"><b>${esc(c.author.username)}</b></a> ${esc(c.text)}<span class="when">${ago(c.createdAt)}</span></div></li>`;
  list.innerHTML = comments.map(row).join("") || `<li class="when">No comments yet. Start the conversation.</li>`;
  $("#cform").onsubmit = e => guard(async () => {
    e.preventDefault();
    const input = $("#ctext"), text = input.value.trim(); if (!text) return;
    const c = await api.addComment(id, text);
    if (!comments.length) list.innerHTML = "";
    comments.push(c); list.insertAdjacentHTML("beforeend", row(c)); input.value = "";
  });
}

async function profileView(username) {
  const p = await api.profile(username);
  view.innerHTML = `<section class="profile-h">${avatar(p.user, "lg")}<div>
      <h1>${esc(p.user.name)}</h1><p class="uname">@${esc(p.user.username)}</p>
      <div class="stats"><span><b>${p.postCount}</b>posts</span><span><b id="fcount">${p.followers}</b>followers</span><span><b>${p.following}</b>following</span></div>
      ${p.user.bio ? `<p class="bio">${esc(p.user.bio)}</p>` : ""}
      ${p.isMe ? `<a class="btn ghost" href="#/edit">Edit profile</a> <button class="btn ghost" id="logout">Log out</button>`
               : `<button class="btn ${p.isFollowing ? "ghost" : ""}" id="follow">${p.isFollowing ? "Following" : "Follow"}</button>`}
    </div></section>
    ${p.posts.length ? `<div class="grid">${p.posts.map(x => `<a href="#/p/${encodeURIComponent(x.id)}"><img src="${esc(x.image)}" alt="${esc(x.caption)}" loading="lazy"></a>`).join("")}</div>`
                     : `<div class="empty">No posts yet.</div>`}`;
  const f = $("#follow");
  if (f) f.onclick = () => guard(async () => {
    const r = await api.toggleFollow(p.user.username);
    f.textContent = r.isFollowing ? "Following" : "Follow"; f.classList.toggle("ghost", r.isFollowing); $("#fcount").textContent = r.followers;
  });
  const lo = $("#logout");
  if (lo) lo.onclick = async () => { await api.logout(); me = null; location.hash = "#/"; route(); };
}

function newPostView() {
  let image = null;
  view.innerHTML = `<h2 class="page">New post</h2>
    <form class="form" id="np">
      <label class="drop" id="drop" for="file">📷 Choose a photo<br><small>JPEG, PNG or WebP</small></label>
      <input id="file" type="file" accept="image/*" hidden>
      <div class="preview" id="preview" hidden></div>
      <label for="cap">Caption</label><textarea id="cap" maxlength="2200" placeholder="Write a caption…"></textarea>
      <div class="err" role="alert"></div>
      <button class="btn" type="submit" id="share" disabled>Share</button>
    </form>`;
  $("#file").onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    try {
      image = await toJpeg(file, 1080);
      $("#preview").innerHTML = `<img src="${image}" alt="Preview">`; $("#preview").hidden = false;
      $("#drop").innerHTML = "Change photo"; $("#share").disabled = false;
    } catch { view.querySelector(".err").textContent = "That file couldn't be read as an image."; }
  };
  $("#np").onsubmit = e => guard(async () => {
    e.preventDefault(); $("#share").disabled = true;
    try { await api.createPost({ image, caption: $("#cap").value }); toast("Posted!"); location.hash = "#/"; }
    catch (err) { view.querySelector(".err").textContent = err.message; $("#share").disabled = false; }
  });
}

function editView() {
  let avatarData;
  view.innerHTML = `<h2 class="page">Edit profile</h2>
    <form class="form" id="ep">
      <div style="display:flex;gap:14px;align-items:center"><span id="av">${avatar(me, "lg")}</span>
        <label class="btn ghost" for="afile">Change photo</label><input id="afile" type="file" accept="image/*" hidden></div>
      <label for="ename">Name</label><input id="ename" maxlength="50" value="${esc(me.name)}">
      <label for="ebio">Bio</label><textarea id="ebio" maxlength="150">${esc(me.bio)}</textarea>
      <div class="err" role="alert"></div>
      <button class="btn" type="submit">Save</button>
    </form>`;
  $("#afile").onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    avatarData = await toJpeg(f, 320, true); $("#av").innerHTML = `<img class="avatar lg" src="${avatarData}" alt="">`;
  };
  $("#ep").onsubmit = e => guard(async () => {
    e.preventDefault();
    me = await api.updateProfile({ name: $("#ename").value, bio: $("#ebio").value, ...(avatarData ? { avatar: avatarData } : {}) });
    toast("Profile saved"); location.hash = userLink(me);
  });
}

/* ---------- footer: which backend is in use ---------- */
function footer() {
  const f = $("#foot");
  if (api.mode === "server") {
    f.innerHTML = `Connected to the local backend${api.base ? ` at <b>${esc(api.base)}</b>` : ""}.
      ${api.base ? `<button class="linkbtn" id="disc">Disconnect</button>` : ""}`;
    const d = $("#disc"); if (d) d.onclick = () => { rememberServer(null); location.reload(); };
    return;
  }
  f.innerHTML = `${api.unreachable ? `<b>Couldn't reach ${esc(api.unreachable)}.</b> ` : ""}Demo mode: data is saved only in this browser.<br>
    <form id="conn"><input id="base" value="${esc(api.unreachable || "http://localhost:3000")}" aria-label="Backend URL"><button class="btn ghost" type="submit">Connect local backend</button></form>`;
  $("#conn").onsubmit = async e => {
    e.preventDefault();
    const base = $("#base").value.trim();
    if (await probe(base)) { rememberServer(base); location.reload(); }
    else toast("No Glimpse server at " + base + ". Is `npm start` running?");
  };
}

/* ---------- router ---------- */
async function route() {
  if (!me) { $("#top").hidden = true; return authView(); }
  $("#top").hidden = false;
  $("#nav-me").innerHTML = avatar(me, "sm");
  const [, page, arg] = (location.hash || "#/").split("/").map(decodeURIComponent);
  const active = { "": "home", following: "home", new: "new", me: "me" }[page] ?? (page === "u" && arg === me.username ? "me" : "");
  document.querySelectorAll("[data-nav]").forEach(a => {
    if (a.dataset.nav === active) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
  window.scrollTo(0, 0);
  await guard(async () => {
    if (page === "new") return newPostView();
    if (page === "edit") return editView();
    if (page === "me") return profileView(me.username);
    if (page === "u" && arg) return profileView(arg);
    if (page === "p" && arg) return postView(arg);
    return feedView(page === "following" ? "following" : "all");
  });
}

window.addEventListener("hashchange", route);
(async () => {
  api = await connect();
  footer();
  me = await api.me().catch(() => null);
  route();
})();
