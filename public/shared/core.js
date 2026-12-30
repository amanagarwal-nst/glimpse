// Glimpse app logic, shared by the Node server and the in-browser backend.
// Every function works on a plain `db` object; the caller loads and saves it.

const USERNAME_RE = /^[a-z0-9_.]{3,20}$/;
const IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_IMAGE_CHARS = 2_000_000;

export class AppError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new AppError(status, message); };

export function emptyDb() {
  return { users: [], posts: [], comments: [], follows: [], sessions: {} };
}

export function createCore({ hashPassword, newId, now = () => Date.now() }) {
  const userById = (db, id) => db.users.find(u => u.id === id);
  const userByName = (db, name) => db.users.find(u => u.username === String(name || "").toLowerCase());
  const postById = (db, id) => db.posts.find(p => p.id === id) || fail(404, "Post not found");
  const requireUser = (db, uid) => userById(db, uid) || fail(401, "Please log in");

  const pub = u => u && { id: u.id, username: u.username, name: u.name, bio: u.bio || "", avatar: u.avatar || null };
  const followers = (db, uid) => db.follows.filter(f => f.followee === uid).length;
  const following = (db, uid) => db.follows.filter(f => f.follower === uid).length;
  const isFollowing = (db, a, b) => db.follows.some(f => f.follower === a && f.followee === b);

  function postView(db, p, viewer) {
    return {
      id: p.id, image: p.image, caption: p.caption, createdAt: p.createdAt,
      author: pub(userById(db, p.authorId)),
      likeCount: p.likes.length,
      liked: !!viewer && p.likes.includes(viewer),
      commentCount: db.comments.filter(c => c.postId === p.id).length,
      mine: !!viewer && p.authorId === viewer,
    };
  }
  const commentView = (db, c) => ({ id: c.id, text: c.text, createdAt: c.createdAt, author: pub(userById(db, c.authorId)) });

  function checkImage(image, required) {
    if (image == null && !required) return;
    if (typeof image !== "string" || !IMAGE_RE.test(image)) fail(400, "Image must be a JPEG, PNG or WebP");
    if (image.length > MAX_IMAGE_CHARS) fail(413, "Image is too large");
  }

  return {
    async signup(db, { username, password, name }) {
      username = String(username || "").trim().toLowerCase();
      name = String(name || "").trim().slice(0, 50);
      if (!USERNAME_RE.test(username)) fail(400, "Username: 3-20 characters, letters, numbers, _ or .");
      if (String(password || "").length < 6) fail(400, "Password must be at least 6 characters");
      if (userByName(db, username)) fail(409, "That username is taken");
      const salt = newId();
      const user = { id: newId(), username, name: name || username, bio: "", avatar: null,
        salt, passwordHash: await hashPassword(String(password), salt), createdAt: now() };
      db.users.push(user);
      return pub(user);
    },

    async login(db, { username, password }) {
      const u = userByName(db, username);
      if (!u || (await hashPassword(String(password || ""), u.salt)) !== u.passwordHash) fail(401, "Wrong username or password");
      return pub(u);
    },

    me(db, uid) { return pub(requireUser(db, uid)); },

    updateProfile(db, uid, { name, bio, avatar }) {
      const u = requireUser(db, uid);
      if (name !== undefined) u.name = String(name).trim().slice(0, 50) || u.username;
      if (bio !== undefined) u.bio = String(bio).slice(0, 150);
      if (avatar !== undefined) { checkImage(avatar, false); u.avatar = avatar; }
      return pub(u);
    },

    // mode "following": you + people you follow. Anything else: everyone.
    feed(db, uid, { mode } = {}) {
      requireUser(db, uid);
      let posts = db.posts;
      if (mode === "following") posts = posts.filter(p => p.authorId === uid || isFollowing(db, uid, p.authorId));
      return [...posts].sort((a, b) => b.createdAt - a.createdAt).map(p => postView(db, p, uid));
    },

    getPost(db, uid, id) { requireUser(db, uid); return postView(db, postById(db, id), uid); },

    createPost(db, uid, { image, caption }) {
      requireUser(db, uid);
      checkImage(image, true);
      const p = { id: newId(), authorId: uid, image, caption: String(caption || "").slice(0, 2200), likes: [], createdAt: now() };
      db.posts.push(p);
      return postView(db, p, uid);
    },

    deletePost(db, uid, id) {
      requireUser(db, uid);
      const p = postById(db, id);
      if (p.authorId !== uid) fail(403, "You can only delete your own posts");
      db.posts = db.posts.filter(x => x.id !== id);
      db.comments = db.comments.filter(c => c.postId !== id);
      return { ok: true };
    },

    toggleLike(db, uid, id) {
      requireUser(db, uid);
      const p = postById(db, id);
      p.likes = p.likes.includes(uid) ? p.likes.filter(x => x !== uid) : [...p.likes, uid];
      return { liked: p.likes.includes(uid), likeCount: p.likes.length };
    },

    comments(db, uid, id) {
      requireUser(db, uid);
      postById(db, id);
      return db.comments.filter(c => c.postId === id).sort((a, b) => a.createdAt - b.createdAt).map(c => commentView(db, c));
    },

    addComment(db, uid, id, { text }) {
      requireUser(db, uid);
      postById(db, id);
      text = String(text || "").trim().slice(0, 500);
      if (!text) fail(400, "Comment can't be empty");
      const c = { id: newId(), postId: id, authorId: uid, text, createdAt: now() };
      db.comments.push(c);
      return commentView(db, c);
    },

    profile(db, uid, username) {
      requireUser(db, uid);
      const u = userByName(db, username) || fail(404, "User not found");
      const posts = db.posts.filter(p => p.authorId === u.id).sort((a, b) => b.createdAt - a.createdAt);
      return {
        user: pub(u), isMe: u.id === uid, isFollowing: isFollowing(db, uid, u.id),
        postCount: posts.length, followers: followers(db, u.id), following: following(db, u.id),
        posts: posts.map(p => postView(db, p, uid)),
      };
    },

    toggleFollow(db, uid, username) {
      requireUser(db, uid);
      const u = userByName(db, username) || fail(404, "User not found");
      if (u.id === uid) fail(400, "You can't follow yourself");
      if (isFollowing(db, uid, u.id)) db.follows = db.follows.filter(f => !(f.follower === uid && f.followee === u.id));
      else db.follows.push({ follower: uid, followee: u.id });
      return { isFollowing: isFollowing(db, uid, u.id), followers: followers(db, u.id) };
    },

    // Demo accounts and posts so a new install isn't empty. Password for all: demo1234
    async seed(db) {
      if (db.users.length) return;
      const people = [["maya", "Maya Rao", 330], ["kabir", "Kabir Shah", 200], ["zoya", "Zoya Iyer", 20]];
      const ids = {};
      for (const [username, name, hue] of people) {
        const u = await this.signup(db, { username, password: "demo1234", name });
        ids[username] = u.id;
        userById(db, u.id).avatar = art(hue, hue + 40, 1);
      }
      const t = now();
      const posts = [
        ["maya", 300, "Golden hour from the terrace 🌇", 5],
        ["kabir", 180, "Monsoon greens. Nothing beats this.", 4],
        ["zoya", 30, "Weekend pottery class, first bowl!", 3],
        ["maya", 260, "Late night coding session ☕", 2],
        ["kabir", 210, "Found a tiny café by the lake", 1],
      ];
      posts.forEach(([who, hue, caption, hoursAgo], i) => {
        db.posts.push({ id: newId(), authorId: ids[who], image: art(hue, hue + 60, i + 2), caption,
          likes: Object.values(ids).slice(0, (i % 3) + 1), createdAt: t - hoursAgo * 3600_000 });
      });
      db.comments.push({ id: newId(), postId: db.posts[0].id, authorId: ids.kabir, text: "Stunning colours!", createdAt: t - 3600_000 });
      db.follows.push({ follower: ids.maya, followee: ids.kabir }, { follower: ids.kabir, followee: ids.maya });
    },
  };
}

// Generated square artwork for demo posts (SVG data URL, no external files).
function art(h1, h2, n) {
  const circles = Array.from({ length: 4 }, (_, i) => {
    const x = (n * 97 + i * 211) % 1000, y = (n * 53 + i * 307) % 1000, r = 90 + ((n + i) * 37) % 160;
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="hsla(${(h1 + i * 30) % 360},80%,75%,.45)"/>`;
  }).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="hsl(${h1 % 360},70%,55%)"/><stop offset="1" stop-color="hsl(${h2 % 360},75%,40%)"/></linearGradient></defs>` +
    `<rect width="1000" height="1000" fill="url(#g)"/>${circles}</svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}
