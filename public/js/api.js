// Shared helpers: session, API calls and safe HTML output.
(function () {
  const KEY = 'rescuelink.session';

  // Where each role lands after login.
  const ROLE_PAGES = {
    Citizen: '/citizen.html', Dispatcher: '/dispatcher.html', 'Unit Crew': '/crew.html', Admin: '/admin.html',
  };

  function getSession() {
    try { return JSON.parse(sessionStorage.getItem(KEY)); } catch { return null; }
  }

  function setSession(session) {
    sessionStorage.setItem(KEY, JSON.stringify(session));
  }

  function logout() {
    sessionStorage.removeItem(KEY);
    window.location.href = '/login.html';
  }

  // Calls the API with the saved token. Throws an Error that carries the
  // server's message and per-field details; a 401 sends the user to login.
  async function call(method, path, body, extraHeaders = {}) {
    const session = getSession();
    const headers = { 'Content-Type': 'application/json', ...extraHeaders };
    if (session) headers.Authorization = `Bearer ${session.token}`;

    let res;
    try {
      res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new Error('Cannot reach the server. Check your connection.');
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && session && !path.startsWith('/api/auth/login')) logout();
    if (!res.ok) {
      const error = new Error(data.error || 'Something went wrong');
      error.status = res.status;
      error.details = data.details || {};
      throw error;
    }
    return data;
  }

  // Requires a logged-in user with one of the roles, otherwise goes to login.
  function requireRole(...roles) {
    const session = getSession();
    if (!session || !roles.includes(session.user.role)) {
      window.location.href = '/login.html';
      return null;
    }
    return session.user;
  }

  // Escapes text for use inside HTML (NFR-9). Always use this for user data.
  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function formatSeconds(total) {
    const s = Math.max(0, Math.round(total));
    return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
  }

  function formatTime(iso) {
    return iso ? new Date(iso).toLocaleTimeString() : '';
  }

  const NAV = {
    Dispatcher: [['/dispatcher.html', 'Dispatch'], ['/analytics.html', 'Analytics']],
    Admin: [['/admin.html', 'Admin'], ['/dispatcher.html', 'Dispatch view'], ['/analytics.html', 'Analytics']],
  };

  function topbar(user, subtitle) {
    const links = (NAV[user.role] || []).map(([href, label]) =>
      `<a href="${href}" class="${window.location.pathname === href ? 'active' : ''}">${label}</a>`).join('');
    document.getElementById('topbar').innerHTML = `
      <div class="brand">Rescue<span>Link</span> <span class="muted" style="font-weight:400">${esc(subtitle)}</span></div>
      ${links ? `<nav class="nav">${links}</nav>` : ''}
      <div class="who"><span>${esc(user.name)} · ${esc(user.role)}</span>
      <button class="small" id="logout">Log out</button></div>`;
    document.getElementById('logout').addEventListener('click', logout);
  }

  // Live updates over Socket.IO (FR-8). `handlers` maps event names to
  // callbacks; `onSync` runs straight away (so the page works even if the live
  // connection cannot be made) and again on every reconnect, reloading the
  // latest state after a dropped connection (UC-6 A1).
  function live(handlers, onSync) {
    const session = getSession();
    const status = document.getElementById('live');
    if (onSync) onSync();
    let connectedBefore = false;
    const socket = io({ auth: { token: session.token } });
    socket.on('connect', () => {
      if (status) status.textContent = status.dataset.on || '● live';
      if (onSync && connectedBefore) onSync();
      connectedBefore = true;
    });
    socket.on('disconnect', () => { if (status) status.textContent = '○ reconnecting…'; });
    socket.on('connect_error', (err) => {
      if (err.message === 'unauthorized') logout();
      if (status) status.textContent = '○ offline';
    });
    for (const [event, handler] of Object.entries(handlers)) socket.on(event, handler);
    return socket;
  }

  // Batches bursts of events into one reload.
  function debounce(fn, ms = 250) {
    let timer;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), ms);
    };
  }

  function toast(message, level = 'warning') {
    let box = document.getElementById('toasts');
    if (!box) {
      box = document.createElement('div');
      box.id = 'toasts';
      document.body.append(box);
    }
    const item = document.createElement('div');
    item.className = `toast ${level}`;
    item.setAttribute('role', 'alert');
    item.textContent = message;
    box.append(item);
    setTimeout(() => item.remove(), 8000);
  }

  window.Api = {
    ROLE_PAGES, getSession, setSession, logout, call, requireRole, esc, formatSeconds, formatTime, topbar,
    live, debounce, toast,
  };
})();
