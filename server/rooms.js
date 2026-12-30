const crypto = require('crypto');
const { allow } = require('./security');
const db = require('./database');
db.exec(`CREATE TABLE IF NOT EXISTS inventory(user_id INTEGER, item TEXT, qty INTEGER NOT NULL,
    PRIMARY KEY(user_id, item));
  CREATE TABLE IF NOT EXISTS purchases(user_id INTEGER, item TEXT, price INTEGER, at INTEGER);`);
const PRICES = { water: 5, burger: 12, energy: 20, medkit: 25, ammo: 15, paint: 50, house: 300, smg: 120, shotgun: 150, rifle: 250 };
const ONCE = ['house', 'smg', 'shotgun', 'rifle'];
// [points, seconds, reward]
const MISSIONS = [
  [[[60, 40]], 120, 50], [[[-20, 60], [100, -60]], 180, 80],
  [[[20, 60], [100, 60], [100, -60], [20, -60], [20, 20]], 150, 150], [[[20, 140], [0, 185]], 180, 70],
  [[[-100, 20], [-142, 20]], 180, 70], [[[-20, -100], [-20, -150]], 180, 90],
  [[[60, 20], [145, 20]], 180, 100], [[[100, 100], [-100, 100], [-100, -100], [100, -100]], 300, 250]];
const wallet = id => ({
  money: db.prepare('SELECT money FROM users WHERE id=?').get(id).money,
  inv: Object.fromEntries(db.prepare('SELECT item, qty FROM inventory WHERE user_id=?').all(id).map(r => [r.item, r.qty]))
});
const rooms = new Map(); // code -> { code, hostId, players: Map<userId, player> }
const MAX = 4, GRACE = 30000;

