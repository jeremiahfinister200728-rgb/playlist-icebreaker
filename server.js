require('dotenv').config();

const express = require('express');
const cookieParser = require('cookie-parser');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const QRCode = require('qrcode');

const PORT = parseInt(process.env.PORT, 10) || 3000;
const SPOTIFY_CLIENT_ID = process.env.SPOTIFY_CLIENT_ID;
const SPOTIFY_CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET;
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
const SPOTIFY_REDIRECT_URI = `${PUBLIC_BASE_URL || `http://127.0.0.1:${PORT}`}/api/spotify/callback`;

if (!SPOTIFY_CLIENT_ID || !SPOTIFY_CLIENT_SECRET) {
  console.warn(
    '\n[warn] SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET are not set in .env — song search will fail.\n' +
    '       See README.md for how to get these from the Spotify developer dashboard.\n'
  );
}

// ---------- Spotify client-credentials token cache (app-level search, not session-scoped) ----------
let spotifyToken = null;
let spotifyTokenExpiry = 0;

async function getSpotifyToken() {
  if (spotifyToken && Date.now() < spotifyTokenExpiry - 5000) {
    return spotifyToken;
  }
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: spotifyBasicAuthHeader(),
    },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) {
    throw new Error(`Spotify token request failed: ${res.status} ${await res.text()}`);
  }
  const data = await res.json();
  spotifyToken = data.access_token;
  spotifyTokenExpiry = Date.now() + data.expires_in * 1000;
  return spotifyToken;
}

function spotifyBasicAuthHeader() {
  return 'Basic ' + Buffer.from(`${SPOTIFY_CLIENT_ID}:${SPOTIFY_CLIENT_SECRET}`).toString('base64');
}

const SPOTIFY_PLAYBACK_SCOPES =
  'streaming user-read-email user-read-private user-modify-playback-state user-read-playback-state';

// ---------- Sessions (one per coworker's event — fully isolated board, password, Spotify connection) ----------
const SESSION_ID_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L — avoids misread codes
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // sessions expire after 24h of inactivity

/** id -> session */
const sessions = new Map();
/** host_session cookie token -> session id */
const hostTokenIndex = new Map();
/** spotify oauth `state` -> session id */
const pendingSpotifyStates = new Map();

function generateSessionId() {
  let id;
  do {
    id = Array.from({ length: 6 }, () => SESSION_ID_ALPHABET[crypto.randomInt(SESSION_ID_ALPHABET.length)]).join('');
  } while (sessions.has(id));
  return id;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return { salt, hash };
}

function verifyPassword(password, session) {
  const candidate = crypto.scryptSync(password, session.salt, 64);
  return candidate.length === session.hash.length && crypto.timingSafeEqual(candidate, session.hash);
}

function createSession(password) {
  const { salt, hash } = hashPassword(password);
  const session = {
    id: generateSessionId(),
    salt,
    hash,
    submissions: [],
    hostTokens: new Set(),
    hostStreams: new Set(),
    spotifyTokens: null,
    lastActivityAt: Date.now(),
  };
  sessions.set(session.id, session);
  return session;
}

function touchSession(session) {
  session.lastActivityAt = Date.now();
}

function closeSession(id) {
  const session = sessions.get(id);
  if (!session) return;
  for (const res of session.hostStreams) res.end();
  for (const token of session.hostTokens) hostTokenIndex.delete(token);
  sessions.delete(id);
}

setInterval(() => {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.lastActivityAt > SESSION_TTL_MS) closeSession(id);
  }
}, 60 * 60 * 1000).unref();

function broadcastToSessionHosts(session) {
  const payload = `data: ${JSON.stringify({ submissions: session.submissions })}\n\n`;
  for (const res of session.hostStreams) res.write(payload);
}

function loginToSession(session, res) {
  const token = crypto.randomBytes(24).toString('hex');
  session.hostTokens.add(token);
  hostTokenIndex.set(token, session.id);
  res.cookie('host_session', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 12 * 60 * 60 * 1000, // 12h, plenty for one orientation session
  });
}

function requireHost(req, res, next) {
  const token = req.cookies.host_session;
  const sessionId = token && hostTokenIndex.get(token);
  const session = sessionId && sessions.get(sessionId);
  if (!session || !session.hostTokens.has(token)) {
    return res.status(401).json({ error: 'not authenticated' });
  }
  req.gameSession = session;
  next();
}

