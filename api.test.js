import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createApp } from './server.js';

const password = randomBytes(8).toString('hex');
const server = createApp({ staffPassword: password });
let base;
before(() => new Promise((ok) => server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; ok(); })));
after(() => { server.closeAllConnections(); server.close(); });

const d = new Date(); d.setDate(d.getDate() + (d.getDay() === 6 ? 2 : 1));
const date = Rules.localDate(d);
const post = (path, data, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data) });
const booking = { service: 'both', barber: 'Dee', date, start: 600, name: '<b>Ana</b>' };

test('books once and refuses any overlap', async () => {
  assert.equal((await post('/api/bookings', booking)).status, 200);
  assert.equal((await post('/api/bookings', booking)).status, 409);
  assert.equal((await post('/api/bookings', { ...booking, service: 'cut', start: 630 })).status, 409);
  assert.equal((await post('/api/bookings', { ...booking, service: 'cut', start: 660 })).status, 200);
  assert.deepEqual((await (await fetch(`${base}/api/taken?barber=Dee&date=${date}`)).json()).sort(), [600, 630, 660]);
});
test('ten simultaneous requests for one time give one booking', async () => {
  const all = await Promise.all(Array.from({ length: 10 }, () => post('/api/bookings', { ...booking, barber: 'Sol' })));
  assert.equal(all.filter((r) => r.status === 200).length, 1);
});
test('rejects bad input', async () => {
  for (const bad of [{ start: 545 }, { start: 1000 }, { barber: 'Nobody' }, { date: '2020-01-01' }, { name: ' ' }, { service: 'x' }]) {
    assert.equal((await post('/api/bookings', { ...booking, ...bad })).status, 400);
  }
  assert.equal((await post('/api/bookings', null)).status, 400);
});
test('staff routes need a session; cancelling frees the time', async () => {
  assert.equal((await fetch(`${base}/api/day?date=${date}`)).status, 401);
  assert.equal((await fetch(`${base}/api/bookings/1`, { method: 'DELETE' })).status, 401);
  assert.equal((await post('/api/login', { password: 'wrong' })).status, 401);
  const cookie = (await post('/api/login', { password })).headers.get('set-cookie').split(';')[0];
  const rows = await (await fetch(`${base}/api/day?date=${date}`, { headers: { cookie } })).json();
  assert.equal(rows.length, 3);
  assert.equal((await fetch(`${base}/api/bookings/1`, { method: 'DELETE', headers: { cookie } })).status, 200);
  assert.equal((await post('/api/bookings', booking)).status, 200);
});
