// Shared emergency report form (UC-2) and progress display (UC-3), used by
// the guest report page, the signed-in citizen page and the tracking page.
(function () {
  const $ = (id) => document.getElementById(id);
  const { esc } = Api;

  const TYPES = [
    { value: 'Medical', label: 'Medical', note: 'Injury, illness, unconscious person', color: '#2bb3a3' },
    { value: 'Fire', label: 'Fire', note: 'Fire or smoke in a building or vehicle', color: '#e5534b' },
    { value: 'Road Accident', label: 'Road accident', note: 'Collision, people trapped or hurt', color: '#f0883e' },
  ];
  const SEVERITIES = [
    { value: 1, label: 'Minor', color: '#7d8ea8', hint: 'Minor – no one is in danger right now.' },
    { value: 2, label: 'Moderate', color: '#4c9be8', hint: 'Moderate – needs help soon, but stable.' },
    { value: 3, label: 'Serious', color: '#e3b341', hint: 'Serious – someone is hurt or property is at risk.' },
    { value: 4, label: 'Severe', color: '#f0883e', hint: 'Severe – injuries or spreading danger.' },
    { value: 5, label: 'Critical', color: '#e5534b', hint: 'Critical – life-threatening, act immediately.' },
  ];
  // Appendix C, shown before submitting
  const UNITS_NEEDED = {
    Fire: (s) => (s <= 3 ? ['Fire Truck'] : ['Fire Truck', 'Ambulance']),
    'Road Accident': (s) => (s <= 4 ? ['Ambulance', 'Police Vehicle'] : ['Ambulance', 'Police Vehicle', 'Fire Truck']),
    Medical: () => ['Ambulance'],
  };
  const STEPS = ['Reported', 'Assigned', 'En route', 'On scene', 'Resolved'];

  // Builds the form inside the page's existing elements. `send(values)` posts
  // the report; `onSent(result)` updates the page afterwards. Optional
  // #guest-name / #guest-phone inputs are included when present.
  async function mount({ send, onSent, publicNodes = false }) {
    const { glyph, ICONS, INCIDENT_ICONS, UNIT_COLORS } = CityMap;
    const form = { type: null, severity: null, node: null };

    // Step: type
    $('types').innerHTML = TYPES.map((t) => `
      <button type="button" class="type-card" role="radio" aria-checked="false" data-type="${t.value}" style="--c:${t.color}">
        <span class="t-icon">${glyph(INCIDENT_ICONS[t.value], 20)}</span>
        <strong>${t.label}</strong><small>${t.note}</small>
      </button>`).join('');
    $('types').addEventListener('click', (event) => {
      const card = event.target.closest('[data-type]');
      if (!card) return;
      form.type = card.dataset.type;
      $('types').querySelectorAll('[data-type]').forEach((c) => c.setAttribute('aria-checked', String(c === card)));
      updatePreview();
    });

    // Step: severity
    $('severity').innerHTML = SEVERITIES.map((s) => `
      <button type="button" class="sev-btn" role="radio" aria-checked="false" data-sev="${s.value}" style="--c:${s.color}">
        <span class="num">${s.value}</span><span class="lbl">${s.label}</span><span class="bar"></span>
      </button>`).join('');
    $('severity').addEventListener('click', (event) => {
      const btn = event.target.closest('[data-sev]');
      if (!btn) return;
      form.severity = Number(btn.dataset.sev);
      $('severity').querySelectorAll('[data-sev]').forEach((b) => b.setAttribute('aria-checked', String(b === btn)));
      $('severity-hint').textContent = SEVERITIES[form.severity - 1].hint;
      updatePreview();
    });

    // Step: location
    const map = new CityMap('map', { showRoads: false, publicNodes, onNodeClick: (node) => chooseNode(node) });
    const nodes = await map.load();
    $('node-list').innerHTML = nodes.map((n) => `<option value="${esc(n.name)}"></option>`).join('');

    function chooseNode(node, how = 'map') {
      form.node = node.id;
      $('node-search').value = node.name;
      map.selectNode(node.id);
      $('location-hint').textContent = how === 'gps' ? `Nearest dispatch point to you: ${node.name}.` : `Selected: ${node.name}.`;
    }

    // Clicking anywhere on the map picks the closest dispatch point.
    map.map.on('click', (event) => {
      const node = map.nearestNode(event.latlng.lat, event.latlng.lng);
      if (node) chooseNode(node);
    });

    $('node-search').addEventListener('change', () => {
      const value = $('node-search').value.trim().toLowerCase();
      const node = nodes.find((n) => n.name.toLowerCase() === value) || nodes.find((n) => n.name.toLowerCase().includes(value));
      if (node && value) chooseNode(node);
    });

    // Browser location is used once, only to pick the nearest point on the city graph.
    $('locate').addEventListener('click', () => {
      if (!navigator.geolocation) {
        $('location-hint').textContent = 'Location is not available in this browser.';
        return;
      }
      $('location-hint').textContent = 'Finding your location…';
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          const node = map.nearestNode(coords.latitude, coords.longitude);
          if (node) chooseNode(node, 'gps');
        },
        () => { $('location-hint').textContent = 'Could not get your location. Please pick a point on the map.'; },
        { enableHighAccuracy: true, timeout: 8000 },
      );
    });

    // Step: description
    $('description').addEventListener('input', () => { $('count').textContent = $('description').value.length; });

    function updatePreview() {
      if (!form.type || !form.severity) { $('preview').hidden = true; return; }
      const units = UNITS_NEEDED[form.type](form.severity);
      $('preview').hidden = false;
      $('preview').innerHTML = `<span>We will send:</span>${units.map((u) => `
        <span class="unit-chip"><i style="--c:${UNIT_COLORS[u]}">${glyph(ICONS[u], 12)}</i>${esc(u)}</span>`).join('')}`;
    }

    function showMessage(text, kind) {
      $('message').textContent = text;
      $('message').className = `banner ${kind}`;
    }

    function clearErrors() {
      $('message').classList.add('hidden');
      document.querySelectorAll('.field-error').forEach((el) => { el.textContent = ''; });
    }

    function reset() {
      Object.assign(form, { type: null, severity: null, node: null });
      document.querySelectorAll('#types [aria-checked="true"], #severity [aria-checked="true"]')
        .forEach((el) => el.setAttribute('aria-checked', 'false'));
      $('description').value = '';
      $('count').textContent = '0';
      $('node-search').value = '';
      $('severity-hint').textContent = 'Choose the level that best matches what you see.';
      $('location-hint').textContent = 'Tap a point on the map or search above.';
      map.selectNode(null);
      updatePreview();
    }

    const submitText = $('submit').textContent;
    $('report').addEventListener('submit', async (event) => {
      event.preventDefault();
      clearErrors();
      $('submit').disabled = true;
      $('submit').textContent = 'Sending…';
      const values = { type: form.type, severity: form.severity, node: form.node, description: $('description').value };
      if ($('guest-name')) values.name = $('guest-name').value;
      if ($('guest-phone')) values.phone = $('guest-phone').value;
      try {
        const result = await send(values);
        await onSent(result, { reset, showMessage });
      } catch (error) {
        let fieldShown = false;
        for (const [field, text] of Object.entries(error.details || {})) {
          const el = document.querySelector(`.field-error[data-for="${field}"]`);
          if (el) { el.textContent = text; fieldShown = true; }
        }
        if (!fieldShown) showMessage(error.message, 'error');
        else document.querySelector('.field-error:not(:empty)').scrollIntoView({ behavior: 'smooth', block: 'center' });
      } finally {
        $('submit').disabled = false;
        $('submit').textContent = submitText;
      }
    });

    return { map, nodes };
  }

  // Five-step progress bar, or a note if cancelled.
  function progressHtml(incident) {
    if (incident.state === 'Cancelled') return '<p class="cancelled-note">This report was cancelled.</p>';
    const index = STEPS.indexOf(incident.state);
    return `
      <div class="progress">${STEPS.map((s, i) => `<span class="${i < index || incident.state === 'Resolved' ? 'done' : i === index ? 'now' : ''}"></span>`).join('')}</div>
      <div class="progress-labels">${STEPS.map((s, i) => `<span class="${i === index ? 'on' : ''}">${s}</span>`).join('')}</div>`;
  }

  // Assigned units with a live ETA (etas: unitId -> seconds left from unit:position).
  function respondersHtml(incident, etas = new Map()) {
    const units = incident.assignments.filter((a) => a.state !== 'Cancelled');
    const pending = incident.requirements.filter((r) => r.pending).map((r) => r.requiredType);
    const open = !['Resolved', 'Cancelled'].includes(incident.state);
    const list = units.length ? `<ul class="responders">${units.map((a) => {
      const left = etas.has(a.unitId) ? etas.get(a.unitId) : null;
      const status = a.state === 'En route' ? (left === 0 ? 'Arriving' : left !== null ? `ETA ${Api.formatSeconds(left)}` : 'On the way')
        : a.state === 'Assigned' ? `~${Api.formatSeconds(a.etaSeconds)} away` : a.state;
      return `<li><span><span class="dot" style="background:${CityMap.UNIT_COLORS[a.unitType]}"></span>${esc(a.unitName)} <span class="muted">${esc(a.unitType)}</span></span>
        <span class="r-eta">${esc(status)}</span></li>`;
    }).join('')}</ul>` : '';
    return `${list}
      ${pending.length && open ? `<div class="meta" style="margin-top:.5rem">Waiting for a free: ${pending.map(esc).join(', ')}</div>` : ''}
      ${incident.hospitalName ? `<div class="meta" style="margin-top:.4rem">Hospital: <strong>${esc(incident.hospitalName)}</strong></div>` : ''}`;
  }

  // Active routes of open incidents, for CityMap.setRoutes.
  const routesOf = (incidents) => incidents
    .filter((i) => !['Resolved', 'Cancelled'].includes(i.state))
    .flatMap((i) => i.assignments.filter((a) => ['Assigned', 'En route'].includes(a.state))
      .map((a) => ({ nodes: a.route, type: a.unitType })));

  window.ReportForm = { mount, progressHtml, respondersHtml, routesOf, SEVERITIES, STEPS };
}());
