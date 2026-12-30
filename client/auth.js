import { SERVER_URL } from './config.js';

export async function api(path, body) {
  let res;
  try {
    res = await fetch(SERVER_URL + '/api/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
  } catch { throw new Error('No connection to the server.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Server error.');
  return data;
}
export const getToken = () => sessionStorage.getItem('token');
export const setToken = t => t ? sessionStorage.setItem('token', t) : sessionStorage.removeItem('token');