async function getValidHostSpotifyToken(session) {
  const tokens = session.spotifyTokens;
  if (!tokens) return null;
  if (Date.now() < tokens.expires_at - 5000) {
    return tokens.access_token;
  }
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: spotifyBasicAuthHeader(),
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token,
    }),
  });
  if (!res.ok) {
    session.spotifyTokens = null;
    throw new Error(`Spotify token refresh failed: ${res.status} ${await res.text()}`);
  }
  const data = await res.json();
  session.spotifyTokens = {
    access_token: data.access_token,
    refresh_token: data.refresh_token || tokens.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000,
  };
  return session.spotifyTokens.access_token;
}

// ---------- App setup ----------
const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// -- Create a new session (one per coworker's event) --
app.post('/api/sessions', (req, res) => {
  const { password } = req.body || {};
  if (!password || String(password).length < 4) {
    return res.status(400).json({ error: 'password must be at least 4 characters' });
  }
  const session = createSession(String(password));
  loginToSession(session, res);
  res.json({ id: session.id });
});

function sendIfSessionExists(id, filename) {
  return (req, res) => {
    if (!sessions.has(id(req))) {
      return res
        .status(404)
        .type('html')
        .send('<p style="font:16px sans-serif;padding:40px;">This link isn’t valid — the session may have expired or the code was mistyped.</p>');
    }
    res.sendFile(path.join(__dirname, 'public', filename));
  };
}

app.get('/s/:id', sendIfSessionExists((req) => req.params.id, 'join.html'));
app.get('/host/:id', sendIfSessionExists((req) => req.params.id, 'host.html'));

// -- Song search (public, app-level — not tied to any session) --
app.get('/api/search', async (req, res) => {
  const q = (req.query.q || '').toString().trim();
  if (q.length < 2) return res.json({ tracks: [] });
  try {
    const token = await getSpotifyToken();
    const url = `https://api.spotify.com/v1/search?type=track&limit=8&q=${encodeURIComponent(q)}`;
    const spotifyRes = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!spotifyRes.ok) {
      throw new Error(`Spotify search failed: ${spotifyRes.status}`);
    }
    const data = await spotifyRes.json();
    const tracks = (data.tracks?.items || []).map((t) => ({
      trackId: t.id,
      name: t.name,
      artist: t.artists.map((a) => a.name).join(', '),
      album: t.album.name,
      albumArt: t.album.images?.[2]?.url || t.album.images?.[0]?.url || '',
      url: t.external_urls?.spotify || '',
    }));
    res.json({ tracks });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: 'search failed' });
  }
});

// -- Submit a song (public, anonymous, scoped to one session) --
app.post('/api/submit', (req, res) => {
  const { sessionId, trackId, name, artist, album, albumArt, url } = req.body || {};
  const session = sessions.get(sessionId);
  if (!session) return res.status(404).json({ error: 'session not found' });
  if (!trackId || !name || !artist) {
    return res.status(400).json({ error: 'missing track fields' });
  }
  const submission = {
    id: crypto.randomUUID(),
    trackId: String(trackId),
    name: String(name).slice(0, 200),
    artist: String(artist).slice(0, 200),
    album: String(album || '').slice(0, 200),
    albumArt: String(albumArt || ''),
    url: String(url || ''),
    revealed: false,
    submittedAt: Date.now(),
  };
  session.submissions.push(submission);
  touchSession(session);
  broadcastToSessionHosts(session);
  res.json({ ok: true });
});

// -- Host login --
app.post('/api/host/login', (req, res) => {
  const { sessionId, password } = req.body || {};
  const session = sessions.get(sessionId);
  if (!session || !verifyPassword(String(password || ''), session)) {
    return res.status(401).json({ error: 'wrong password' });
  }
  touchSession(session);
  loginToSession(session, res);
  res.json({ ok: true });
});

app.post('/api/host/logout', requireHost, (req, res) => {
  req.gameSession.hostTokens.delete(req.cookies.host_session);
  hostTokenIndex.delete(req.cookies.host_session);
  res.clearCookie('host_session');
  res.json({ ok: true });
});

// -- Host: current submissions --
app.get('/api/host/submissions', requireHost, (req, res) => {
  res.json({ submissions: req.gameSession.submissions });
});

