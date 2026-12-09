const http = require('http');
const { Server } = require('socket.io');
const config = require('./config');
const { openDatabase } = require('./db/database');
const { seed } = require('./db/seed');
const { createContainer } = require('./container');
const { createApp } = require('./app');

const db = openDatabase(config.dbFile);
if (config.seedPassword && seed(db, config.seedPassword)) {
  console.log('Empty database seeded with demo data');
}

const container = createContainer({ db, config });
const app = createApp(container);
const server = http.createServer(app);
const io = new Server(server);

io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);
});

server.listen(config.port, () => {
  console.log(`RescueLink running on http://localhost:${config.port}`);
});

function shutdown() {
  io.close();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
