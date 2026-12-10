// Remembers this device's guest reports so the person can reopen their
// tracking links. Stored only in this browser; the page works without it.
(function () {
  const KEY = 'rescuelink.guestReports';
  const MAX = 10;

  function list() {
    try {
      const items = JSON.parse(localStorage.getItem(KEY));
      return Array.isArray(items) ? items : [];
    } catch {
      return [];
    }
  }

  function add(entry) {
    const items = [entry, ...list().filter((i) => i.code !== entry.code)].slice(0, MAX);
    try { localStorage.setItem(KEY, JSON.stringify(items)); } catch { /* storage unavailable */ }
  }

  // The code goes after "#", so it is never sent to the server in a URL.
  const trackUrl = (code) => `/track.html#${encodeURIComponent(code)}`;

  window.GuestReports = { list, add, trackUrl };
}());
