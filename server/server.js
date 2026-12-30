const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const auth = require('./auth');
const attachRooms = require('./rooms');

const app = express();
app.set('trust proxy', 1); // real client IP behind the host's proxy
app.use(express.json({ limit: '5kb' }));
app.use('/api', auth.router);
app.use(express.static(path.join(__dirname, '..', 'client')));
app.use((err, req, res, next) => {
  console.error(err.message);
  res.status(err.status || 500).json({ error: 'Server error. Try again.' });
});

const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e4 });
io.use((socket, next) => {
  const user = auth.userFromToken(socket.handshake.auth?.token);
  if (!user) return next(new Error('AUTH'));
  socket.data.user = auth.publicUser(user);
  // one active device per account
  for (const s of io.sockets.sockets.values())
    if (s.data.user.id === user.id) { s.emit('replaced'); s.disconnect(true); }
  next();
});
io.on('connection', s => s.emit('me', s.data.user));
attachRooms(io);

const port = process.env.PORT || 3000;
server.listen(port, '0.0.0.0', () => console.log('Listening on ' + port));
