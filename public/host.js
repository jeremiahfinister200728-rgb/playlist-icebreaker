const loginView = document.getElementById('login-view');
const dashboardView = document.getElementById('dashboard-view');
const passwordInput = document.getElementById('password-input');
const loginBtn = document.getElementById('login-btn');
const loginStatus = document.getElementById('login-status');

const grid = document.getElementById('grid');
const emptyState = document.getElementById('empty-state');
const statTotal = document.getElementById('stat-total');
const statRemaining = document.getElementById('stat-remaining');
const statRevealed = document.getElementById('stat-revealed');
const randomBtn = document.getElementById('random-btn');
const resetBtn = document.getElementById('reset-btn');

const modal = document.getElementById('modal');
const modalArt = document.getElementById('modal-art');
const modalName = document.getElementById('modal-name');
const modalArtist = document.getElementById('modal-artist');
const modalLink = document.getElementById('modal-link');
const modalRevealBtn = document.getElementById('modal-reveal-btn');
const modalCloseBtn = document.getElementById('modal-close-btn');
const modalPlayBtn = document.getElementById('modal-play-btn');
const modalPauseBtn = document.getElementById('modal-pause-btn');

const spotifyBanner = document.getElementById('spotify-banner');
const spotifyBannerText = document.getElementById('spotify-banner-text');
const spotifyConnectBtn = document.getElementById('spotify-connect-btn');

const joinBtn = document.getElementById('join-btn');
const joinModal = document.getElementById('join-modal');
const joinQr = document.getElementById('join-qr');
const joinUrlEl = document.getElementById('join-url');
const joinCloseBtn = document.getElementById('join-close-btn');

const sessionId = window.location.pathname.split('/').filter(Boolean).pop();

let submissions = [];
let activeId = null;
let stream = null;

let spotifyPlayer = null;
let spotifyDeviceId = null;

async function fetchSpotifyToken() {
  const res = await fetch('/api/spotify/token');
  if (!res.ok) return null;
  const data = await res.json();
  return data.access_token;
}

async function checkSpotifyStatus() {
  const res = await fetch('/api/spotify/status');
  if (!res.ok) return;
  const { connected } = await res.json();
  spotifyBanner.style.display = 'flex';
  if (connected) {
    spotifyBanner.classList.add('connected');
    spotifyBannerText.textContent = spotifyDeviceId
      ? 'Spotify connected — ready to play.'
      : 'Spotify connected — starting player…';
    spotifyConnectBtn.style.display = 'none';
    initSpotifyPlayer();
  } else {
    spotifyBanner.classList.remove('connected');
    spotifyBannerText.textContent = 'Connect Spotify to play full songs from this page.';
    spotifyConnectBtn.style.display = 'inline-block';
  }
}

function initSpotifyPlayer() {
  if (spotifyPlayer || !window.Spotify) return;
  spotifyPlayer = new Spotify.Player({
    name: 'Playlist Icebreaker',
    getOAuthToken: (cb) => fetchSpotifyToken().then((t) => cb(t)),
    volume: 0.8,
  });
  spotifyPlayer.addListener('ready', ({ device_id }) => {
    spotifyDeviceId = device_id;
    spotifyBannerText.textContent = 'Spotify connected — ready to play.';
    updateModalPlaybackButtons();
  });
  spotifyPlayer.addListener('not_ready', () => {
    spotifyDeviceId = null;
  });
  spotifyPlayer.addListener('initialization_error', ({ message }) => console.error('Spotify init error', message));
  spotifyPlayer.addListener('authentication_error', ({ message }) => console.error('Spotify auth error', message));
  spotifyPlayer.addListener('account_error', ({ message }) => console.error('Spotify account error (Premium required)', message));
  spotifyPlayer.connect();
}

window.onSpotifyWebPlaybackSDKReady = () => {
  if (spotifyBanner.classList.contains('connected')) initSpotifyPlayer();
};

spotifyConnectBtn.addEventListener('click', () => {
  window.location.href = '/api/spotify/login';
});

function updateModalPlaybackButtons() {
  const ready = Boolean(spotifyDeviceId);
  modalPlayBtn.style.display = ready ? 'inline-block' : 'none';
  modalPauseBtn.style.display = ready ? 'inline-block' : 'none';
}

