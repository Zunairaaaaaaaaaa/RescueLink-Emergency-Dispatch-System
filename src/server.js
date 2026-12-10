const http = require('http');
const { Server } = require('socket.io');
const config = require('./config');
const { openDatabase } = require('./db/database');
const { seed, topUpFleet, topUpHospitals, describeAdded } = require('./db/seed');
const { createContainer } = require('./container');
const { createApp } = require('./app');
const { attachRealtime } = require('./realtime/socketServer');

const db = openDatabase(config.dbFile);
if (config.seedPassword) {
  if (seed(db, config.seedPassword, { fleetPerNode: config.fleetPerNode })) {
    console.log('Empty database seeded with demo data');
  }
  const added = describeAdded(topUpFleet(db, config.seedPassword, config.fleetPerNode));
  if (added) console.log(`Added ${added} units`);
  const hospitals = topUpHospitals(db);
  if (hospitals) console.log(`Added ${hospitals} hospitals`);
}

const container = createContainer({ db, config });
const app = createApp(container);
const server = http.createServer(app);
const io = attachRealtime(new Server(server), container);

server.listen(config.port, () => {
  console.log(`RescueLink running on http://localhost:${config.port}`);
  // NFR-5: resume travelling units and incidents still waiting from before a restart
  container.services.simulator.restore();
  container.services.dispatch.dispatchCycle();
  container.scheduler.start();
});

function shutdown() {
  container.scheduler.stop();
  io.close();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
