// Analytics dashboard: KPI tiles, bar charts, meters and tables built in
// plain HTML. Every chart has a hover tooltip and a table view.
(async function () {
  const user = Api.requireRole('Dispatcher', 'Admin');
  if (!user) return;
  Api.topbar(user, 'Analytics');

  const $ = (id) => document.getElementById(id);
  const { esc } = Api;
  const fmt = (n) => (n === null || n === undefined ? '–' : Api.formatSeconds(n));

  // One shared tooltip for every mark with data-tip
  const tooltip = $('tooltip');
  document.addEventListener('mousemove', (event) => {
    const target = event.target.closest('[data-tip]');
    if (!target) { tooltip.style.display = 'none'; return; }
    tooltip.textContent = target.dataset.tip;
    tooltip.style.display = 'block';
    tooltip.style.left = `${Math.min(event.clientX + 12, window.innerWidth - 250)}px`;
    tooltip.style.top = `${event.clientY + 12}px`;
  });

  const tableView = (headers, rows) => `
    <details class="table-view"><summary>Show as table</summary>
      <table class="data"><thead><tr>${headers.map((h, i) => `<th${i ? ' class="n"' : ''}>${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${i ? ' class="n"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>
    </details>`;

  // Single-series horizontal bars: value at the tip, tooltip on hover.
  function hbars(rows, label = (r) => r.key) {
    const max = Math.max(1, ...rows.map((r) => r.count));
    return `<div class="hbars">${rows.map((r) => `
      <div class="hbar">
        <span class="name">${esc(label(r))}</span>
        <div class="track"><div class="fill" style="width:${(r.count / max) * 100}%" data-tip="${esc(label(r))}: ${r.count}"></div></div>
        <span class="num">${r.count}</span>
      </div>`).join('')}</div>${tableView(['Category', 'Incidents'], rows.map((r) => [label(r), r.count]))}`;
  }

  function tile(label, value, sub) {
    return `<div class="card tile"><div class="label">${esc(label)}</div><div class="value">${esc(value)}</div>
      ${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div>`;
  }

  function renderTiles(s) {
    const r = s.responseTimes;
    $('tiles').innerHTML = [
      tile('Open incidents', s.totals.open, `${s.totals.incidents} reported in total`),
      tile('Time to assign a unit', fmt(r.toAssignment.average), `90% within ${fmt(r.toAssignment.p90)}`),
      tile('Crew acceptance time', fmt(r.toAcceptance.average), `90% within ${fmt(r.toAcceptance.p90)}`),
      tile('Time to reach scene', fmt(r.toOnScene.average), `90% within ${fmt(r.toOnScene.p90)}`),
      tile('Time to resolve', fmt(r.toResolution.average), `${r.toResolution.count} resolved in window`),
      tile('Escalations', s.escalations.total, `${s.escalations.manualActionOpen || 0} need manual action now`),
    ].join('');
  }

  function renderPerHour(perHour, generatedAt) {
    // Fill every hour of the last 24 so gaps show as zero
    const end = new Date(generatedAt);
    end.setUTCMinutes(0, 0, 0);
    const counts = Object.fromEntries(perHour.map((p) => [p.hour, p.count]));
    const hours = Array.from({ length: 24 }, (_, i) => {
      const t = new Date(end.getTime() - (23 - i) * 3_600_000);
      const key = `${t.toISOString().slice(0, 13)}:00:00Z`;
      return { label: t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), count: counts[key] || 0 };
    });
    const max = Math.max(1, ...hours.map((h) => h.count));
    $('per-hour').innerHTML = `
      <div class="columns">${hours.map((h) => `
        <div class="col" data-tip="${esc(h.label)}: ${h.count} report(s)">
          <div style="height:${h.count ? Math.max(4, (h.count / max) * 100) : 0}%"></div></div>`).join('')}</div>
      <div class="col-axis"><span>${esc(hours[0].label)}</span><span>peak ${max}</span><span>${esc(hours[23].label)}</span></div>
      ${tableView(['Hour', 'Reports'], hours.filter((h) => h.count).map((h) => [h.label, h.count]))}`;
  }

  // Two-series stack: busy (series 1) and available (series 2), with a legend.
  function renderUnits(units) {
    const max = Math.max(1, ...units.map((u) => u.busy + u.available));
    $('units').innerHTML = `
      <div class="legend-row">
        <span><span class="swatch" style="background:var(--series-1)"></span>Busy</span>
        <span><span class="swatch" style="background:var(--series-2)"></span>Available</span>
      </div>
      <div class="hbars">${units.map((u) => `
        <div class="hbar">
          <span class="name">${esc(u.type)}</span>
          <div class="track"><div class="stack" style="width:${((u.busy + u.available) / max) * 100}%">
            ${u.busy ? `<span style="flex:${u.busy};background:var(--series-1)" data-tip="${esc(u.type)}: ${u.busy} busy"></span>` : ''}
            ${u.available ? `<span style="flex:${u.available};background:var(--series-2)" data-tip="${esc(u.type)}: ${u.available} available"></span>` : ''}
          </div></div>
          <span class="num">${u.busy}/${u.busy + u.available}</span>
        </div>`).join('')}</div>
      ${tableView(['Type', 'Busy', 'Available', 'Disabled'], units.map((u) => [u.type, u.busy, u.available, u.disabled]))}`;
  }

  // Meters carry status colour plus a text label, never colour alone.
  function renderHospitals(hospitals) {
    $('hospitals').innerHTML = hospitals.map((h) => {
      const used = h.totalBeds - h.freeBeds;
      const pct = h.totalBeds ? Math.round((used / h.totalBeds) * 100) : 100;
      const [status, color] = pct >= 90 ? ['Critical', 'var(--critical)'] : pct >= 70 ? ['High', 'var(--warning)'] : ['Normal', 'var(--good)'];
      return `<div style="margin-bottom:.8rem">
        <div class="row" style="justify-content:space-between"><span style="flex:0 1 auto">${esc(h.name)}</span>
          <span class="status-label" style="flex:0 0 auto">${status} · ${used}/${h.totalBeds} beds used (${pct}%)</span></div>
        <div class="meter" data-tip="${esc(h.name)}: ${h.freeBeds} free of ${h.totalBeds}"><div style="width:${pct}%;background:${color}"></div></div>
      </div>`;
    }).join('') || '<p class="muted">No hospitals.</p>';
  }

  async function load() {
    try {
      const s = await Api.call('GET', `/api/stats?days=${$('days').value}`);
      renderTiles(s);
      $('by-type').innerHTML = hbars(s.byType);
      $('by-state').innerHTML = hbars(s.byState);
      $('by-severity').innerHTML = hbars(s.bySeverity, (r) => `Severity ${r.key}`);
      renderPerHour(s.perHour, s.generatedAt);
      renderUnits(s.units);
      renderHospitals(s.hospitals);
      $('workload').innerHTML = `<table class="data"><thead><tr><th>Unit</th><th>Type</th><th class="n">Jobs</th></tr></thead><tbody>
        ${s.unitWorkload.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.type)}</td><td class="n">${u.jobs}</td></tr>`).join('')}</tbody></table>`;
      $('locations').innerHTML = s.topLocations.length ? hbars(s.topLocations.map((l) => ({ key: l.name, count: l.count })))
        : '<p class="muted">No incidents yet.</p>';
    } catch (error) {
      $('tiles').innerHTML = `<div class="banner error">${esc(error.message)}</div>`;
    }
  }

  $('days').addEventListener('change', load);
  const reload = Api.debounce(load, 1000);
  Api.live({
    'incident:created': reload, 'incident:state': reload, 'incident:escalated': reload, 'hospital:beds': reload,
  }, load);
  setInterval(load, 60000);
}());