module.exports = function attachRooms(io) {
  const view = r => ({
    code: r.code, hostId: r.hostId, max: MAX,
    players: [...r.players.values()].map(p => ({ id: p.id, nick: p.nick, online: p.online }))
  });
  const update = r => io.to(r.code).emit('room:update', view(r));
  const find = id => [...rooms.values()].find(r => r.players.has(id));

  const newCars = () => [[-12, 4], [12, -4], [4, 12], [-4, -12], [12, 4]]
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
    socket.emit('clock', Date.now());
    socket.emit('wallet', wallet(id));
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
      if (Math.abs(x) > 218 || Math.abs(z) > 218 || y < 0 || y > 4) return;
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
      m.p.lastCar = Number(i);
      sendCars(m.r);
      ack({});
    });
    socket.on('car:move', s => {
      const m = mine(), c = m?.r.cars.find(k => k.driver === id), now = Date.now();
      if (!c || !s || now - c.t < 60) return;
      const x = Number(s.x), z = Number(s.z), rot = Number(s.r);
      if (![x, z, rot].every(Number.isFinite) || Math.abs(x) > 218 || Math.abs(z) > 218) return;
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
    socket.on('hit', (i, next) => {
      const m = mine(), car = m?.r.cars.find(k => k.driver === id);
      const b = Number(next?.b), start = Number(next?.start);
      if (!m || !Number.isInteger(i) || i < 0 || i >= 32 || !Number.isInteger(b) || b < 0 || b >= 25
        || !Number.isFinite(start) || !allow('hit:' + id, 10, 10000)) return;
      socket.to(m.r.code).emit('down', i, { b, start });
    });
    socket.on('shop:buy', (item, ack) => {
      ack = reply(ack);
      const m = mine();
      if (!m || !Object.hasOwn(PRICES, item)) return ack({ error: 'Mahsulot topilmadi' });
      if (!m.p.s || Math.hypot(m.p.s.x, m.p.s.z) > 8) return ack({ error: 'Do‘konga yaqinlashing' });
      if (!allow('buy:' + id, 10, 10000)) return ack({ error: 'Sekinroq' });
      const price = PRICES[item];
      if (ONCE.includes(item) && wallet(id).inv[item]) return ack({ error: 'Bu sizda bor' });
      const paid = db.prepare('UPDATE users SET money=money-? WHERE id=? AND money>=?').run(price, id, price);
      if (!paid.changes) return ack({ error: 'Pul yetarli emas' });
      db.prepare(`INSERT INTO inventory VALUES(?,?,?)
        ON CONFLICT(user_id,item) DO UPDATE SET qty=qty+excluded.qty`).run(id, item, item === 'ammo' ? 24 : 1);
      db.prepare('INSERT INTO purchases VALUES(?,?,?,?)').run(id, item, price, Date.now());
      socket.emit('wallet', wallet(id));
      ack({});
    });
    socket.on('item:use', (item, ack) => {
      ack = reply(ack);
      if (ONCE.includes(item) || item === 'ammo') return ack({ error: 'Bu o‘zi ishlaydi' });
      const m = mine(), car = m?.r.cars[m.p.lastCar];
      if (item === 'paint' && !car) return ack({ error: 'Avval biror mashinani haydab ko‘ring' });
      const used = db.prepare('UPDATE inventory SET qty=qty-1 WHERE user_id=? AND item=? AND qty>0').run(id, String(item));
      if (!used.changes) return ack({ error: 'Sizda yo‘q' });
      if (item === 'paint') {
        const colors = ['#a5121f', '#d99a00', '#14478f', '#178a4c', '#7b2cbf', '#111111'];
        car.color = colors[(colors.indexOf(car.color) + 1) % colors.length];
        sendCars(m.r);
      }
      socket.emit('wallet', wallet(id));
      ack({});
    });
    const where = m => m.r.cars.find(c => c.driver === id) || m.p.s;
    const pay = sum => {
      db.prepare('UPDATE users SET money=money+? WHERE id=?').run(sum, id);
      socket.emit('wallet', wallet(id));
    };
    socket.on('pop', i => {
      const m = mine(), at = m && where(m);
      if (!at || !Number.isInteger(i) || i < 0 || i >= 20) return;
      const blocks = [-80, -40, 0, 40, 80];
      const x = blocks[i % 5] + 13, z = blocks[Math.floor(i / 5)] + (i % 2 ? 5 : -5);
      if (Math.hypot(at.x - x, at.z - z) > 4 || !allow(`pop:${id}:${i}`, 1, 60000)) return;
      pay(5);
      socket.to(m.r.code).emit('popped', i);
    });
    let job = null;
    socket.on('job:start', (i, ack) => {
      ack = reply(ack);
      if (!mine() || !Number.isInteger(i) || !MISSIONS[i]) return ack({ error: 'Topshiriq topilmadi' });
      if (!allow('job:' + id, 6, 60000)) return ack({ error: 'Biroz kuting' });
      const [points, time, reward] = MISSIONS[i];
      job = { i, points, reward, step: 0, end: Date.now() + time * 1000 + 3000 };
      ack({ points, time });
    });
    socket.on('job:step', (_, ack) => {
      ack = reply(ack);
      const m = mine(), at = m && where(m);
      if (!job || !at || Date.now() > job.end) return ack({ error: 'Faol topshiriq yo‘q' });
      const [x, z] = job.points[job.step];
      if (Math.hypot(at.x - x, at.z - z) > 10) return ack({ error: 'Server sizni hali nuqtada ko‘rmayapti' });
      if (++job.step < job.points.length) return ack({ step: job.step });
      // one reward per mission per 3 minutes
      const reward = allow(`done:${id}:${job.i}`, 1, 180000) ? job.reward : 0;
      job = null;
      if (!reward) return ack({ error: 'Bu topshiriq uchun yaqinda pul oldingiz' });
      pay(reward);
      ack({ reward });
    });
    const add = (item, n) => db.prepare(`INSERT INTO inventory VALUES(?,?,?)
      ON CONFLICT(user_id,item) DO UPDATE SET qty=qty+excluded.qty`).run(id, item, n);
    socket.on('reload', (_, ack) => {
      ack = reply(ack);
      const inv = wallet(id).inv, n = Math.min(12 - (inv.clip || 0), inv.ammo || 0);
      if (n <= 0) return ack({ error: 'O‘q yo‘q. Do‘kondan oling' });
      add('ammo', -n); add('clip', n);
      socket.emit('wallet', wallet(id));
      ack({});
    });
    socket.on('shoot', (_, ack) => {
      ack = reply(ack);
      if (!allow('shoot:' + id, 10, 1000) || !wallet(id).inv.clip) return ack({ error: 'O‘q yo‘q' });
      add('clip', -1);
      socket.emit('wallet', wallet(id));
      ack({});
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
