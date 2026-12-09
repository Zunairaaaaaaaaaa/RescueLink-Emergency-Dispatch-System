(function () {
  const existing = Api.getSession();
  if (existing && Api.ROLE_PAGES[existing.user.role]) {
    window.location.href = Api.ROLE_PAGES[existing.user.role];
    return;
  }

  const $ = (id) => document.getElementById(id);
  let mode = 'login';

  // Separate sign-in option per role. The server checks the account really
  // has the chosen role. Only citizens can create their own account.
  const ROLE_TEXT = {
    Citizen: { title: 'Citizen sign in', sub: 'Optional: keep all your reports in one place. No account is needed to report an emergency.' },
    Dispatcher: { title: 'Dispatcher sign in', sub: 'Open the control room: priority queue, live map and alerts.' },
    'Unit Crew': { title: 'Unit crew sign in', sub: 'See your assignment and update its status on the road.' },
    Admin: { title: 'Administrator sign in', sub: 'Manage users, units, hospitals, the city map and audit log.' },
  };
  const ROLE_KEY = 'rescuelink.signinRole';
  let selectedRole = 'Citizen';
  try { selectedRole = localStorage.getItem(ROLE_KEY) || 'Citizen'; } catch { /* storage unavailable */ }
  if (!ROLE_TEXT[selectedRole]) selectedRole = 'Citizen';

  // Decorative live-dispatch scene on a real street map of Islamabad: an
  // incident pin with units driving to it, synced with the floating card.
  try {
    heroScene();
  } catch { /* the page still works without the background map */ }

  function heroScene() {
    const map = L.map('hero-map', {
      zoomControl: false, attributionControl: false, dragging: false, scrollWheelZoom: false,
      doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false,
    });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, className: 'dark-tiles' }).addTo(map);

    const incident = [33.6960, 73.0690]; // G-7 Sitara Market
    const routes = {
      amb: { color: '#2bb3a3', seconds: 42, path: [[33.7060, 73.0880], [33.7010, 73.0790], incident],
        icon: '<path d="M10 4h4v6h6v4h-6v6h-4v-6H4v-4h6z"/>' },
      fire: { color: '#e5534b', seconds: 58, path: [[33.7297, 73.0752], [33.7208, 73.0565], [33.7090, 73.0620], incident],
        icon: '<path d="M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-5 3-7 0 3 1 4 3 4-1-3 0-6 0-9z"/>' },
    };

    const bounds = L.latLngBounds([incident, ...routes.amb.path, ...routes.fire.path]);
    const width = document.querySelector('.auth-hero').clientWidth;
    map.fitBounds(bounds, { animate: false, paddingTopLeft: [Math.round(width * 0.58), 250], paddingBottomRight: [50, 70] });

    L.marker(incident, {
      icon: L.divIcon({
        className: '', iconSize: [34, 44], iconAnchor: [17, 42],
        html: '<div class="map-pin pulse" style="--c:#f0883e"><div class="pin-head"><svg viewBox="0 0 24 24" width="15" height="15" fill="#fff"><path d="M12 3l10 17H2zm-1 6v5h2V9zm0 7v2h2v-2z"/></svg></div></div>',
      }),
    }).addTo(map);

    const movers = Object.values(routes).map((r) => {
      L.polyline(r.path, { color: r.color, weight: 10, opacity: 0.18, lineCap: 'round' }).addTo(map);
      L.polyline(r.path, { color: r.color, weight: 3, opacity: 0.95, dashArray: '2 8', className: 'route-flow' }).addTo(map);
      const marker = L.marker(r.path[0], {
        icon: L.divIcon({
          className: '', iconSize: [30, 30], iconAnchor: [15, 15],
          html: `<div class="unit-marker" style="--c:${r.color}"><svg viewBox="0 0 24 24" width="14" height="14" fill="#fff">${r.icon}</svg></div>`,
        }),
      }).addTo(map);
      return { ...r, marker };
    });

    // Position along a polyline by fraction travelled (0..1).
    const along = (path, t) => {
      const legs = path.slice(1).map((p, i) => map.distance(path[i], p));
      let left = legs.reduce((a, b) => a + b, 0) * t;
      for (let i = 0; i < legs.length; i += 1) {
        if (left <= legs[i]) {
          const f = legs[i] ? left / legs[i] : 0;
          return [path[i][0] + (path[i + 1][0] - path[i][0]) * f, path[i][1] + (path[i + 1][1] - path[i][1]) * f];
        }
        left -= legs[i];
      }
      return path[path.length - 1];
    };

    const clock = (s) => `${Math.floor(s / 60)}:${String(Math.ceil(s % 60)).padStart(2, '0')}`.replace(':60', ':59');
    const SCENE_SECONDS = 14; // one loop, compressed from the units' real ETAs
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const start = performance.now();

    function frame(now) {
      const t = reduceMotion ? 0.6 : ((now - start) / 1000 % (SCENE_SECONDS + 2)) / SCENE_SECONDS;
      const progress = Math.min(1, t);
      const slowest = Math.max(...movers.map((m) => m.seconds));
      for (const m of movers) {
        // Each unit arrives in proportion to its own ETA
        const share = Math.min(1, progress * (slowest / m.seconds));
        m.marker.setLatLng(along(m.path, share));
        const left = Math.max(0, m.seconds * (1 - share));
        const el = document.getElementById(m === movers[0] ? 'eta-amb' : 'eta-fire');
        if (el) el.textContent = left > 0 ? clock(left) : 'On scene';
      }
      const bar = document.getElementById('dc-progress');
      if (bar) bar.style.width = `${progress * 100}%`;
      if (!reduceMotion) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  function setMode(next) {
    mode = next;
    const signup = mode === 'signup';
    $('tab-login').classList.toggle('active', !signup);
    $('tab-signup').classList.toggle('active', signup);
    $('tab-login').setAttribute('aria-selected', String(!signup));
    $('tab-signup').setAttribute('aria-selected', String(signup));
    $('name-wrap').classList.toggle('hidden', !signup);
    $('strength').classList.toggle('hidden', !signup);
    $('auth-title').textContent = signup ? 'Create your citizen account' : ROLE_TEXT[selectedRole].title;
    $('auth-sub').textContent = signup
      ? 'Citizens can report emergencies and follow help as it arrives.'
      : ROLE_TEXT[selectedRole].sub;
    $('submit').textContent = submitLabel();
    $('password').autocomplete = signup ? 'new-password' : 'current-password';
    clearMessages();
    updateStrength();
  }

  function submitLabel() {
    if (mode === 'signup') return 'Create account';
    return `Sign in as ${selectedRole === 'Unit Crew' ? 'unit crew' : selectedRole.toLowerCase()}`;
  }

  function clearMessages() {
    $('message').classList.add('hidden');
    document.querySelectorAll('.field-error').forEach((el) => { el.textContent = ''; });
  }

  // Mirrors the server's password rule (UC-1 A2) as the user types.
  function updateStrength() {
    const value = $('password').value;
    const rules = { length: value.length >= 8, letter: /[A-Za-z]/.test(value), number: /\d/.test(value) };
    document.querySelectorAll('#strength li').forEach((li) => li.classList.toggle('ok', rules[li.dataset.rule]));
  }

  function showError(error) {
    clearMessages();
    let shown = false;
    for (const [field, text] of Object.entries(error.details || {})) {
      const el = document.querySelector(`.field-error[data-for="${field}"]`);
      if (el) { el.textContent = text; shown = true; }
    }
    if (!shown) {
      $('message').textContent = error.message;
      $('message').className = 'banner error';
    }
  }

  async function login(email, password) {
    const { token, user } = await Api.call('POST', '/api/auth/login', { email, password, role: selectedRole });
    Api.setSession({ token, user });
    window.location.href = Api.ROLE_PAGES[user.role];
  }

  function selectRole(role) {
    selectedRole = role;
    try { localStorage.setItem(ROLE_KEY, role); } catch { /* storage unavailable */ }
    document.querySelectorAll('#roles [data-role]').forEach((card) =>
      card.setAttribute('aria-checked', String(card.dataset.role === role)));
    // Staff accounts are created by an admin, so only citizens can sign up
    const citizen = role === 'Citizen';
    $('tab-signup').classList.toggle('hidden', !citizen);
    document.querySelector('.segmented').classList.toggle('hidden', !citizen);
    $('staff-note').classList.toggle('hidden', citizen);
    setMode(citizen ? mode : 'login');
  }

  $('roles').addEventListener('click', (event) => {
    const card = event.target.closest('[data-role]');
    if (card) selectRole(card.dataset.role);
  });
  selectRole(selectedRole);

  $('tab-login').addEventListener('click', () => setMode('login'));
  $('tab-signup').addEventListener('click', () => setMode('signup'));
  $('password').addEventListener('input', updateStrength);
  $('reveal').addEventListener('click', () => {
    const show = $('password').type === 'password';
    $('password').type = show ? 'text' : 'password';
    $('reveal').textContent = show ? 'Hide' : 'Show';
    $('reveal').setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });

  $('form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = $('email').value.trim();
    const password = $('password').value;
    $('submit').disabled = true;
    $('submit').textContent = mode === 'signup' ? 'Creating account…' : 'Signing in…';
    try {
      if (mode === 'signup') {
        await Api.call('POST', '/api/auth/signup', { name: $('name').value, email, password });
      }
      await login(email, password);
    } catch (error) {
      showError(error);
      $('submit').disabled = false;
      $('submit').textContent = submitLabel();
    }
  });
}());
