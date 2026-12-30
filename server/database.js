const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const file = path.resolve(__dirname, '..', process.env.DB_PATH || 'database/game.db');
fs.mkdirSync(path.dirname(file), { recursive: true });
const db = new DatabaseSync(file);
db.exec(`
  CREATE TABLE IF NOT EXISTS users(
    id INTEGER PRIMARY KEY, nick TEXT NOT NULL, nick_key TEXT NOT NULL UNIQUE,
    salt TEXT NOT NULL, hash TEXT NOT NULL,
    money INTEGER NOT NULL DEFAULT 500, level INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE IF NOT EXISTS sessions(
    token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires INTEGER NOT NULL);
`);
module.exports = db;
