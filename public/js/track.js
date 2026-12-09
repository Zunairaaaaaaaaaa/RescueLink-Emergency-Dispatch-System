// Private tracking page for a guest report. The code lives in the URL
// fragment (after "#"), which browsers never send to the server, and is passed
// to the API in a request header, so it never appears in any request URL.
(async function () {
  const $ = (id) => document.getElementById(id);
  const { esc } = Api;

  // Accepts a bare code or a full link pasted by the user.
  const extractCode = (text) => {
    const value = decodeURIComponent(String(text || '').trim());
    const match = value.match(/#([A-Za-z0-9_-]{16,64})$/) || value.match(/^([A-Za-z0-9_-]{16,64})$/);
    return match ? match[1] : null;
  };

  const code = extractCode(window.location.hash.slice(1));

  if (!code) {
    $('lookup').hidden = false;
    const recent = GuestReports.list();
    $('lookup-recent').innerHTML = recent.length ? `<h2 style="margin-top:1.2rem">Reports from this device</h2>${recent.map((r) => `
      <a class="recent-item" href="${esc(GuestReports.trackUrl(r.code))}">
        <span><strong>#${r.id} · ${esc(r.type)}</strong><small>${esc(r.nodeName)} · ${esc(new Date(r.createdAt).toLocaleString())}</small></span>
        <span aria-hidden="true">→</span></a>`).join('')}` : '';
    $('lookup-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const entered = extractCode($('lookup-code').value);
      if (entered) {
        window.location.hash = entered;
        window.location.reload();
      } else {
        $('lookup-code').setCustomValidity('That does not look like a RescueLink tracking link.');
        $('lookup-code').reportValidity();
        $('lookup-code').setCustomValidity('');
      }
    });
    return;
  }

  $('tracker').hidden = false;
  const api = (method, suffix = '') => Api.call(method, `/api/public/track${suffix}`, undefined, { 'X-Tracking-Code': code });
  const map = new CityMap('map', { showRoads: false, publicNodes: true });
  await map.load();

  const STATE_TEXT = {
    Reported: 'Finding the nearest unit',
    Assigned: 'Help assigned',
    'En route': 'Help is on the way',
    'On scene': 'Responders on scene',
    Resolved: 'Resolved',
    Cancelled: 'Cancelled',
  };
  const etas = new Map();
  let incident = null;

  function render() {
    const sev = ReportForm.SEVERITIES[incident.severity - 1];
    document.title = `RescueLink – Report #${incident.id}`;
    $('t-sev').textContent = `Severity ${incident.severity} · ${sev.label}`;
    $('t-sev').className = `badge sev-${incident.severity}`;
    $('t-title').textContent = `#${incident.id} · ${incident.type}`;
    $('t-meta').textContent = `${incident.nodeName} · reported ${new Date(incident.createdAt).toLocaleString()}`;
    $('t-state').textContent = STATE_TEXT[incident.state] || incident.state;
    $('t-state').className = `big-state state-${incident.state.split(' ')[0]}`;

    // Soonest arrival among units on the way
    const moving = incident.assignments.filter((a) => ['Assigned', 'En route'].includes(a.state));
    const soonest = moving.map((a) => (etas.has(a.unitId) ? etas.get(a.unitId) : a.etaSeconds)).sort((a, b) => a - b)[0];
    $('t-eta').textContent = soonest === undefined ? '' : soonest === 0 ? 'Arriving now' : `First unit in about ${Api.formatSeconds(soonest)}`;

    $('t-progress').innerHTML = ReportForm.progressHtml(incident);
    $('t-responders').innerHTML = ReportForm.respondersHtml(incident, etas)
      || '<p class="muted">Finding the nearest available unit…</p>';
    $('cancel').hidden = !incident.canCancel;

    const open = !['Resolved', 'Cancelled'].includes(incident.state);
    map.setIncidents(open ? [incident] : []);
    map.setRoutes(ReportForm.routesOf([incident]));
  }

  let fitted = false;
  async function load() {
    try {
      ({ incident } = await api('GET'));
      render();
      if (!fitted) {
        const node = map.nodes.get(incident.node);
        if (node) map.map.setView([node.latitude, node.longitude], 14);
        fitted = true;
      }
    } catch (error) {
      $('tracker').innerHTML = `<div class="card lookup"><h1>Report not found</h1>
        <p class="muted">${esc(error.message)}. Check that you copied the whole link.</p>
        <a class="button-link" href="/track.html">Try another link</a></div>`;
    }
  }

  $('copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      Api.toast('Link copied', 'info');
    } catch {
      window.prompt('Copy this link:', window.location.href);
    }
  });

  $('cancel').addEventListener('click', async () => {
    if (!window.confirm('Cancel this emergency report?')) return;
    try {
      ({ incident } = await api('PATCH', '/cancel'));
      render();
    } catch (error) {
      $('t-message').textContent = error.message;
      $('t-message').className = 'banner error';
    }
  });

  await load();

  // Live updates for this report only: the socket authenticates with the code.
  const reload = Api.debounce(load);
  const socket = io({ auth: { trackingCode: code } });
  socket.on('connect', () => { $('live').textContent = 'Live'; load(); });
  socket.on('disconnect', () => { $('live').textContent = 'reconnecting…'; });
  socket.on('incident:state', reload);
  socket.on('incident:assigned', reload);
  socket.on('incident:escalated', reload);
  socket.on('unit:position', (p) => {
    map.moveUnit(p);
    etas.set(p.unitId, p.remainingSeconds);
    if (p.arrived) reload();
    else if (incident) render();
  });
}());
