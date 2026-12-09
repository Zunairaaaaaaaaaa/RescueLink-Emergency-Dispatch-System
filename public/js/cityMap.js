// Live map: real OpenStreetMap street tiles (darkened with CSS) with the
// project's own city graph, incidents, units and routes drawn on top.
// Routing itself never uses an external service (SRS C-5).
(function () {
  const UNIT_COLORS = { Ambulance: '#2bb3a3', 'Fire Truck': '#e5534b', 'Police Vehicle': '#4c9be8' };
  const SEVERITY_COLORS = { 1: '#7d8ea8', 2: '#4c9be8', 3: '#e3b341', 4: '#f0883e', 5: '#e5534b' };

  // Small white glyphs drawn inside unit markers.
  const ICONS = {
    Ambulance: '<path d="M10 4h4v6h6v4h-6v6h-4v-6H4v-4h6z"/>',
    'Fire Truck': '<path d="M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-5 3-7 0 3 1 4 3 4-1-3 0-6 0-9z"/>',
    'Police Vehicle': '<path d="M12 2l8 3v6c0 5-3.5 9.5-8 11-4.5-1.5-8-6-8-11V5z"/>',
  };
  const INCIDENT_ICONS = {
    Medical: ICONS.Ambulance,
    Fire: ICONS['Fire Truck'],
    'Road Accident': '<path d="M12 3l10 17H2zm-1 6v5h2V9zm0 7v2h2v-2z"/>',
  };

  const glyph = (paths, size = 14) =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="#fff" aria-hidden="true">${paths}</svg>`;

  function unitIcon(type, status) {
    return L.divIcon({
      className: '',
      html: `<div class="unit-marker ${status === 'Available' ? 'idle' : ''}" style="--c:${UNIT_COLORS[type]}">${glyph(ICONS[type])}</div>`,
      iconSize: [30, 30],
      iconAnchor: [15, 15],
    });
  }

  function incidentIcon(incident) {
    const color = SEVERITY_COLORS[incident.severity];
    return L.divIcon({
      className: '',
      html: `<div class="map-pin ${incident.severity >= 4 ? 'pulse' : ''}" style="--c:${color}">
        <div class="pin-head">${glyph(INCIDENT_ICONS[incident.type] || INCIDENT_ICONS['Road Accident'], 15)}</div></div>`,
      iconSize: [34, 44],
      iconAnchor: [17, 42],
    });
  }

  class CityMap {
    // options: onNodeClick, onMapClick, onRoadClick, showRoads (default true),
    // publicNodes (load locations without signing in, for the guest report page)
    constructor(elementId, { onNodeClick, onMapClick, onRoadClick, showRoads = true, publicNodes = false } = {}) {
      this.publicNodes = publicNodes;
      this.map = L.map(elementId, { zoomSnap: 0.25, zoomControl: true, attributionControl: true });
      CityMap.addTiles(this.map);
      this.map.attributionControl.setPrefix(false);

      this.onNodeClick = onNodeClick;
      this.onRoadClick = onRoadClick;
      this.showRoads = showRoads;
      if (onMapClick) this.map.on('click', (event) => onMapClick(event.latlng));
      this.fitted = false;
      this.nodes = new Map();
      this.roadLayer = L.layerGroup().addTo(this.map);
      this.nodeLayer = L.layerGroup().addTo(this.map);
      this.routeLayer = L.layerGroup().addTo(this.map);
      this.incidentLayer = L.layerGroup().addTo(this.map);
      this.unitLayer = L.layerGroup().addTo(this.map);
      this.unitMarkers = new Map();
      this.selectedMarker = null;
    }

    async load() {
      const [{ nodes }, { roads }] = this.publicNodes
        ? [await Api.call('GET', '/api/public/nodes'), { roads: [] }]
        : await Promise.all([Api.call('GET', '/api/nodes'), Api.call('GET', '/api/roads')]);
      this.nodes.clear();
      this.roadLayer.clearLayers();
      this.nodeLayer.clearLayers();
      nodes.forEach((node) => this.nodes.set(node.id, node));

      // The dispatch graph is a faint overlay; closed roads (admins only) are dashed.
      if (this.showRoads) {
        for (const road of roads) {
          const a = this.nodes.get(road.fromNode);
          const b = this.nodes.get(road.toNode);
          if (!a || !b) continue;
          const closed = road.enabled === false;
          const line = L.polyline([[a.latitude, a.longitude], [b.latitude, b.longitude]], {
            color: closed ? '#e5534b' : '#7fb3ff', weight: closed ? 2 : 3, opacity: closed ? 0.6 : 0.28,
            dashArray: closed ? '4 6' : null,
          }).bindTooltip(`${a.name} ↔ ${b.name}: ${road.travelSeconds}s${closed ? ' (closed)' : ''}`, { sticky: true })
            .addTo(this.roadLayer);
          if (this.onRoadClick) {
            line.on('click', (event) => { L.DomEvent.stopPropagation(event); this.onRoadClick(road); });
          }
        }
      }

      for (const node of nodes) {
        const marker = L.circleMarker([node.latitude, node.longitude], {
          radius: 5, color: node.enabled === false ? '#5b6b82' : '#cfe0ff', weight: 2,
          fillColor: '#0f1b2d', fillOpacity: 1, opacity: node.enabled === false ? 0.5 : 0.9,
        }).bindTooltip(`${node.name}${node.enabled === false ? ' (disabled)' : ''}`, { direction: 'top', offset: [0, -4] })
          .addTo(this.nodeLayer);
        if (this.onNodeClick) {
          marker.on('click', (event) => { L.DomEvent.stopPropagation(event); this.onNodeClick(node); });
        }
      }

      if (!this.fitted && nodes.length) {
        this.map.fitBounds(L.latLngBounds(nodes.map((n) => [n.latitude, n.longitude])), { padding: [24, 24], animate: false });
        this.fitted = true;
      }
      return nodes;
    }

    // Highlights the chosen location (citizen form).
    selectNode(nodeId) {
      if (this.selectedMarker) this.selectedMarker.remove();
      this.selectedMarker = null;
      const node = this.nodes.get(nodeId);
      if (!node) return;
      this.selectedMarker = L.marker([node.latitude, node.longitude], {
        icon: L.divIcon({
          className: '',
          html: '<div class="map-pin pulse" style="--c:#2bb3a3"><div class="pin-head"><span class="pin-dot"></span></div></div>',
          iconSize: [34, 44], iconAnchor: [17, 42],
        }),
        zIndexOffset: 2000,
      }).bindTooltip(node.name, { direction: 'top', offset: [0, -40], permanent: true, className: 'pin-label' })
        .addTo(this.map);
      this.map.flyTo([node.latitude, node.longitude], Math.max(this.map.getZoom(), 14), { duration: 0.6 });
    }

    setIncidents(incidents, { onClick } = {}) {
      this.incidentLayer.clearLayers();
      for (const incident of incidents) {
        const node = this.nodes.get(incident.node);
        if (!node) continue;
        const marker = L.marker([node.latitude, node.longitude], { icon: incidentIcon(incident), zIndexOffset: 500 })
          .bindTooltip(`#${incident.id} ${Api.esc(incident.type)} · severity ${incident.severity} · ${Api.esc(incident.state)}`,
            { direction: 'top', offset: [0, -40] })
          .addTo(this.incidentLayer);
        if (onClick) marker.on('click', () => onClick(incident));
      }
    }

    // units: [{ id, name, type, status, enabled, latitude, longitude }]
    // Markers are kept per unit and moved, so live updates do not flicker.
    setUnits(units) {
      const seen = new Set();
      for (const unit of units) {
        if (unit.enabled === false) continue;
        seen.add(unit.id);
        let marker = this.unitMarkers.get(unit.id);
        if (!marker) {
          marker = L.marker([unit.latitude, unit.longitude], { zIndexOffset: 1000 }).addTo(this.unitLayer);
          this.unitMarkers.set(unit.id, marker);
        }
        marker.setLatLng([unit.latitude, unit.longitude]);
        marker.setIcon(unitIcon(unit.type, unit.status));
        marker.bindTooltip(`${Api.esc(unit.name)}${unit.status ? ` · ${Api.esc(unit.status)}` : ''}`, { direction: 'top', offset: [0, -14] });
      }
      for (const [id, marker] of this.unitMarkers) {
        if (!seen.has(id)) { marker.remove(); this.unitMarkers.delete(id); }
      }
    }

    // Applies one unit:position event; creates the marker if this page has not
    // seen the unit yet (citizen and crew maps only know their own units).
    moveUnit({ unitId, unitName, unitType, latitude, longitude }) {
      let marker = this.unitMarkers.get(unitId);
      if (!marker) {
        marker = L.marker([latitude, longitude], { zIndexOffset: 1000, icon: unitIcon(unitType, 'Busy') })
          .bindTooltip(Api.esc(unitName), { direction: 'top', offset: [0, -14] })
          .addTo(this.unitLayer);
        this.unitMarkers.set(unitId, marker);
      }
      marker.setLatLng([latitude, longitude]);
    }

    clearUnits() {
      this.unitLayer.clearLayers();
      this.unitMarkers = new Map();
    }

    // routes: [{ nodes: [nodeId...], type }] drawn as a soft glow plus a dashed core.
    setRoutes(routes) {
      this.routeLayer.clearLayers();
      for (const route of routes) {
        const points = route.nodes.map((id) => this.nodes.get(id)).filter(Boolean).map((n) => [n.latitude, n.longitude]);
        if (points.length < 2) continue;
        const color = UNIT_COLORS[route.type] || '#2bb3a3';
        L.polyline(points, { color, weight: 10, opacity: 0.18, lineCap: 'round' }).addTo(this.routeLayer);
        L.polyline(points, { color, weight: 3, opacity: 0.95, dashArray: '2 8', lineCap: 'round', className: 'route-flow' })
          .addTo(this.routeLayer);
      }
    }

    // Nearest location to a point (used by "Use my location").
    nearestNode(lat, lng) {
      let best = null;
      for (const node of this.nodes.values()) {
        if (node.enabled === false) continue;
        const d = (node.latitude - lat) ** 2 + ((node.longitude - lng) * Math.cos((lat * Math.PI) / 180)) ** 2;
        if (!best || d < best.d) best = { node, d };
      }
      return best ? best.node : null;
    }
  }

  // OpenStreetMap tiles need no API key; the dark look comes from a CSS filter
  // (.dark-tiles) so the map matches the app theme.
  CityMap.addTiles = (map) => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    className: 'dark-tiles',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);

  window.CityMap = CityMap;
  window.CityMap.UNIT_COLORS = UNIT_COLORS;
  window.CityMap.glyph = glyph;
  window.CityMap.ICONS = ICONS;
  window.CityMap.INCIDENT_ICONS = INCIDENT_ICONS;
}());
