// FR-8 / SRS 7.3 / SDS 10.2: forwards service events to browsers over
// Socket.IO. Each socket must present a valid token and only joins the rooms
// its role allows, so users receive only what they may see.
//
// Rooms: staff (Dispatcher + Admin), dispatchers, user:<id>, unit:<unitId>,
// track:<incidentId> (a guest following their own report)
const STAFF = 'staff';
const DISPATCHERS = 'dispatchers';

function attachRealtime(io, { bus, services }) {
  // A signed-in user presents a token; a guest presents the private tracking
  // code of their report and may follow only that one report.
  io.use((socket, next) => {
    const auth = socket.handshake.auth || {};
    try {
      if (auth.trackingCode) socket.data.trackedIncidentId = services.incidents.findByCode(auth.trackingCode).id;
      else socket.data.user = services.auth.verifyToken(auth.token);
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    if (socket.data.trackedIncidentId) {
      socket.join(`track:${socket.data.trackedIncidentId}`);
      return;
    }
    const { user } = socket.data;
    socket.join(`user:${user.id}`);
    if (user.role === 'Dispatcher' || user.role === 'Admin') socket.join(STAFF);
    if (user.role === 'Dispatcher') socket.join(DISPATCHERS);
    if (user.role === 'Unit Crew' && user.unitId) socket.join(`unit:${user.unitId}`);
  });

  // Staff, the reporting citizen and every crew assigned to the incident.
  const incidentRooms = (incidentId) => {
    const { reporterId, unitIds } = services.incidents.audienceOf(incidentId);
    return [STAFF, `track:${incidentId}`, ...(reporterId ? [`user:${reporterId}`] : []), ...unitIds.map((id) => `unit:${id}`)];
  };

  // Prepended so browsers hear about an event before other listeners (such as
  // automatic dispatch) react to it; otherwise "assigned" could arrive before "created".
  const forward = (busEvent, socketEvent, rooms) => {
    bus.prependListener(busEvent, (payload) => io.to(rooms(payload)).emit(socketEvent, payload));
  };

  forward('incident.created', 'incident:created', () => [STAFF]);
  forward('incident.changed', 'incident:state', (p) => incidentRooms(p.incidentId));
  forward('assignment.created', 'incident:assigned', (p) => incidentRooms(p.incidentId));
  forward('assignment.changed', 'incident:state', (p) => incidentRooms(p.incidentId));
  // A unit driving back to base has no incident: only staff and its own crew see it
  forward('unit.position', 'unit:position', (p) => (p.incidentId ? incidentRooms(p.incidentId) : [STAFF, `unit:${p.unitId}`]));
  forward('incident.escalated', 'incident:escalated', (p) => incidentRooms(p.incidentId));
  forward('dispatcher.alert', 'alert:dispatcher', () => [DISPATCHERS]);
  forward('hospital.beds', 'hospital:beds', () => [STAFF]);
  forward('resources.changed', 'resources:changed', () => [STAFF]);

  return io;
}

module.exports = { attachRealtime };
