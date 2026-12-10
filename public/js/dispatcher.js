(async function () {
  const user = Api.requireRole('Dispatcher', 'Admin');
  if (!user) return;
  Api.topbar(user, user.role === 'Admin' ? 'Admin (dispatch view)' : 'Dispatcher');

  const $ = (id) => document.getElementById(id);
  const { esc } = Api;
  const isDispatcher = user.role === 'Dispatcher';
  let selectedId = null;

  const map = new CityMap('map');
  await map.load();

  // UC-8 A1: a person must act only while the incident is still waiting for a
  // crew to accept. Once a crew accepts (En route or later) the alert is handled.
  const needsManualAction = (incident) => incident.escalationCount >= 3 && ['Reported', 'Assigned'].includes(incident.state);

  function renderQueue(queue) {
    if (!queue.length) return '<p class="muted">No open incidents.</p>';
    return queue.map((item) => `
      <div class="item clickable ${item.id === selectedId ? 'selected' : ''}" data-id="${item.id}">
        <header>
          <strong>${item.position}. #${item.id} ${esc(item.type)}</strong>
          <span class="badge sev-${item.severity}">S${item.severity}</span>
        </header>
        <div class="meta">${esc(item.nodeName)} · waiting ${Api.formatSeconds(item.waitingSeconds)} · score ${item.priorityScore}</div>
        <div class="meta"><span class="state-${item.state.split(' ')[0]}">${esc(item.state)}</span>
          ${item.pendingTypes.length ? ` · needs <strong style="color:var(--orange)">${item.pendingTypes.map(esc).join(', ')}</strong>` : ''}
          ${needsManualAction(item) ? ' · <span class="badge sev-5">⚠ Manual action</span>'
    : item.escalationCount ? ` · <span class="badge sev-4">▲ Escalated ×${item.escalationCount}</span>` : ''}</div>
      </div>`).join('');
  }

  // Units grouped by the location they are at now, with free/total per type.
  // Click a location to list its vehicles; open groups stay open across refreshes.
  const UNIT_TYPES = ['Ambulance', 'Fire Truck', 'Police Vehicle'];
  const openUnitGroups = new Set();
  $('units').addEventListener('toggle', (event) => {
    const node = event.target.dataset && event.target.dataset.node;
    if (!node) return;
    if (event.target.open) openUnitGroups.add(node); else openUnitGroups.delete(node);
  }, true);

  function typeCounts(list) {
    return UNIT_TYPES.map((type) => {
      const ofType = list.filter((u) => u.type === type && u.enabled);
      if (!ofType.length) return '';
      const free = ofType.filter((u) => u.status === 'Available').length;
      return `<span class="unit-count" title="${esc(type)}: ${free} free of ${ofType.length}">
        <span class="dot" style="background:${CityMap.UNIT_COLORS[type]}"></span>
        <span style="color:${free ? 'var(--teal)' : 'var(--orange)'}">${free}</span>/${ofType.length}</span>`;
    }).join('');
  }

  function renderUnits(units) {
    const byNode = new Map();
    for (const u of units) {
      if (!byNode.has(u.nodeName)) byNode.set(u.nodeName, []);
      byNode.get(u.nodeName).push(u);
    }
    const groups = [...byNode].sort(([a], [b]) => a.localeCompare(b)).map(([node, list]) => `
      <details class="unit-group" data-node="${esc(node)}" ${openUnitGroups.has(node) ? 'open' : ''}>
        <summary class="unit-row"><span>${esc(node)}</span><span class="unit-counts">${typeCounts(list)}</span></summary>
        ${list.map((u) => `
          <div class="unit-row unit-detail">
            <span><span class="dot" style="background:${CityMap.UNIT_COLORS[u.type]}"></span>${esc(u.name)}</span>
            <span style="color:${!u.enabled ? 'var(--muted)' : u.status === 'Busy' ? 'var(--orange)' : 'var(--teal)'}">
              ${u.enabled ? esc(u.status) : 'Disabled'}</span>
          </div>`).join('')}
      </details>`).join('');
    return `<div class="unit-row unit-total"><strong>Whole city</strong><span class="unit-counts">${typeCounts(units)}</span></div>
      <p class="muted" style="font-size:.8rem;margin:.3rem 0">Free / total at each location. Click a location to see its vehicles.</p>
      ${groups}`;
  }

  function renderHospitals(hospitals) {
    return hospitals.map((h) => `
      <div class="unit-row">
        <span>${esc(h.name)}</span><span class="muted">${esc(h.nodeName)}</span>
        <span style="color:${h.freeBeds ? 'var(--teal)' : 'var(--red)'}">${h.freeBeds}/${h.totalBeds} free</span>
      </div>`).join('');
  }

  async function renderDetail() {
    if (!selectedId) return;
    try {
      const [{ incident }, { events }] = await Promise.all([
        Api.call('GET', `/api/incidents/${selectedId}`),
        Api.call('GET', `/api/incidents/${selectedId}/events`),
      ]);
      const open = !['Resolved', 'Cancelled'].includes(incident.state);
      const hasPending = incident.requirements.some((r) => r.pending);
      const canOverride = isDispatcher && ['Reported', 'Assigned', 'En route'].includes(incident.state);
      if (overrideOpen && overrideOpen.incidentId === incident.id) return; // keep the open override form intact
      $('detail').innerHTML = `
        <h2>#${incident.id} ${esc(incident.type)} <span class="badge sev-${incident.severity}">Severity ${incident.severity}</span></h2>
        <div class="meta">${esc(incident.nodeName)} · reported ${Api.formatTime(incident.createdAt)}</div>
        ${incident.isGuest ? `<div class="meta">Reported by guest <strong>${esc(incident.guestName)}</strong> · <a href="tel:${esc(incident.guestPhone)}">${esc(incident.guestPhone)}</a></div>` : ''}
        <p style="margin:.5rem 0">${esc(incident.description)}</p>
        <div>Status: <strong class="state-${incident.state.split(' ')[0]}">${esc(incident.state)}</strong></div>
        ${incident.escalationCount ? `<div class="meta">Escalated ${incident.escalationCount}× (severity was ${incident.initialSeverity})${needsManualAction(incident) ? ' – <strong style="color:var(--red)">manual action required</strong>' : ''}</div>` : ''}
        ${incident.deadlineAt ? `<div class="meta">Escalates in <strong data-deadline="${esc(incident.deadlineAt)}"></strong> unless accepted</div>` : ''}
        <h3 style="margin-top:.75rem">Required units</h3>
        <ul style="margin:0;padding-left:1.1rem">${incident.requirements.map((r) => `<li>${esc(r.requiredType)} – ${r.pending
    ? `<span style="color:var(--orange)">waiting for a free unit</span>${canOverride ? ` <button class="small" data-assign="${esc(r.requiredType)}">Assign manually</button>` : ''}`
    : 'assigned'}</li>`).join('')}</ul>
        <h3 style="margin-top:.75rem">Assignments</h3>
        ${incident.assignments.length ? `<ul style="margin:0;padding-left:1.1rem">${incident.assignments.map((a) =>
    `<li>${esc(a.unitName)} – ${esc(a.state)}, ETA ${Api.formatSeconds(a.etaSeconds)}
      ${canOverride && ['Assigned', 'En route'].includes(a.state) ? ` <button class="small" data-reassign="${a.id}" data-type="${esc(a.requiredType)}">Reassign</button>` : ''}</li>`).join('')}</ul>`
    : '<p class="muted">None yet</p>'}
        <div id="override-panel"></div>
        ${incident.hospitalName ? `<div class="meta" style="margin-top:.5rem">Hospital: <strong>${esc(incident.hospitalName)}</strong></div>` : ''}
        ${isDispatcher && open ? `<div class="row" style="margin-top:.75rem">
          ${hasPending ? '<button class="primary small" id="retry">Retry dispatch</button>' : ''}
          ${incident.state === 'On scene' ? '<button class="primary small" id="resolve">Resolve incident</button>' : ''}
          <button class="danger small" id="cancel">Cancel incident</button>
          <button class="danger small" id="false-report">Mark as false report</button></div>` : ''}
        <div id="detail-msg" class="banner hidden"></div>
        <h3 style="margin-top:.75rem">History</h3>
        <ul style="margin:0;padding-left:1.1rem;font-size:.82rem">${events.map((e) =>
    `<li>${Api.formatTime(e.timestamp)} <strong>${esc(e.eventType)}</strong> – ${esc(e.actor)}</li>`).join('')}</ul>`;

      if ($('retry')) $('retry').addEventListener('click', () => act('POST', `/api/incidents/${incident.id}/dispatch`));
      if ($('resolve')) $('resolve').addEventListener('click', () => act('PATCH', `/api/incidents/${incident.id}/resolve`));
      $('detail').querySelectorAll('[data-assign]').forEach((b) => b.addEventListener('click', () =>
        openOverride(incident, b.dataset.assign, null)));
      $('detail').querySelectorAll('[data-reassign]').forEach((b) => b.addEventListener('click', () =>
        openOverride(incident, b.dataset.type, Number(b.dataset.reassign))));
      tickCountdowns();
      if ($('false-report')) {
        $('false-report').addEventListener('click', () => {
          if (window.confirm(`Mark incident #${incident.id} as a false report? It will be cancelled and its units freed.`)) {
            act('PATCH', `/api/incidents/${incident.id}/cancel`, { reason: 'False report' });
          }
        });
      }
      if ($('cancel')) {
        $('cancel').addEventListener('click', () => {
          const reason = window.prompt('Reason for cancelling?');
          if (reason !== null) act('PATCH', `/api/incidents/${incident.id}/cancel`, { reason });
        });
      }
    } catch (error) {
      $('detail').innerHTML = `<h2>Incident details</h2><div class="banner error">${esc(error.message)}</div>`;
    }
  }

  // UC-7: free units of the needed type ranked by ETA, plus a required reason.
  let overrideOpen = null;

  async function openOverride(incident, type, assignmentId) {
    overrideOpen = null;
    let candidates;
    try {
      ({ candidates } = await Api.call('GET', `/api/incidents/${incident.id}/candidates?type=${encodeURIComponent(type)}`));
    } catch (error) {
      Api.toast(error.message, 'critical');
      return;
    }
    overrideOpen = { incidentId: incident.id };
    $('override-panel').innerHTML = `
      <div class="item" style="margin-top:.8rem">
        <strong>${assignmentId ? 'Replace unit' : `Assign a ${esc(type)}`}</strong>
        ${candidates.length ? `<div style="margin-top:.4rem">${candidates.map((c, i) => `
          <label style="display:flex;gap:.5rem;align-items:center;margin:.25rem 0;color:var(--text)">
            <input type="radio" name="cand" value="${c.unitId}" ${i === 0 ? 'checked' : ''} style="width:auto">
            ${esc(c.name)} <span class="muted">– ETA ${Api.formatSeconds(c.etaSeconds)}${i === 0 ? ' (nearest)' : ''}</span>
          </label>`).join('')}</div>
          <label for="override-reason">Reason (required)</label>
          <input id="override-reason" maxlength="300" placeholder="e.g. AMB-1 reported a breakdown">
          <div class="field-error" id="override-error"></div>
          <div class="row" style="margin-top:.6rem"><button class="primary small" id="override-go">Confirm</button>
          <button class="small" id="override-cancel">Cancel</button></div>`
    : `<p class="muted">No free ${esc(type)} can reach this incident right now.</p>
          <button class="small" id="override-cancel">Close</button>`}
      </div>`;
    $('override-cancel').addEventListener('click', () => { overrideOpen = null; renderDetail(); });
    if (!$('override-go')) return;
    $('override-reason').focus();
    $('override-go').addEventListener('click', async () => {
      const unitId = Number($('override-panel').querySelector('input[name="cand"]:checked').value);
      try {
        await Api.call('POST', `/api/incidents/${incident.id}/override`, {
          unitId, reason: $('override-reason').value, ...(assignmentId ? { assignmentId } : {}),
        });
        overrideOpen = null;
        Api.toast('Assignment updated', 'info');
        await refresh();
      } catch (error) {
        $('override-error').textContent = (error.details && error.details.reason) || error.message;
      }
    });
  }

  // Live countdown to the escalation deadline (Appendix B).
  function tickCountdowns() {
    document.querySelectorAll('[data-deadline]').forEach((el) => {
      const left = (Date.parse(el.dataset.deadline) - Date.now()) / 1000;
      el.textContent = left > 0 ? Api.formatSeconds(left) : 'now';
      el.style.color = left < 30 ? 'var(--red)' : '';
    });
  }
  setInterval(tickCountdowns, 1000);

  async function act(method, path, body) {
    try {
      const result = await Api.call(method, path, body);
      await refresh();
      if (result.unavailable && result.unavailable.length) {
        $('detail-msg').textContent = `No free unit for: ${result.unavailable.join(', ')}`;
        $('detail-msg').className = 'banner error';
      }
    } catch (error) {
      $('detail-msg').textContent = error.message;
      $('detail-msg').className = 'banner error';
    }
  }

  function select(id) {
    selectedId = id;
    overrideOpen = null;
    document.querySelectorAll('#queue .item').forEach((el) => el.classList.toggle('selected', Number(el.dataset.id) === id));
    renderDetail();
  }

  $('queue').addEventListener('click', (event) => {
    const item = event.target.closest('.item');
    if (item) select(Number(item.dataset.id));
  });

  async function refresh() {
    try {
      const [{ queue }, { units }, { hospitals }, { incidents }] = await Promise.all([
        Api.call('GET', '/api/queue'),
        Api.call('GET', '/api/units'),
        Api.call('GET', '/api/hospitals'),
        Api.call('GET', '/api/incidents'),
      ]);
      const open = incidents.filter((i) => !['Resolved', 'Cancelled'].includes(i.state));
      $('queue').innerHTML = renderQueue(queue);
      $('units').innerHTML = renderUnits(units);
      $('hospitals').innerHTML = renderHospitals(hospitals);
      map.setIncidents(open, { onClick: (incident) => select(incident.id) });
      map.setUnits(units);
      map.setRoutes(open.flatMap((i) => i.assignments
        .filter((a) => !['Resolved', 'Cancelled'].includes(a.state))
        .map((a) => ({ nodes: a.route, type: a.unitType }))));
      await renderDetail();
    } catch (error) {
      $('live').textContent = error.message;
    }
  }

  // Live updates (FR-8, NFR-11): new incidents and alerts appear without a refresh.
  const reload = Api.debounce(refresh);
  Api.live({
    'incident:created': (p) => { Api.toast(`New incident #${p.incidentId} reported`, 'info'); reload(); },
    'incident:assigned': reload,
    'incident:state': reload,
    'incident:escalated': (p) => { Api.toast(`Incident #${p.incidentId} escalated`, 'critical'); reload(); },
    'alert:dispatcher': (p) => { Api.toast(p.message, p.level); reload(); },
    'hospital:beds': reload,
    'unit:position': (p) => map.moveUnit(p),
  }, refresh);
  // Waiting times and priority scores grow with time, so refresh them now and then.
  setInterval(refresh, 30000);
}());
