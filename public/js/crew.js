// UC-5: the crew sees its assignment, accepts it, reports arrival and resolves.
(async function () {
  const user = Api.requireRole('Unit Crew');
  if (!user) return;
  Api.topbar(user, 'Unit crew');

  const $ = (id) => document.getElementById(id);
  const { esc } = Api;
  const map = new CityMap('map');
  await map.load();

  let current = null;
  let remaining = null;

  const NEXT = {
    Assigned: { state: 'En route', label: 'Accept assignment' },
    'En route': { state: 'On scene', label: 'Arrived – on scene' },
    'On scene': { state: 'Resolved', label: 'Job complete – resolve' },
  };

  function render() {
    const { unit, assignment, incident } = current;
    $('unit-title').firstChild.textContent = `${unit.name} (${unit.type}) `;

    if (!assignment) {
      $('assignment').innerHTML = '<p class="muted">No active assignment. Stand by – you will be alerted here.</p>';
      map.setRoutes([]);
      map.setIncidents([]);
      const node = map.nodes.get(unit.currentNode);
      if (node) map.setUnits([{ ...unit, latitude: node.latitude, longitude: node.longitude }]);
      return;
    }

    const next = NEXT[assignment.state];
    const waitingToArrive = assignment.state === 'En route' && !assignment.arrived;
    const eta = assignment.state === 'En route'
      ? `<div class="eta">${assignment.arrived ? 'Arrived' : Api.formatSeconds(remaining ?? assignment.etaSeconds)}</div>
         <div class="muted">${assignment.arrived ? 'Confirm when on scene' : 'time to incident'}</div>` : '';

    $('assignment').innerHTML = `
      <div class="item">
        <header><strong>#${incident.id} ${esc(incident.type)}</strong>
          <span class="badge sev-${incident.severity}">Severity ${incident.severity}</span></header>
        <div class="meta">${esc(incident.nodeName)} · needed: ${esc(assignment.requiredType)}</div>
        <p style="margin:.5rem 0">${esc(incident.description)}</p>
        <div>Assignment: <strong>${esc(assignment.state)}</strong> · Incident: ${esc(incident.state)}</div>
        ${incident.hospitalName ? `<div class="meta">Hospital: <strong>${esc(incident.hospitalName)}</strong></div>` : ''}
      </div>
      ${eta}
      <div class="big-actions">
        ${next ? `<button class="primary" id="advance" ${waitingToArrive ? 'disabled' : ''}>${next.label}</button>` : ''}
      </div>`;

    if ($('advance')) $('advance').addEventListener('click', () => advance(next.state));

    map.setIncidents([incident]);
    map.setRoutes([{ nodes: assignment.route, type: unit.type }]);
    if (assignment.state !== 'En route' || assignment.arrived) {
      const node = map.nodes.get(unit.currentNode);
      if (node) map.moveUnit({ unitId: unit.id, unitName: unit.name, unitType: unit.type, latitude: node.latitude, longitude: node.longitude });
    }
  }

  async function advance(state) {
    $('message').classList.add('hidden');
    try {
      current = await Api.call('PATCH', `/api/assignments/${current.assignment.id}/status`, { state });
      remaining = null;
      render();
    } catch (error) {
      $('message').textContent = error.message;
      $('message').className = 'banner error';
    }
  }

  async function load() {
    try {
      current = await Api.call('GET', '/api/assignments/mine');
      render();
    } catch (error) {
      $('assignment').innerHTML = `<div class="banner error">${esc(error.message)}</div>`;
    }
  }

  const reload = Api.debounce(load);
  Api.live({
    'incident:assigned': () => { Api.toast('New assignment received', 'critical'); reload(); },
    'incident:state': reload,
    'unit:position': (p) => {
      if (!current || p.unitId !== current.unit.id) return;
      map.moveUnit(p);
      remaining = p.remainingSeconds;
      if (p.arrived) reload();
      else if (current.assignment) render();
    },
  }, load);
}());