// -- Host: live updates via SSE --
app.get('/api/host/stream', requireHost, (req, res) => {
  const session = req.gameSession;
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  res.flushHeaders();
  res.write(`data: ${JSON.stringify({ submissions: session.submissions })}\n\n`);
  session.hostStreams.add(res);
  req.on('close', () => session.hostStreams.delete(res));
});

// -- Host: toggle revealed state --
app.post('/api/host/reveal', requireHost, (req, res) => {
  const session = req.gameSession;
  const { id, revealed } = req.body || {};
  const sub = session.submissions.find((s) => s.id === id);
  if (!sub) return res.status(404).json({ error: 'not found' });
  sub.revealed = Boolean(revealed);
  touchSession(session);
  broadcastToSessionHosts(session);
  res.json({ ok: true });
});

// -- Host: clear the board (e.g. for a fresh session) --
app.post('/api/host/reset', requireHost, (req, res) => {
  const session = req.gameSession;
  session.submissions = [];
  touchSession(session);
  broadcastToSessionHosts(session);
  res.json({ ok: true });
});

// -- Host: QR code + join info for this session --
app.get('/api/host/join-info', requireHost, async (req, res) => {
  const base = PUBLIC_BASE_URL || `http://${getLocalIp()}:${PORT}`;
  const joinUrl = `${base}/s/${req.gameSession.id}`;
  const qrDataUrl = await QRCode.toDataURL(joinUrl, { margin: 1, width: 320 });
  res.json({ joinUrl, qrDataUrl });
});

// -- Host: connect Spotify (Authorization Code flow, for full-track playback) --
app.get('/api/spotify/login', requireHost, (req, res) => {
  const state = crypto.randomBytes(16).toString('hex');
  pendingSpotifyStates.set(state, req.gameSession.id);
  const params = new URLSearchParams({
    client_id: SPOTIFY_CLIENT_ID,
    response_type: 'code',
    redirect_uri: SPOTIFY_REDIRECT_URI,
    scope: SPOTIFY_PLAYBACK_SCOPES,
    state,
  });
  res.redirect(`https://accounts.spotify.com/authorize?${params.toString()}`);
});

app.get('/api/spotify/callback', async (req, res) => {
  const { code, state, error } = req.query;
  const sessionId = state && pendingSpotifyStates.get(state);
  const session = sessionId && sessions.get(sessionId);
  if (error || !state || !session) {
    return res.status(400).send('Spotify connection failed or expired. Close this tab and try again from the dashboard.');
  }
  pendingSpotifyStates.delete(state);
  try {
    const tokenRes = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: spotifyBasicAuthHeader(),
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: String(code || ''),
        redirect_uri: SPOTIFY_REDIRECT_URI,
      }),
    });
    if (!tokenRes.ok) throw new Error(`token exchange failed: ${tokenRes.status} ${await tokenRes.text()}`);
    const data = await tokenRes.json();
    session.spotifyTokens = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: Date.now() + data.expires_in * 1000,
    };
    res.redirect(`/host/${session.id}`);
  } catch (err) {
    console.error(err);
    res.status(502).send('Could not connect to Spotify. Close this tab and try again from the dashboard.');
  }
});

app.get('/api/spotify/status', requireHost, (req, res) => {
  res.json({ connected: !!req.gameSession.spotifyTokens });
});

app.get('/api/spotify/token', requireHost, async (req, res) => {
  try {
    const token = await getValidHostSpotifyToken(req.gameSession);
    if (!token) return res.status(409).json({ error: 'not connected' });
    res.json({ access_token: token });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: 'token refresh failed' });
  }
});

// -- Host: list Spotify Connect devices (real Spotify app on a phone, speakers, this browser tab, etc.) --
app.get('/api/spotify/devices', requireHost, async (req, res) => {
  try {
    const token = await getValidHostSpotifyToken(req.gameSession);
    if (!token) return res.status(409).json({ error: 'not connected' });
    const spotifyRes = await fetch('https://api.spotify.com/v1/me/player/devices', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!spotifyRes.ok) throw new Error(`devices fetch failed: ${spotifyRes.status}`);
    const data = await spotifyRes.json();
    res.json({ devices: data.devices || [] });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: 'devices fetch failed' });
  }
});

function getLocalIp() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return 'localhost';
}

app.listen(PORT, '0.0.0.0', () => {
  const base = PUBLIC_BASE_URL || `http://${getLocalIp()}:${PORT}`;
  console.log('\nPlaylist Icebreaker is running.\n');
  console.log(`  Create a session at : ${base}/\n`);
});
