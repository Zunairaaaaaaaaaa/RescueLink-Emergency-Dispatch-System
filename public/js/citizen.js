// Signed-in citizen: report an emergency (UC-2) and see all own reports (UC-3).
(async function () {
  const user = Api.requireRole('Citizen');
  if (!user) return;
  Api.topbar(user, 'Citizen');

  const $ = (id) => document.getElementById(id);
  const { esc } = Api;
  let highlightId = null;

  const { map } = await ReportForm.mount({
    send: (values) => Api.call('POST', '/api/incidents', values),
    onSent: async ({ incident }, { reset, showMessage }) => {
      highlightId = incident.id;
      reset();
      const units = incident.assignments.map((a) => a.unitName).join(', ');
      showMessage(`Report #${incident.id} received. ${units ? `${units} assigned and on standby.` : 'Finding the nearest available unit…'}`, 'ok');
      Api.toast(`Report #${incident.id} sent`, 'info');
      await loadReports();
    },
  });

  // ---------- My reports ----------
  const etas = new Map(); // unitId -> seconds left, from live positions

  function renderReport(incident) {
    const sev = ReportForm.SEVERITIES[incident.severity - 1];
    return `
      <div class="report-card ${incident.id === highlightId ? 'new' : ''}">
        <header>
          <strong>#${incident.id} · ${esc(incident.type)}</strong>
          <span class="badge sev-${incident.severity}">${esc(sev.label)}</span>
        </header>
        <div class="meta">${esc(incident.nodeName)} · ${Api.formatTime(incident.createdAt)}</div>
        ${ReportForm.progressHtml(incident)}
        ${ReportForm.respondersHtml(incident, etas)}
        ${incident.state === 'Reported' ? `<div class="actions"><button class="danger small" data-cancel="${incident.id}">Cancel report</button></div>` : ''}
      </div>`;
  }

  let lastIncidents = [];
  async function loadReports() {
    try {
      const { incidents } = await Api.call('GET', '/api/incidents/mine');
      lastIncidents = incidents;
      $('reports').innerHTML = incidents.length
        ? incidents.map(renderReport).join('')
        : '<div class="empty">No reports yet.<br>Your submitted reports will appear here.</div>';
      // Show my active incidents and their responders on the map
      map.setIncidents(incidents.filter((i) => !['Resolved', 'Cancelled'].includes(i.state)));
      map.setRoutes(ReportForm.routesOf(incidents));
    } catch (error) {
      $('live').textContent = error.message;
    }
  }

  $('reports').addEventListener('click', async (event) => {
    const id = event.target.dataset.cancel;
    if (!id || !window.confirm(`Cancel report #${id}?`)) return;
    try {
      await Api.call('PATCH', `/api/incidents/${id}/cancel`, {});
      Api.toast(`Report #${id} cancelled`, 'info');
    } catch (error) {
      Api.toast(error.message, 'critical');
    }
    await loadReports();
  });

  // Live updates (FR-8): status changes reload the list; positions move units and ETAs.
  const reload = Api.debounce(loadReports);
  Api.live({
    'incident:state': reload,
    'incident:assigned': reload,
    'unit:position': (p) => {
      map.moveUnit(p);
      etas.set(p.unitId, p.remainingSeconds);
      if (p.arrived) reload();
      else if (lastIncidents.length) $('reports').innerHTML = lastIncidents.map(renderReport).join('');
    },
  }, loadReports);
}());
