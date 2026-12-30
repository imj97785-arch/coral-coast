const crypto = require('crypto');
const { promisify } = require('util');
const express = require('express');
const db = require('./database');
const { allow } = require('./security');

const scrypt = promisify(crypto.scrypt);
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const publicUser = u => ({ id: u.id, nick: u.nick, money: u.money, level: u.level });

function userFromToken(token) {
  if (typeof token !== 'string') return null;
  return db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.expires>?`).get(sha(token), Date.now()) || null;
}
function newSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(sha(token), userId, Date.now() + 7 * 864e5);
  return token;
}

const router = express.Router();
const fail = (res, code, error) => res.status(code).json({ error });
const readBody = req => ({
  nick: String(req.body?.nick ?? '').trim().normalize('NFC'),
  password: String(req.body?.password ?? ''),
  confirm: String(req.body?.confirm ?? '')
});

router.post('/register', async (req, res, next) => {
  try {
    const { nick, password, confirm } = readBody(req);
    if (!nick || !password || !confirm) return fail(res, 400, 'Fill in every field.');
    if (!/^[\p{L}\p{N}_]{3,20}$/u.test(nick)) return fail(res, 400, 'Nickname: 3-20 letters, numbers or _.');
    if (password.length < 8 || password.length > 128) return fail(res, 400, 'Password: 8-128 characters.');
    if (password !== confirm) return fail(res, 400, 'Passwords do not match.');
    if (!allow('reg:' + req.ip, 5, 3600000)) return fail(res, 429, 'Too many registrations. Try again in an hour.');
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = (await scrypt(password, salt, 64)).toString('hex');
    let id;
    try {
      id = Number(db.prepare('INSERT INTO users(nick,nick_key,salt,hash) VALUES(?,?,?,?)')
        .run(nick, nick.toLowerCase(), salt, hash).lastInsertRowid);
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) return fail(res, 409, 'That nickname is taken.');
      throw e;
    }
    res.json({ token: newSession(id) });
  } catch (e) { next(e); }
});

router.post('/login', async (req, res, next) => {
  try {
    const { nick, password } = readBody(req);
    if (!nick || !password || password.length > 128) return fail(res, 400, 'Enter nickname and password.');
    if (!allow('login:' + req.ip, 10, 60000)) return fail(res, 429, 'Too many attempts. Wait a minute.');
    const u = db.prepare('SELECT * FROM users WHERE nick_key=?').get(nick.toLowerCase());
    const hash = await scrypt(password, u ? u.salt : 'none', 64);
    if (!u || !crypto.timingSafeEqual(hash, Buffer.from(u.hash, 'hex')))
      return fail(res, 401, 'Wrong nickname or password.');
    res.json({ token: newSession(u.id) });
  } catch (e) { next(e); }
});

router.post('/logout', (req, res) => {
  db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha(String(req.body?.token)));
  res.json({ ok: true });
});

module.exports = { router, userFromToken, publicUser };
