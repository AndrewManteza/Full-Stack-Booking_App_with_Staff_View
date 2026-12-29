{
const $ = (id) => document.getElementById(id);
const R = globalThis.Rules;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const clock = (t) => `${(Math.floor(t / 60) + 11) % 12 + 1}:${String(t % 60).padStart(2, '0')} ${t < 720 ? 'am' : 'pm'}`;
const service = (id) => R.services.find((s) => s.id === id);

// Talks to the Node server.
const remote = {
  async call(path, method = 'GET', data) {
    const r = await fetch('/api/' + path, { method, headers: data && { 'Content-Type': 'application/json' }, body: data && JSON.stringify(data) });
    const out = await r.json();
    if (!r.ok) throw Object.assign(new Error(out.error), { status: r.status });
    return out;
  },
  taken(barber, date) { return this.call('taken?' + new URLSearchParams({ barber, date })); },
  book(b) { return this.call('bookings', 'POST', b); },
  day(date) { return this.call('day?' + new URLSearchParams({ date })); },
  cancel(id) { return this.call('bookings/' + id, 'DELETE'); },
  login(password) { return this.call('login', 'POST', { password }); },
};

// Same interface, kept in this browser, so the page can be previewed without the server.
const local = {
  rows: null,
  load() {
    if (this.rows) return this.rows;
    try { this.rows = JSON.parse(localStorage.getItem('corner-chair-demo')); } catch { /* storage is optional */ }
    if (!Array.isArray(this.rows)) {
      this.rows = days.flatMap((d, i) => [['cut', 'Marco', 600, 'Theo'], ['both', 'Marco', 780, 'Priya'], ['beard', 'Dee', 570, 'Ade'], ['cut', 'Dee', 840, 'Lena'], ['kids', 'Sol', 660, 'Max'], ['both', 'Sol', 900, 'Jonah']]
        .filter((_, j) => (i + j) % 3).map(([s, barber, start, name], j) => ({ id: i * 10 + j + 1, service: s, barber, date: d, start, name })));
    }
    return this.rows;
  },
  save() { try { localStorage.setItem('corner-chair-demo', JSON.stringify(this.rows)); } catch { /* storage is optional */ } },
  async taken(barber, date) { return this.load().filter((b) => b.barber === barber && b.date === date).flatMap((b) => R.cells(b.start, service(b.service).mins)); },
  async book(b) {
    const error = R.check(b);
    if (error) throw new Error(error);
    const t = await this.taken(b.barber, b.date);
    if (R.cells(b.start, service(b.service).mins).some((c) => t.includes(c))) throw new Error('Someone just took that time. Pick another.');
    this.rows.push({ ...b, id: Math.max(0, ...this.rows.map((r) => r.id)) + 1 });
    this.save();
  },
  async day(date) { return this.load().filter((b) => b.date === date).sort((a, b) => a.start - b.start); },
  async cancel(id) { this.rows = this.load().filter((b) => b.id !== id); this.save(); },
};

const days = [];
for (let i = 0; days.length < 6; i++) {
  const d = new Date(); d.setDate(d.getDate() + i);
  const iso = R.localDate(d);
  if (!R.closed(iso) && R.free([], 60, R.nowFor(iso)).length) days.push(iso);
}
const label = (iso) => new Date(iso + 'T12:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const pick = { service: 'cut', barber: 'Marco', date: days[0], start: null };
let api = local, signedIn = true, staffDate = days[0], turn = 0;

const options = (name, list) => list.map(([value, html]) => `<label><input type="radio" name="${name}" value="${value}" ${pick[name] === value ? 'checked' : ''}><span>${html}</span></label>`).join('');

async function drawTimes() {
  const mine = ++turn, s = service(pick.service);
  try {
    const free = R.free(await api.taken(pick.barber, pick.date), s.mins, R.nowFor(pick.date));
    if (mine !== turn) return;
    if (!free.includes(pick.start)) pick.start = null;
    $('times').innerHTML = free.map((t) => `<label><input type="radio" name="start" value="${t}" ${pick.start === t ? 'checked' : ''}><span>${clock(t)}</span></label>`).join('') || '<p>Fully booked. Try another day or barber.</p>';
  } catch { $('times').innerHTML = '<p>Times could not load. Check your connection and choose the day again.</p>'; }
  summary();
}
function summary() {
  const s = service(pick.service);
  $('sum').textContent = `${s.name} with ${pick.barber}, ${label(pick.date)}${pick.start === null ? '' : ' at ' + clock(pick.start)}. $${s.price}, pay in the shop.`;
}
async function drawDay() {
  $('login').hidden = signedIn; $('day').hidden = !signedIn;
  if (!signedIn) return;
  $('sdate').innerHTML = days.map((d) => `<option value="${d}" ${d === staffDate ? 'selected' : ''}>${label(d)}</option>`).join('');
  try {
    const rows = await api.day(staffDate);
    $('cols').innerHTML = R.barbers.map((b) => {
      const list = rows.filter((r) => r.barber === b);
      return `<section><h3>${b}</h3>${list.map((r) => `<div class="bk"><b>${clock(r.start)}</b><span>${esc(r.name)}<small>${service(r.service).name}, ${service(r.service).mins} min</small></span><button data-id="${r.id}" aria-label="Cancel ${esc(r.name)}">Cancel</button></div>`).join('') || '<p>No bookings yet.</p>'}</section>`;
    }).join('');
  } catch (e) { if (e.status === 401) { signedIn = false; drawDay(); } else $('cols').textContent = 'Bookings could not load. Try again.'; }
}
function show(staff) {
  $('bookview').hidden = staff; $('staffview').hidden = !staff;
  $('tabbook').setAttribute('aria-pressed', !staff); $('tabstaff').setAttribute('aria-pressed', staff);
  if (staff) drawDay(); else drawTimes();
}

$('service').innerHTML = options('service', R.services.map((s) => [s.id, `<b>${s.name}</b>${s.mins} min, $${s.price}`]));
$('barber').innerHTML = options('barber', R.barbers.map((b) => [b, b]));
$('date').innerHTML = options('date', days.map((d) => [d, label(d)]));
$('f').addEventListener('change', (e) => {
  const { name, value } = e.target;
  if (!(name in pick)) return;
  $('msg').textContent = '';
  if (name === 'start') { pick.start = Number(value); summary(); } else { pick[name] = value; drawTimes(); }
});
$('f').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (pick.start === null) { $('msg').textContent = 'Pick a time first.'; return; }
  const done = `Booked: ${label(pick.date)} at ${clock(pick.start)} with ${pick.barber}. See it under Staff view.`;
  $('go').disabled = true;
  try {
    await api.book({ ...pick, name: $('name').value });
    staffDate = pick.date; pick.start = null; $('name').value = '';
    $('msg').textContent = done;
  } catch (err) { $('msg').textContent = err.message; }
  $('go').disabled = false;
  drawTimes();
});
$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { await api.login($('pw').value); $('pw').value = ''; $('lmsg').textContent = ''; signedIn = true; drawDay(); } catch (err) { $('lmsg').textContent = err.message; }
});
$('sdate').addEventListener('change', (e) => { staffDate = e.target.value; drawDay(); });
$('cols').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Confirm'; return; }
  try { await api.cancel(Number(b.dataset.id)); } catch { /* the redraw shows the current state */ }
  drawDay();
});
$('tabbook').onclick = () => show(false);
$('tabstaff').onclick = () => show(true);

drawTimes();
fetch('/api/health').then((r) => (r.ok ? r.json() : null)).then((h) => {
  if (h?.ok !== true) return;
  api = remote; signedIn = h.staff; $('mode').textContent = 'Demo app for a fictional barbershop. Bookings are saved in the shop database.';
  drawTimes();
}).catch(() => { /* no server: stay on the in-browser demo */ });
}
