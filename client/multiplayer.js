import { SERVER_URL } from './config.js';

export function connect(token, on) {
  const socket = io(SERVER_URL || undefined, { auth: { token } });
  let code = null;
  const request = (event, ...args) => new Promise((ok, no) => {
    if (!socket.connected) return no(new Error('Not connected yet.'));
    socket.timeout(8000).emit(event, ...args, (err, res) => {
      if (err) return no(new Error('The server did not answer.'));
      if (res?.error) return no(new Error(res.error));
      if (res?.room) code = res.room.code;
      ok(res?.room);
    });
  });
  socket.on('connect', () => {
    on.status('Online');
    if (code) request('room:join', code).then(on.room).catch(e => { code = null; on.lost(e.message); });
  });
  socket.on('disconnect', () => on.status('Reconnecting…'));
  socket.on('connect_error', e => e.message === 'AUTH' ? on.expired() : on.status('Reconnecting…'));
  socket.on('me', on.me);
  socket.on('room:update', on.room);
  socket.on('replaced', () => on.expired('This account was opened on another device.'));
  const timer = setInterval(() => {
    if (!socket.connected) return;
    const t = performance.now();
    socket.emit('ping:check', () => on.status(`Online, ping ${Math.round(performance.now() - t)} ms`));
  }, 3000);

  return {
    create: () => request('room:create'),
    join: c => request('room:join', c),
    leave: async () => { await request('room:leave'); code = null; },
    close: () => { clearInterval(timer); socket.disconnect(); }
  };
}
