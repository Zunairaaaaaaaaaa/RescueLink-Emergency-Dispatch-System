const http = require('http');
const { Server } = require('socket.io');
const config = require('./config');
const { createApp } = require('./app');

const app = createApp();
const server = http.createServer(app);
const io = new Server(server);

io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);
});

server.listen(config.port, () => {
  console.log(`RescueLink running on http://localhost:${config.port}`);
});
