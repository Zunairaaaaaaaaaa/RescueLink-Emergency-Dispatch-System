// Guest emergency report: no login. On success the reporter is taken to a
// private tracking page for this report.
(async function () {
  const $ = (id) => document.getElementById(id);
  const { esc } = Api;

  await ReportForm.mount({
    publicNodes: true,
    send: (values) => Api.call('POST', '/api/public/incidents', values),
    onSent: ({ trackingCode, incident }) => {
      GuestReports.add({ code: trackingCode, id: incident.id, type: incident.type, nodeName: incident.nodeName, createdAt: incident.createdAt });
      window.location.href = `${GuestReports.trackUrl(trackingCode)}`;
    },
  });

  const recent = GuestReports.list();
  if (recent.length) {
    $('recent-card').hidden = false;
    $('recent').innerHTML = recent.map((r) => `
      <a class="recent-item" href="${esc(GuestReports.trackUrl(r.code))}">
        <span><strong>#${r.id} · ${esc(r.type)}</strong><small>${esc(r.nodeName)} · ${esc(new Date(r.createdAt).toLocaleString())}</small></span>
        <span aria-hidden="true">→</span>
      </a>`).join('');
  }
}());
