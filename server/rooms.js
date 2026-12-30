const crypto = require('crypto');
const { allow } = require('./security');
const rooms = new Map(); // code -> { code, hostId, players: Map<userId, player> }
const MAX = 4, GRACE = 30000;

module.exports = function attachRooms(io) {
  const view = r => ({
    code: r.code, hostId: r.hostId, max: MAX,
    players: [...r.players.values()].map(p => ({ id: p.id, nick: p.nick, online: p.online }))
  });
  const update = r => io.to(r.code).emit('room:update', view(r));
  const find = id => [...rooms.values()].find(r => r.players.has(id));

  const newCars = () => [[-17, 4], [17, -4], [4, 17], [-4, -17], [23, 10]]
    .map(([x, z]) => ({ x, z, r: 0, driver: null, t: 0 }));
  const sendCars = r => io.to(r.code).emit('cars', r.cars);
  function release(r, id) {
    for (const c of r.cars) if (c.driver === id) c.driver = null;
    sendCars(r);
  }
  function passHost(r) {
    if (r.players.get(r.hostId)?.online) return;
    const next = [...r.players.values()].find(p => p.online);
    if (next) r.hostId = next.id;
  }
  function remove(r, id) {
    const p = r.players.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    io.sockets.sockets.get(p.sid)?.leave(r.code);
    r.players.delete(id);
    release(r, id);
    if (!r.players.size) return rooms.delete(r.code);
    passHost(r);
    update(r);
  }
  function enter(socket, r) {
    const { id, nick } = socket.data.user;
    clearTimeout(r.players.get(id)?.timer);
    r.players.set(id, { id, nick, sid: socket.id, online: true }); // keyed by account: no duplicates
    socket.join(r.code);
    passHost(r);
    update(r);
    socket.emit('cars', r.cars);
  }

  io.on('connection', socket => {
    const { id } = socket.data.user;
    const reply = fn => (typeof fn === 'function' ? fn : () => {});

    socket.on('room:create', ack => {
      ack = reply(ack);
      if (!allow('create:' + id, 5, 60000)) return ack({ error: 'Slow down and try again shortly.' });
      const old = find(id); if (old) remove(old, id);
      let code;
      do code = String(crypto.randomInt(100000, 1000000)); while (rooms.has(code));
      const r = { code, hostId: id, players: new Map(), cars: newCars() };
      rooms.set(code, r);
      enter(socket, r);
      ack({ room: view(r) });
    });

    socket.on('room:join', (code, ack) => {
      ack = reply(ack);
      if (!allow('join:' + id, 10, 60000)) return ack({ error: 'Too many attempts. Wait a minute.' });
      code = String(code).trim();
      if (!/^\d{6}$/.test(code)) return ack({ error: 'A room code has 6 digits.' });
      const r = rooms.get(code);
      if (!r) return ack({ error: 'Room not found. Check the code.' });
      if (!r.players.has(id) && r.players.size >= MAX) return ack({ error: 'That room is full.' });
      const old = find(id); if (old && old !== r) remove(old, id);
      enter(socket, r);
      ack({ room: view(r) });
    });

    socket.on('room:leave', ack => {
      const r = find(id); if (r) remove(r, id);
      reply(ack)({});
    });
    socket.on('move', s => {
      const r = find(id), p = r?.players.get(id), now = Date.now();
      if (!p || p.sid !== socket.id || !s || now - (p.t || 0) < 60) return;
      const v = [s.x, s.y, s.z, s.r].map(Number);
      if (!v.every(Number.isFinite)) return;
      const [x, y, z, rot] = v;
      if (Math.abs(x) > 98 || Math.abs(z) > 98 || y < 0 || y > 4) return;
      // reject teleporting
      if (p.s && Math.hypot(x - p.s.x, z - p.s.z) > 14 * (now - p.t) / 1000 + 3) return;
      p.t = now;
      p.s = { x, y, z, r: rot, a: [0, 1, 2].includes(s.a) ? s.a : 0, c: !!s.c };
      socket.to(r.code).volatile.emit('move', id, p.s);
    });
    const mine = () => {
      const r = find(id), p = r?.players.get(id);
      return p && p.sid === socket.id ? { r, p } : null;
    };
    socket.on('car:enter', (i, ack) => {
      ack = reply(ack);
      const m = mine(), c = m?.r.cars[Number(i)];
      if (!c) return ack({ error: 'Mashina topilmadi' });
      if (c.driver !== null) return ack({ error: 'Haydovchi o‘rni band' });
      if (m.r.cars.some(k => k.driver === id)) return ack({ error: 'Siz mashinadasiz' });
      if (!m.p.s || Math.hypot(m.p.s.x - c.x, m.p.s.z - c.z) > 6) return ack({ error: 'Uzoqdasiz' });
      c.driver = id; c.t = Date.now();
      sendCars(m.r);
      ack({});
    });
    socket.on('car:move', s => {
      const m = mine(), c = m?.r.cars.find(k => k.driver === id), now = Date.now();
      if (!c || !s || now - c.t < 60) return;
      const x = Number(s.x), z = Number(s.z), rot = Number(s.r);
      if (![x, z, rot].every(Number.isFinite) || Math.abs(x) > 98 || Math.abs(z) > 98) return;
      if (Math.hypot(x - c.x, z - c.z) > 20 * (now - c.t) / 1000 + 3) return;
      Object.assign(c, { x, z, r: rot, t: now });
      socket.to(m.r.code).volatile.emit('car:move', m.r.cars.indexOf(c), { x, z, r: rot });
    });
    socket.on('car:exit', () => {
      const m = mine(), c = m?.r.cars.find(k => k.driver === id);
      if (!c) return;
      m.p.s = { x: c.x, y: 0, z: c.z, r: c.r, a: 0, c: false };
      m.p.t = Date.now();
      release(m.r, id);
    });
    socket.on('ping:check', ack => reply(ack)());

    socket.on('disconnect', () => {
      const r = find(id);
      const p = r?.players.get(id);
      if (!p || p.sid !== socket.id) return;
      p.online = false;
      release(r, id);
      p.timer = setTimeout(() => remove(r, id), GRACE);
      passHost(r);
      update(r);
    });
  });
};
