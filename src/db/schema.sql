-- RescueLink schema (SRS 7.4). Timestamps are ISO-8601 UTC strings.

CREATE TABLE IF NOT EXISTS nodes (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS roads (
  id INTEGER PRIMARY KEY,
  fromNode INTEGER NOT NULL REFERENCES nodes(id),
  toNode INTEGER NOT NULL REFERENCES nodes(id),
  travelSeconds INTEGER NOT NULL CHECK (travelSeconds > 0),
  enabled INTEGER NOT NULL DEFAULT 1,
  CHECK (fromNode <> toNode)
);

CREATE TABLE IF NOT EXISTS units (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (
    type IN ('Ambulance','Fire Truck','Police Vehicle')
  ),
  homeNode INTEGER NOT NULL REFERENCES nodes(id),
  currentNode INTEGER NOT NULL REFERENCES nodes(id),
  status TEXT NOT NULL DEFAULT 'Available'
    CHECK (status IN ('Available','Busy')),
  enabled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  passwordHash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (
    role IN ('Citizen','Dispatcher','Unit Crew','Admin')
  ),
  unitId INTEGER UNIQUE REFERENCES units(id),
  enabled INTEGER NOT NULL DEFAULT 1,
  failedAttempts INTEGER NOT NULL DEFAULT 0,
  lockedUntil TEXT,
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS hospitals (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  node INTEGER NOT NULL REFERENCES nodes(id),
  totalBeds INTEGER NOT NULL CHECK (totalBeds >= 0),
  freeBeds INTEGER NOT NULL CHECK (
    freeBeds BETWEEN 0 AND totalBeds
  ),
  enabled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS incidents (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL CHECK (
    type IN ('Fire','Road Accident','Medical')
  ),
  severity INTEGER NOT NULL CHECK (severity BETWEEN 1 AND 5),
  initialSeverity INTEGER NOT NULL CHECK (
    initialSeverity BETWEEN 1 AND 5
  ),
  node INTEGER NOT NULL REFERENCES nodes(id),
  description TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'Reported'
    CHECK (state IN (
      'Reported','Assigned','En route',
      'On scene','Resolved','Cancelled'
    )),
  -- Signed-in citizen, or NULL for a guest report (no login in an emergency).
  reporterId INTEGER REFERENCES users(id),
  guestName TEXT,
  guestPhone TEXT,
  -- SHA-256 of the guest's private tracking code; the code itself is never stored.
  trackingCodeHash TEXT UNIQUE,
  -- Used only to rate-limit guest reports.
  reporterIp TEXT,
  escalationCount INTEGER NOT NULL DEFAULT 0,
  -- When the current escalation timer expires (NULL = no timer running).
  deadlineAt TEXT,
  hospitalId INTEGER REFERENCES hospitals(id),
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updatedAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  -- Every report has an account or a callback number
  CHECK (reporterId IS NOT NULL OR guestPhone IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS incidentsByState ON incidents(state);
CREATE INDEX IF NOT EXISTS incidentsByIp ON incidents(reporterIp, createdAt);
CREATE INDEX IF NOT EXISTS incidentsByReporter ON incidents(reporterId, createdAt);

-- One row per unit type an incident needs (Appendix C, FR-5).
-- A requirement is pending while it has no non-cancelled assignment.
CREATE TABLE IF NOT EXISTS incident_requirements (
  id INTEGER PRIMARY KEY,
  incidentId INTEGER NOT NULL REFERENCES incidents(id),
  requiredType TEXT NOT NULL CHECK (
    requiredType IN ('Ambulance','Fire Truck','Police Vehicle')
  ),
  -- Set once the dispatcher has been told no unit is available.
  alerted INTEGER NOT NULL DEFAULT 0,
  UNIQUE (incidentId, requiredType)
);

CREATE TABLE IF NOT EXISTS assignments (
  id INTEGER PRIMARY KEY,
  incidentId INTEGER NOT NULL REFERENCES incidents(id),
  unitId INTEGER NOT NULL REFERENCES units(id),
  requiredType TEXT NOT NULL,
  route TEXT NOT NULL,
  etaSeconds INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'Assigned'
    CHECK (state IN (
      'Assigned','En route','On scene',
      'Resolved','Cancelled'
    )),
  assignedAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  acceptedAt TEXT,
  updatedAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- FR-15: a unit can hold at most one active assignment.
CREATE UNIQUE INDEX IF NOT EXISTS oneActiveAssignment
ON assignments(unitId)
WHERE state NOT IN ('Resolved','Cancelled');

CREATE INDEX IF NOT EXISTS assignmentsByIncident ON assignments(incidentId);

CREATE TABLE IF NOT EXISTS event_log (
  id INTEGER PRIMARY KEY,
  timestamp TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  eventType TEXT NOT NULL,
  actor TEXT NOT NULL,
  incidentId INTEGER REFERENCES incidents(id),
  oldValue TEXT,
  newValue TEXT
);

CREATE INDEX IF NOT EXISTS eventsByIncident ON event_log(incidentId);

-- A patient taken to hospital occupies the bed until discharge. The row is
-- written when the incident is resolved; the scheduler frees the bed once
-- dischargeAt has passed (restart-safe, like deadlineAt).
CREATE TABLE IF NOT EXISTS bed_stays (
  incidentId INTEGER PRIMARY KEY REFERENCES incidents(id),
  hospitalId INTEGER NOT NULL REFERENCES hospitals(id),
  dischargeAt TEXT NOT NULL,
  dischargedAt TEXT
);

CREATE INDEX IF NOT EXISTS bedStaysDue ON bed_stays(dischargeAt) WHERE dischargedAt IS NULL;
