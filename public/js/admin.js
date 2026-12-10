// UC-9 / UC-10: admin console. Users, units and hospitals share one
// config-driven list + form; the city map and audit log have their own tabs.
(async function () {
  const user = Api.requireRole('Admin');
  if (!user) return;
  Api.topbar(user, 'Administration');

  const $ = (id) => document.getElementById(id);
  const { esc } = Api;
  let nodes = [];
  let units = [];
  let activeTab = 'users';
  let editing = null;

  const nodeOptions = () => nodes.filter((n) => n.enabled).map((n) => [n.id, n.name]);
  const nodeName = (id) => (nodes.find((n) => n.id === id) || {}).name || `#${id}`;
  const yesNo = (v) => (v === true || v === 1 ? 'Active' : 'Disabled');

  // Each entity: how to load, which columns to list, which fields to edit.
  const ENTITIES = {
    users: {
      title: 'Users', singular: 'user', path: '/api/users', load: async () => (await Api.call('GET', '/api/users')).items,
      columns: [['Name', (u) => u.name], ['Email', (u) => u.email], ['Role', (u) => u.role],
        ['Unit', (u) => (u.unitId ? (units.find((x) => x.id === u.unitId) || {}).name || u.unitId : '')], ['Status', (u) => yesNo(u.enabled)]],
      fields: [
        { name: 'name', label: 'Full name' },
        { name: 'email', label: 'Email', type: 'email' },
        { name: 'password', label: 'Password', type: 'password', hint: 'Leave empty to keep the current password', createRequired: true },
        { name: 'role', label: 'Role', type: 'select', options: () => ['Citizen', 'Dispatcher', 'Unit Crew', 'Admin'].map((r) => [r, r]) },
        { name: 'unitId', label: 'Unit (Unit Crew only)', type: 'select', number: true, empty: 'None', options: () => units.map((u) => [u.id, `${u.name} (${u.type})`]) },
      ],
    },
    units: {
      title: 'Units', singular: 'unit', path: '/api/units', load: async () => (await Api.call('GET', '/api/units')).units,
      columns: [['Name', (u) => u.name], ['Type', (u) => u.type], ['Home', (u) => nodeName(u.homeNode)],
        ['Now at', (u) => u.nodeName], ['Status', (u) => (u.enabled ? u.status : 'Disabled')]],
      fields: [
        { name: 'name', label: 'Name (e.g. AMB-4)' },
        { name: 'type', label: 'Type', type: 'select', options: () => ['Ambulance', 'Fire Truck', 'Police Vehicle'].map((t) => [t, t]) },
        { name: 'homeNode', label: 'Home station', type: 'select', number: true, options: nodeOptions },
      ],
    },
    hospitals: {
      title: 'Hospitals', singular: 'hospital', path: '/api/hospitals', load: async () => (await Api.call('GET', '/api/hospitals')).hospitals,
      columns: [['Name', (h) => h.name], ['Location', (h) => h.nodeName], ['Free / total beds', (h) => `${h.freeBeds} / ${h.totalBeds}`], ['Status', (h) => yesNo(h.enabled)]],
      fields: [
        { name: 'name', label: 'Name' },
        { name: 'node', label: 'Location', type: 'select', number: true, options: nodeOptions },
        { name: 'totalBeds', label: 'Total beds', type: 'number' },
        { name: 'freeBeds', label: 'Free beds', type: 'number' },
      ],
    },
  };

  function message(text, kind = 'ok') {
    $('message').textContent = text;
    $('message').className = `banner ${kind}`;
    if (kind === 'ok') setTimeout(() => $('message').classList.add('hidden'), 4000);
  }

  function showErrors(form, error) {
    let shown = false;
    for (const [field, text] of Object.entries(error.details || {})) {
      const el = form.querySelector(`.field-error[data-for="${field}"]`);
      if (el) { el.textContent = text; shown = true; }
    }
    if (!shown) message(error.message, 'error');
  }

  // ---------- Generic list + form ----------

  async function renderEntity() {
    const config = ENTITIES[activeTab];
    $('list-title').textContent = config.title;
    let items;
    try {
      items = await config.load();
    } catch (error) {
      message(error.message, 'error');
      return;
    }
    $('list').innerHTML = `
      <thead><tr>${config.columns.map(([h]) => `<th>${esc(h)}</th>`).join('')}<th></th></tr></thead>
      <tbody>${items.map((item) => `<tr>
        ${config.columns.map(([, get]) => `<td>${esc(get(item))}</td>`).join('')}
        <td style="white-space:nowrap"><button class="small" data-edit="${item.id}">Edit</button>
          <button class="small ${item.enabled ? 'danger' : ''}" data-toggle="${item.id}">${item.enabled ? 'Disable' : 'Enable'}</button></td>
      </tr>`).join('')}</tbody>`;
    $('list').onclick = async (event) => {
      const editId = event.target.dataset.edit;
      const toggleId = event.target.dataset.toggle;
      if (editId) renderForm(items.find((i) => i.id === Number(editId)));
      if (toggleId) {
        const item = items.find((i) => i.id === Number(toggleId));
        try {
          if (item.enabled) await Api.call('DELETE', `${config.path}/${item.id}`);
          else await Api.call('PATCH', `${config.path}/${item.id}`, { enabled: true });
          message(`${item.name} ${item.enabled ? 'disabled' : 'enabled'}.`);
          await refreshAll();
        } catch (error) {
          message(error.message, 'error');
        }
      }
    };
  }

  function renderForm(item = null) {
    const config = ENTITIES[activeTab];
    editing = item;
    $('form-title').textContent = item ? `Edit ${item.name}` : `Add ${config.singular}`;
    $('form').innerHTML = config.fields.map((f) => {
      const value = item ? item[f.name] : '';
      const id = `f-${f.name}`;
      const input = f.type === 'select'
        ? `<select id="${id}">${f.empty ? `<option value="">${esc(f.empty)}</option>` : '<option value="">Choose…</option>'}
            ${f.options().map(([v, label]) => `<option value="${esc(v)}" ${String(v) === String(value ?? '') ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>`
        : `<input id="${id}" type="${f.type || 'text'}" value="${f.type === 'password' ? '' : esc(value ?? '')}" autocomplete="off">`;
      const hint = f.hint && item ? `<div class="muted" style="font-size:.78rem">${esc(f.hint)}</div>` : '';
      return `<label for="${id}">${esc(f.label)}</label>${input}${hint}<div class="field-error" data-for="${f.name}"></div>`;
    }).join('') + `<div class="row" style="margin-top:1rem">
      <button class="primary" type="submit">${item ? 'Save changes' : `Add ${config.singular}`}</button>
      ${item ? '<button type="button" id="cancel-edit">Cancel</button>' : ''}</div>`;
    if ($('cancel-edit')) $('cancel-edit').onclick = () => renderForm();
  }

  $('form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const config = ENTITIES[activeTab];
    $('form').querySelectorAll('.field-error').forEach((el) => { el.textContent = ''; });
    const body = {};
    for (const f of config.fields) {
      const raw = $(`f-${f.name}`).value;
      if (f.type === 'password' && !raw && editing) continue;
      if (raw === '' && f.empty) { if (editing) body[f.name] = null; continue; }
      body[f.name] = f.number || f.type === 'number' ? (raw === '' ? '' : Number(raw)) : raw;
    }
    if (body.unitId === null) delete body.unitId;
    try {
      if (editing) await Api.call('PATCH', `${config.path}/${editing.id}`, body);
      else await Api.call('POST', config.path, body);
      message(`${config.singular[0].toUpperCase()}${config.singular.slice(1)} saved.`);
      renderForm();
      await refreshAll();
    } catch (error) {
      showErrors($('form'), error);
    }
  });

  // ---------- City map ----------

  let map = null;
  let pendingFrom = null;

  function fillNodeSelects() {
    const options = nodes.map((n) => `<option value="${n.id}">${esc(n.name)}${n.enabled ? '' : ' (disabled)'}</option>`).join('');
    $('road-from').innerHTML = `<option value="">Choose…</option>${options}`;
    $('road-to').innerHTML = `<option value="">Choose…</option>${options}`;
  }

  function editNode(node) {
    $('node-id').value = node ? node.id : '';
    $('node-name').value = node ? node.name : '';
    $('node-lat').value = node ? node.latitude : '';
    $('node-lng').value = node ? node.longitude : '';
    $('node-form-title').textContent = node ? `Edit ${node.name}` : 'New location';
    $('node-save').textContent = node ? 'Save location' : 'Add location';
    $('node-toggle').classList.toggle('hidden', !node);
    if (node) {
      $('node-toggle').textContent = node.enabled ? 'Disable' : 'Enable';
      $('node-toggle').className = node.enabled ? 'danger' : '';
    }
  }

  function editRoad(road) {
    $('road-id').value = road ? road.id : '';
    $('road-from').value = road ? road.fromNode : '';
    $('road-to').value = road ? road.toNode : '';
    $('road-from').disabled = Boolean(road);
    $('road-to').disabled = Boolean(road);
    $('road-seconds').value = road ? road.travelSeconds : '';
    $('road-form-title').textContent = road ? `Edit road ${nodeName(road.fromNode)} – ${nodeName(road.toNode)}` : 'New road';
    $('road-save').textContent = road ? 'Save road' : 'Add road';
    $('road-toggle').classList.toggle('hidden', !road);
    if (road) {
      $('road-toggle').textContent = road.enabled ? 'Close road' : 'Reopen road';
      $('road-toggle').className = road.enabled ? 'danger' : '';
    }
  }

  async function renderMap() {
    if (!map) {
      map = new CityMap('map', {
        onMapClick: (latlng) => {
          editNode(null);
          $('node-lat').value = latlng.lat.toFixed(5);
          $('node-lng').value = latlng.lng.toFixed(5);
          $('node-name').focus();
        },
        onNodeClick: (node) => {
          editNode(node);
          // Second node clicked: prepare a road between the two
          if (pendingFrom && pendingFrom !== node.id) {
            editRoad(null);
            $('road-from').value = pendingFrom;
            $('road-to').value = node.id;
            $('road-seconds').focus();
            pendingFrom = null;
          } else {
            pendingFrom = node.id;
          }
        },
        onRoadClick: (road) => { pendingFrom = null; editRoad(road); },
      });
    }
    // Leaflet must re-measure once the tab is visible
    setTimeout(() => map.map.invalidateSize(), 0);
    nodes = await map.load();
    fillNodeSelects();
  }

  async function saveWith(form, method, path, body, done) {
    form.querySelectorAll('.field-error').forEach((el) => { el.textContent = ''; });
    try {
      await Api.call(method, path, body);
      message('Map updated.');
      done();
      await refreshAll();
    } catch (error) {
      showErrors(form, error);
    }
  }

  $('node-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const id = $('node-id').value;
    const body = { name: $('node-name').value, latitude: $('node-lat').value, longitude: $('node-lng').value };
    saveWith($('node-form'), id ? 'PATCH' : 'POST', id ? `/api/nodes/${id}` : '/api/nodes', body, () => editNode(null));
  });
  $('node-toggle').addEventListener('click', () => {
    const node = nodes.find((n) => n.id === Number($('node-id').value));
    saveWith($('node-form'), 'PATCH', `/api/nodes/${node.id}`, { enabled: !node.enabled }, () => editNode(null));
  });
  $('node-clear').addEventListener('click', () => { pendingFrom = null; editNode(null); });

  $('road-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const id = $('road-id').value;
    const body = id
      ? { travelSeconds: $('road-seconds').value }
      : { fromNode: $('road-from').value, toNode: $('road-to').value, travelSeconds: $('road-seconds').value };
    saveWith($('road-form'), id ? 'PATCH' : 'POST', id ? `/api/roads/${id}` : '/api/roads', body, () => editRoad(null));
  });
  $('road-toggle').addEventListener('click', async () => {
    const { roads } = await Api.call('GET', '/api/roads');
    const road = roads.find((r) => r.id === Number($('road-id').value));
    saveWith($('road-form'), 'PATCH', `/api/roads/${road.id}`, { enabled: !road.enabled }, () => editRoad(null));
  });
  $('road-clear').addEventListener('click', () => editRoad(null));

  // ---------- Audit log ----------

  const EVENT_TYPES = ['INCIDENT_CREATED', 'STATE_CHANGED', 'UNIT_ASSIGNED', 'ASSIGNMENT_STATE', 'ASSIGNMENT_CANCELLED',
    'NO_UNIT_AVAILABLE', 'OVERRIDE', 'ESCALATED', 'MANUAL_ACTION_REQUIRED', 'HOSPITAL_SELECTED', 'NO_HOSPITAL_CAPACITY', 'PATIENT_DISCHARGED', 'ADMIN_CHANGE'];
  $('f-type').innerHTML += EVENT_TYPES.map((t) => `<option>${t}</option>`).join('');

  function auditQuery() {
    const params = new URLSearchParams();
    const add = (key, value) => { if (value) params.set(key, value); };
    add('eventType', $('f-type').value);
    add('incidentId', $('f-incident').value);
    add('actor', $('f-actor').value.trim());
    add('from', $('f-from').value && new Date($('f-from').value).toISOString());
    add('to', $('f-to').value && new Date($('f-to').value).toISOString());
    return params.toString();
  }

  const short = (json) => {
    if (!json) return '';
    try {
      return Object.entries(JSON.parse(json)).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ');
    } catch {
      return json;
    }
  };

  async function renderAudit() {
    try {
      const { events } = await Api.call('GET', `/api/events?limit=500&${auditQuery()}`);
      $('audit-count').textContent = `${events.length} event(s), newest first${events.length === 500 ? ' (showing the latest 500)' : ''}`;
      $('audit').innerHTML = `<thead><tr><th>Time</th><th>Event</th><th>Actor</th><th>Incident</th><th>Before</th><th>After</th></tr></thead>
        <tbody>${events.map((e) => `<tr><td style="white-space:nowrap">${esc(new Date(e.timestamp).toLocaleString())}</td>
          <td>${esc(e.eventType)}</td><td>${esc(e.actor)}</td><td>${e.incidentId ? `#${e.incidentId}` : ''}</td>
          <td class="muted">${esc(short(e.oldValue))}</td><td>${esc(short(e.newValue))}</td></tr>`).join('')}</tbody>`;
    } catch (error) {
      message(error.message, 'error');
    }
  }

  $('audit-filters').addEventListener('submit', (event) => { event.preventDefault(); renderAudit(); });

  // The CSV needs the login token, so it is fetched and saved as a file.
  $('export').addEventListener('click', async () => {
    const res = await fetch(`/api/events/export.csv?${auditQuery()}`, {
      headers: { Authorization: `Bearer ${Api.getSession().token}` },
    });
    if (!res.ok) { message('Export failed', 'error'); return; }
    const url = URL.createObjectURL(await res.blob());
    const link = Object.assign(document.createElement('a'), { href: url, download: 'rescuelink-audit-log.csv' });
    link.click();
    URL.revokeObjectURL(url);
  });

  // ---------- Tabs ----------

  async function refreshAll() {
    [{ nodes }, { units }] = await Promise.all([Api.call('GET', '/api/nodes'), Api.call('GET', '/api/units')]);
    if (ENTITIES[activeTab]) await renderEntity();
    if (activeTab === 'map') await renderMap();
    if (activeTab === 'audit') await renderAudit();
  }

  async function switchTab(tab) {
    activeTab = tab;
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    $('crud').classList.toggle('hidden', !ENTITIES[tab]);
    $('map-tab').classList.toggle('hidden', tab !== 'map');
    $('audit-tab').classList.toggle('hidden', tab !== 'audit');
    $('message').classList.add('hidden');
    if (ENTITIES[tab]) renderForm();
    await refreshAll();
  }

  $('tabs').addEventListener('click', (event) => {
    if (event.target.dataset.tab) switchTab(event.target.dataset.tab);
  });

  Api.live({ 'resources:changed': Api.debounce(refreshAll, 500) });
  await switchTab('users');
}());
