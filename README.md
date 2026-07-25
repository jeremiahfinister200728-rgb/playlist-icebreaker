# Playlist Icebreaker

Students search for and anonymously submit one song each. The host sees every
submission live on a dashboard, but students never see each other's picks. The
dashboard doubles as a real Spotify player — connect your Premium account once and
play full songs straight from the page to run the guessing game.

Anyone on the team can create their own session — each one is a fully separate
board with its own join link/QR and its own dashboard password, so multiple
coworkers can run their own groups at the same time without interfering with
each other.

## 1. Get a free Spotify API key (for song search + playback)

1. Go to https://developer.spotify.com/dashboard and log in with any Spotify account (free is fine).
2. Click **Create app**.
   - App name / description: anything (e.g. "Orientation Icebreaker").
   - Redirect URI: this is used for the host's Spotify login — enter
     `http://127.0.0.1:3000/api/spotify/callback` for local testing. Add your
     production callback URL too once you've deployed (see below) — you can
     register multiple.
   - Check the box agreeing to the terms, click **Save**.
3. Open the new app, click **Settings**, and copy the **Client ID** and **Client secret**.

Playing full songs from the dashboard (not just searching) requires whoever's
hosting to have a **Spotify Premium** account — that's a Spotify restriction on
their Web Playback SDK, not something this app can work around. Students never
need Spotify accounts.

## 2. Configure

Open `.env` in this folder and fill in:

```
SPOTIFY_CLIENT_ID=your_client_id
SPOTIFY_CLIENT_SECRET=your_client_secret
```

Leave `PUBLIC_BASE_URL` blank for local dev.

## 3. Run locally

```
npm install
npm start
```

Open the printed URL — that's the "create a session" homepage. There's no
separate login for this step; anyone who can reach the site can start a
session.

## 4. Deploy so coworkers and students don't need your WiFi

Run it as a real, always-on web service instead of off your laptop. These steps use
[Render](https://render.com) as a concrete example (a `render.yaml` blueprint is
included); Railway or Fly.io work the same way — any host that runs a persistent
Node process (not a serverless/functions platform — this app needs a long-lived
process for live SSE updates and in-memory state).

1. Push this project to a GitHub repo.
2. On Render: **New > Blueprint**, point it at your repo (it'll pick up `render.yaml`).
3. Fill in the env vars it asks for: `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`,
   and `PUBLIC_BASE_URL` (your Render URL, e.g.
   `https://playlist-icebreaker.onrender.com` — **no trailing slash**).
4. Back in the Spotify dashboard, add
   `https://playlist-icebreaker.onrender.com/api/spotify/callback` as a second
   Redirect URI on your app (keep the `127.0.0.1` one for local testing).
5. Deploy. Share the homepage URL with your coworkers — each of them opens it
   and creates their own session.

Notes on the free tier: Render's free web services spin down after 15 minutes idle
and take ~30-50s to wake back up on the next request. Open the dashboard a
minute or two before an event starts to warm it up, or use a paid instant-on plan
if that's a dealbreaker.

Since the homepage is a public "create a session" form once deployed, anyone
with the URL can spin up a session (there's no team-wide login gate — this
mirrors the rest of the app's no-accounts design). That's fine for sharing
within a team over an internal link, but don't post the URL somewhere public
if you'd rather strangers not be able to create sessions.

## Running an event

1. **Create a session** from the homepage — pick a password for your dashboard,
   you'll land straight on it already logged in.
2. Click **Show join QR** to get your session's join link/QR code — share that
   with your group. Everyone gets their own; sessions never overlap.
3. Students search a song and hit **Submit** — anonymous, no name collected,
   one page, nothing else to see. Your dashboard fills up live as songs come in.
4. Click **Connect Spotify** once (top of the dashboard) and log in with your
   Premium account — the dashboard becomes a Spotify Connect device.
5. A device dropdown appears next to the Spotify banner — pick where sound
   actually plays. This browser tab works fine on a laptop, but **the Web
   Playback SDK doesn't output audio on mobile browsers at all** (a Spotify
   limitation, not something this app can fix). If you're running the
   dashboard from a phone, open the real Spotify app on that phone first
   (it can stay in the background), then pick it from the dropdown — same
   idea as the device switcher on open.spotify.com.
6. Click **🎲 Pick a random unrevealed song** (or click any card) to pull up a song
   full-screen, hit **▶ Play** to play it right from the page, have everyone guess
   whose it is, then **Mark as revealed** to move on. **⏸ Pause** stops playback.
   "Open in Spotify" is still there as a fallback if you'd rather play it from the
   Spotify app.
7. **Reset board** wipes all submissions if you want to reuse the same session
   for another group.

## Notes

- Everything is in-memory only — submissions, dashboard passwords, and Spotify
  connections are all lost if the server restarts. Use **Reset board** instead
  of restarting if you just want a clean slate for the same session.
- Sessions with no activity for 24 hours are automatically cleaned up.
- If the server restarts (e.g. a Render free-tier spin-down), everyone's
  session is gone and needs to be recreated — Spotify connections in
  particular need reconnecting even within the same still-running session.
