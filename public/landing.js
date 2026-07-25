const passwordInput = document.getElementById('password-input');
const createBtn = document.getElementById('create-btn');
const statusEl = document.getElementById('status');

async function createSession() {
  statusEl.textContent = '';
  const password = passwordInput.value;
  if (password.length < 4) {
    statusEl.textContent = 'Password must be at least 4 characters.';
    return;
  }
  createBtn.disabled = true;
  try {
    const res = await fetch('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    if (!res.ok) throw new Error('failed');
    const data = await res.json();
    window.location.href = `/host/${data.id}`;
  } catch {
    statusEl.textContent = 'Something went wrong — try again.';
    createBtn.disabled = false;
  }
}

createBtn.addEventListener('click', createSession);
passwordInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') createSession();
});
