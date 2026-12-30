import { api, getToken, setToken } from './auth.js';
import { connect } from './multiplayer.js';

const $ = id => document.getElementById(id);
let net = null, me = null, registering = false, roomCode = '';
const say = text => { $('message').textContent = text || ''; };
const screen = name => ['authForm', 'dashboard', 'room'].forEach(id => { $(id).hidden = id !== name; });

async function busy(button, work) {
  button.disabled = true; say('');
  try { await work(); } catch (e) { say(e.message); }
  button.disabled = false;
}

function showRoom(r) {
  roomCode = r.code;
  $('roomCode').textContent = r.code;
  $('count').textContent = `Players: ${r.players.length} of ${r.max}`;
  $('players').replaceChildren(...r.players.map(p => {
    const li = document.createElement('li');
    li.textContent = p.nick + (p.id === r.hostId ? ' (host)' : '') +
      (p.id === me?.id ? ' (you)' : '') + (p.online ? '' : ', reconnecting…');
    return li;
  }));
  screen('room');
}

function signedOut(text) {
  net?.close(); net = null; me = null;
  setToken(null); $('status').textContent = '';
  screen('authForm'); say(text);
}

function start() {
  screen('dashboard');
  $('who').textContent = 'Connecting…'; $('stats').textContent = '';
  net = connect(getToken(), {
    status: t => { $('status').textContent = t; },
    me: u => { me = u; $('who').textContent = u.nick; $('stats').textContent = `Level ${u.level}, $${u.money}`; },
    room: showRoom,
    lost: text => { screen('dashboard'); say(text); },
    expired: text => signedOut(text || 'Session ended. Log in again.')
  });
}

$('switch').onclick = () => {
  registering = !registering;
  $('confirmRow').hidden = !registering;
  $('authTitle').textContent = $('submit').textContent = registering ? 'Register' : 'Log in';
  $('switch').textContent = registering ? 'Already have an account? Log in' : 'Create account';
  say('');
};
$('show').onchange = e => { $('password').type = $('confirm').type = e.target.checked ? 'text' : 'password'; };
$('authForm').onsubmit = e => {
  e.preventDefault();
  busy($('submit'), async () => {
    const { token } = await api(registering ? 'register' : 'login',
      { nick: $('nick').value, password: $('password').value, confirm: $('confirm').value });
    setToken(token);
    $('password').value = $('confirm').value = '';
    start();
  });
};
$('create').onclick = () => busy($('create'), async () => showRoom(await net.create()));
$('join').onclick = () => busy($('join'), async () => showRoom(await net.join($('code').value)));
$('leave').onclick = () => busy($('leave'), async () => { await net.leave(); screen('dashboard'); });
$('logout').onclick = () => busy($('logout'), async () => {
  await api('logout', { token: getToken() }); signedOut('Logged out.');
});
$('copy').onclick = () => busy($('copy'), async () => {
  await navigator.clipboard.writeText(roomCode); say('Code copied.');
});
$('share').onclick = () => busy($('share'), async () => {
  if (!navigator.share) throw new Error('Sharing is not supported here. Use Copy code.');
  await navigator.share({ text: `Join my Coral Coast room: ${roomCode}\n${location.origin}` })
    .catch(e => { if (e.name !== 'AbortError') throw e; });
});

const play = document.createElement('button');
play.textContent = 'O‘ynash (3D)';
play.onclick = () => { location.href = 'game.html?room=' + roomCode; };
$('leave').before(play);

if (getToken()) start();
