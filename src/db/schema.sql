
CREATE TABLE IF NOT EXISTS nodes (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS roads (
  id INTEGER PRIMARY KEY,
  fromNode INTEGER NOT NULL REFERENCES nodes(id),
  toNode INTEGER NOT NULL REFERENCES nodes(id),
  travelSeconds INTEGER NOT NULL CHECK (travelSeconds > 0),
  enabled INTEGER NOT NULL DEFAULT 1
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
  lockedUntil TEXT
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
  reporterId INTEGER NOT NULL REFERENCES users(id),
  escalationCount INTEGER NOT NULL DEFAULT 0,
  hospitalId INTEGER REFERENCES hospitals(id),
  createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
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
    ))
);

CREATE UNIQUE INDEX IF NOT EXISTS oneActiveAssignment
ON assignments(unitId)
WHERE state NOT IN ('Resolved','Cancelled');

CREATE TABLE IF NOT EXISTS event_log (
  id INTEGER PRIMARY KEY,
  timestamp TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  eventType TEXT NOT NULL,
  actor TEXT NOT NULL,
  incidentId INTEGER REFERENCES incidents(id),
  oldValue TEXT,
  newValue TEXT
);
