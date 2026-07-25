const searchInput = document.getElementById('search-input');
const resultsEl = document.getElementById('results');
const selectedEl = document.getElementById('selected');
const submitBtn = document.getElementById('submit-btn');
const statusEl = document.getElementById('status');
const formView = document.getElementById('form-view');
const doneView = document.getElementById('done-view');
const addAnotherBtn = document.getElementById('add-another');

let selectedTrack = null;
let debounceTimer = null;
const sessionId = window.location.pathname.split('/').filter(Boolean).pop();

function renderResults(tracks) {
  resultsEl.innerHTML = '';
  for (const t of tracks) {
    const btn = document.createElement('button');
    btn.className = 'track';
    btn.type = 'button';
    btn.innerHTML = `
      <img src="${t.albumArt || ''}" alt="" />
      <div class="track-meta">
        <div class="track-name">${escapeHtml(t.name)}</div>
        <div class="track-artist">${escapeHtml(t.artist)}</div>
      </div>
    `;
    btn.addEventListener('click', () => selectTrack(t));
    resultsEl.appendChild(btn);
  }
}

function selectTrack(t) {
  selectedTrack = t;
  resultsEl.innerHTML = '';
  searchInput.value = '';
  selectedEl.style.display = 'flex';
  selectedEl.className = 'selected-card';
  selectedEl.innerHTML = `
    <img src="${t.albumArt || ''}" alt="" />
    <div class="track-meta">
      <div class="track-name">${escapeHtml(t.name)}</div>
      <div class="track-artist">${escapeHtml(t.artist)}</div>
    </div>
  `;
  submitBtn.disabled = false;
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

searchInput.addEventListener('input', () => {
  const q = searchInput.value.trim();
  clearTimeout(debounceTimer);
  if (q.length < 2) {
    resultsEl.innerHTML = '';
    return;
  }
  debounceTimer = setTimeout(async () => {
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      renderResults(data.tracks || []);
    } catch {
      statusEl.textContent = 'Search is unavailable right now.';
    }
  }, 250);
});

submitBtn.addEventListener('click', async () => {
  if (!selectedTrack) return;
  submitBtn.disabled = true;
  statusEl.textContent = 'Submitting…';
  try {
    const res = await fetch('/api/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...selectedTrack, sessionId }),
    });
    if (!res.ok) throw new Error('submit failed');
    formView.style.display = 'none';
    doneView.style.display = 'block';
  } catch {
    statusEl.textContent = 'Something went wrong — try again.';
    submitBtn.disabled = false;
  }
});

addAnotherBtn.addEventListener('click', () => {
  selectedTrack = null;
  submitBtn.disabled = true;
  selectedEl.style.display = 'none';
  statusEl.textContent = '';
  doneView.style.display = 'none';
  formView.style.display = 'block';
});
