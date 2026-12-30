# Glimpse

A photo-sharing app: post photos, like (or double-tap), comment, follow people and edit your profile.

- **Frontend** (`public/`): plain HTML, CSS and JavaScript modules. No build step.
- **Backend** (`server/`): a local Node + Express API that saves to a JSON file.
- **Shared logic** (`public/shared/core.js`): every rule (validation, feeds, likes, follows) lives here,
  and the server and the browser both run this same file.

Live frontend: https://amanagarwal-nst.github.io/glimpse/

## Run the backend locally

```bash
npm install
npm start          # http://localhost:3000  (npm run dev restarts on file changes)
```

Open http://localhost:3000. The server serves the frontend and the API together.
Data is saved to `server/data/db.json` (git-ignored). Delete that file to start fresh.

Demo accounts (created on first start): `maya`, `kabir`, `zoya`. Password for all of them: `demo1234`.

## How the GitHub Pages copy finds a backend

GitHub Pages only hosts static files, so it can't run the server. The frontend picks a backend in this order:

1. `API_BASE` in `public/config.js`, if set.
2. A server you connected from the footer ("Connect local backend", default `http://localhost:3000`).
   With `npm start` running on your machine, the Pages site uses your local backend.
3. Otherwise, **demo mode**: the same `core.js` logic runs in the browser and saves to IndexedDB.
   Everything works, but data stays in that browser.

The server only accepts browser calls from `https://amanagarwal-nst.github.io` and from itself.
To allow more origins: `ALLOWED_ORIGINS=https://a.example,https://b.example npm start`.

## API

All routes are under `/api`. Send `Authorization: Bearer <token>` after logging in.

| Method | Route | Body |
|---|---|---|
| GET | `/health` | |
| POST | `/auth/signup` | `{username, password, name}` → `{token, user}` |
| POST | `/auth/login` | `{username, password}` → `{token, user}` |
| POST | `/auth/logout` | |
| GET / PATCH | `/me` | PATCH: `{name?, bio?, avatar?}` |
| GET | `/feed?mode=all\|following` | |
| POST | `/posts` | `{image: data URL (JPEG/PNG/WebP), caption}` |
| GET / DELETE | `/posts/:id` | |
| POST | `/posts/:id/like` | toggles |
| GET / POST | `/posts/:id/comments` | POST: `{text}` |
| GET | `/users/:username` | profile + posts |
| POST | `/users/:username/follow` | toggles |

Passwords are hashed with scrypt on the server. Photos are resized in the browser before upload.

## Deploying the frontend

Every push to `main` runs `.github/workflows/pages.yml`, which publishes `public/` to GitHub Pages.