async function playActiveTrack() {
  const s = submissions.find((x) => x.id === activeId);
  if (!s || !spotifyDeviceId) return;
  const token = await fetchSpotifyToken();
  if (!token) return;
  await fetch(`https://api.spotify.com/v1/me/player/play?device_id=${spotifyDeviceId}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ uris: [`spotify:track:${s.trackId}`] }),
  });
}

async function pausePlayback() {
  if (!spotifyDeviceId) return;
  const token = await fetchSpotifyToken();
  if (!token) return;
  await fetch(`https://api.spotify.com/v1/me/player/pause?device_id=${spotifyDeviceId}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
  });
}

modalPlayBtn.addEventListener('click', playActiveTrack);
modalPauseBtn.addEventListener('click', pausePlayback);

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

async function tryEnterDashboard() {
  const res = await fetch('/api/host/submissions');
  if (res.status === 401) {
    loginView.style.display = 'flex';
    dashboardView.style.display = 'none';
    return;
  }
  const data = await res.json();
  submissions = data.submissions;
  loginView.style.display = 'none';
  dashboardView.style.display = 'block';
  render();
  connectStream();
  checkSpotifyStatus();
}

async function login() {
  loginStatus.textContent = '';
  const res = await fetch('/api/host/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, password: passwordInput.value }),
  });
  if (!res.ok) {
    loginStatus.textContent = 'Wrong password.';
    return;
  }
  passwordInput.value = '';
  tryEnterDashboard();
}

loginBtn.addEventListener('click', login);
passwordInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') login();
});

function connectStream() {
  if (stream) stream.close();
  stream = new EventSource('/api/host/stream');
  stream.onmessage = (e) => {
    const data = JSON.parse(e.data);
    submissions = data.submissions;
    render();
  };
}

function render() {
  const total = submissions.length;
  const revealed = submissions.filter((s) => s.revealed).length;
  statTotal.textContent = total;
  statRevealed.textContent = revealed;
  statRemaining.textContent = total - revealed;

  emptyState.style.display = total === 0 ? 'block' : 'none';
  grid.innerHTML = '';

  const sorted = [...submissions].sort((a, b) => a.submittedAt - b.submittedAt);
  for (const s of sorted) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'card' + (s.revealed ? ' revealed' : '');
    card.innerHTML = `
      <img src="${s.albumArt || ''}" alt="" />
      <div class="name">${escapeHtml(s.name)}</div>
      <div class="artist">${escapeHtml(s.artist)}</div>
    `;
    card.addEventListener('click', () => openModal(s.id));
    grid.appendChild(card);
  }
}

function openModal(id) {
  const s = submissions.find((x) => x.id === id);
  if (!s) return;
  activeId = id;
  modalArt.src = s.albumArt || '';
  modalName.textContent = s.name;
  modalArtist.textContent = s.artist;
  modalLink.href = s.url || '#';
  modalRevealBtn.textContent = s.revealed ? 'Mark as not revealed' : 'Mark as revealed';
  modal.style.display = 'flex';
  updateModalPlaybackButtons();
}

modalCloseBtn.addEventListener('click', () => {
  modal.style.display = 'none';
  activeId = null;
});

modalRevealBtn.addEventListener('click', async () => {
  const s = submissions.find((x) => x.id === activeId);
  if (!s) return;
  await fetch('/api/host/reveal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: s.id, revealed: !s.revealed }),
  });
  modal.style.display = 'none';
  activeId = null;
});

randomBtn.addEventListener('click', () => {
  const unrevealed = submissions.filter((s) => !s.revealed);
  if (unrevealed.length === 0) return;
  const pick = unrevealed[Math.floor(Math.random() * unrevealed.length)];
  openModal(pick.id);
});

resetBtn.addEventListener('click', async () => {
  if (!confirm('Clear all submissions? This cannot be undone.')) return;
  await fetch('/api/host/reset', { method: 'POST' });
});

joinBtn.addEventListener('click', async () => {
  const res = await fetch('/api/host/join-info');
  const data = await res.json();
  joinQr.src = data.qrDataUrl;
  joinUrlEl.textContent = data.joinUrl;
  joinModal.style.display = 'flex';
});

joinCloseBtn.addEventListener('click', () => {
  joinModal.style.display = 'none';
});

tryEnterDashboard();
