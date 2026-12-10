
# RescueLink – Emergency Dispatch System

RescueLink is a real-time emergency dispatch system. Citizens report emergencies,
the system picks the nearest free unit by road travel time, crews accept and
complete jobs, and incidents that wait too long are escalated automatically.

**Course:** Software Construction (SEL-311)
**Program:** BSE-5-A, Bahria University H-11
**Team:** Zunaira (09-131242-095), Manahil Naeem (09-131242-043)

## Features

- Emergency reporting by logged-in citizens and by guests (with rate limits)
- Automatic dispatch of the nearest free unit using Dijkstra's shortest path
- Only the unit types an incident needs are sent (for example, a road accident
  gets an ambulance and police; a severe one also gets a fire truck)
- Priority queue with ageing, so long-waiting incidents move up
- Escalation when no crew responds in time, and a manual action alert after
  three escalations
- Live map tracking of units with Socket.IO and Leaflet
- Hospital bed tracking: beds are taken on arrival and freed on discharge
- Units drive back to their home station after a job
- Audit log and analytics for admins

## Tech stack

Node.js, Express, SQLite (better-sqlite3), Socket.IO, Leaflet/OpenStreetMap,
JWT and bcrypt for login, Jest and Supertest for tests, ESLint, and GitHub
Actions for CI.

## Setup

1. Install Node.js 22 LTS (Node.js 20 or later).
2. Install dependencies:

   ```bash
   npm install
   ```

3. Copy `.env.example` to `.env`. Set a long random `JWT_SECRET` and choose a
   `SEED_PASSWORD` (at least 8 characters).
4. Start the server:

   ```bash
   npm run dev
   ```

5. Open http://localhost:3000

The database is created and filled with demo data on first start.
To start again from a clean database, run `npm run db:reset`.

## Demo accounts

Every demo account uses the `SEED_PASSWORD` from your `.env` file.

| Role | Email | What they use |
|---|---|---|
| Admin | admin@demo.test | Admin panel, audit log, analytics |
| Dispatcher | dispatcher@demo.test | Dispatcher dashboard and map |
| Citizen | citizen@demo.test | Report an emergency and track it |
| Unit crew | unit name + `@demo.test`, for example amb-1@demo.test | Accept and update jobs |

Guests can also report an emergency without logging in.

## Demo tips

- `ESCALATION_TIME_FACTOR=0.1` makes escalation ten times faster.
- `SIM_SPEED=5` makes units travel faster on the map.
- `AUTO_ACCEPT_SECONDS=10` accepts jobs automatically, so you don't need a
  crew login for every vehicle during a demo.

All settings are listed with their defaults in `.env.example`.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the server and restart it on code changes |
| `npm start` | Start the server |
| `npm test` | Run all tests |
| `npm run lint` | Check code style |
| `npm run db:reset` | Re-create the demo database |
