import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import './public/rules.js';

const { Rules } = globalThis;
const FILES = { '/': ['index.html', 'text/html'], '/rules.js': ['rules.js', 'text/javascript'], '/app.js': ['app.js', 'text/javascript'] };

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

export function createApp({ dbPath = ':memory:', staffPassword }) {
  const db = new DatabaseSync(dbPath);
  // The primary key on taken_cells is what makes double booking impossible.
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS bookings (id INTEGER PRIMARY KEY, service TEXT NOT NULL, barber TEXT NOT NULL,
      date TEXT NOT NULL, start INTEGER NOT NULL, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS taken_cells (barber TEXT, date TEXT, cell INTEGER,
      booking INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE, PRIMARY KEY (barber, date, cell));`);

  const salt = randomBytes(16);
  const hash = scryptSync(staffPassword, salt, 32);
  const sessions = new Map();
  let failures = [];

  const taken = (barber, date) => db.prepare('SELECT cell FROM taken_cells WHERE barber = ? AND date = ?').all(barber, date).map((r) => r.cell);
  const sid = (req) => /(?:^|; )sid=([a-f0-9]+)/.exec(req.headers.cookie ?? '')?.[1];
  const requireStaff = (req) => { if (!((sessions.get(sid(req)) ?? 0) > Date.now())) throw new HttpError(401, 'Sign in as staff first.'); };

  async function body(req) {
    // Requiring JSON makes browsers block cross-site form posts.
    if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'Send JSON.');
    let text = '';
    for await (const chunk of req) { text += chunk; if (text.length > 10_000) throw new HttpError(413, 'Too large.'); }
    try { return JSON.parse(text); } catch { throw new HttpError(400, 'Invalid JSON.'); }
  }

  function book(b) {
    const error = Rules.check(b);
    if (error) throw new HttpError(400, error);
    const { mins } = Rules.services.find((s) => s.id === b.service);
    db.exec('BEGIN IMMEDIATE');
    try {
      const { lastInsertRowid: id } = db.prepare('INSERT INTO bookings (service, barber, date, start, name) VALUES (?, ?, ?, ?, ?)')
        .run(b.service, b.barber, b.date, b.start, b.name.trim());
      const add = db.prepare('INSERT INTO taken_cells VALUES (?, ?, ?, ?)');
      for (const c of Rules.cells(b.start, mins)) add.run(b.barber, b.date, c, id);
      db.exec('COMMIT');
      return { id: Number(id) };
    } catch (e) {
      db.exec('ROLLBACK');
      if (/UNIQUE/.test(e.message)) throw new HttpError(409, 'Someone just took that time. Pick another.');
      throw e;
    }
  }

  async function route(req, url) {
    const at = `${req.method} ${url.pathname}`;
    const q = url.searchParams;
    if (at === 'GET /api/health') return { ok: true, staff: (sessions.get(sid(req)) ?? 0) > Date.now() };
    if (at === 'GET /api/taken') return taken(q.get('barber') ?? '', q.get('date') ?? '');
    if (at === 'POST /api/bookings') return book(await body(req));
    if (at === 'POST /api/login') {
      const { password } = (await body(req)) ?? {};
      failures = failures.filter((t) => t > Date.now() - 60_000);
      if (failures.length >= 5) throw new HttpError(429, 'Too many attempts. Wait a minute.');
      if (typeof password !== 'string' || !timingSafeEqual(scryptSync(password, salt, 32), hash)) {
        failures.push(Date.now());
        throw new HttpError(401, 'Wrong password.');
      }
      const id = randomBytes(24).toString('hex');
      sessions.set(id, Date.now() + 8 * 3600_000);
      return { ok: true, cookie: id };
    }
    if (at === 'GET /api/day') {
      requireStaff(req);
      return db.prepare('SELECT * FROM bookings WHERE date = ? ORDER BY start').all(q.get('date') ?? '');
    }
    const del = /^DELETE \/api\/bookings\/(\d+)$/.exec(at);
    if (del) {
      requireStaff(req);
      if (!db.prepare('DELETE FROM bookings WHERE id = ?').run(Number(del[1])).changes) throw new HttpError(404, 'Booking not found.');
      return { ok: true };
    }
    throw new HttpError(404, 'Not found.');
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      if (req.method === 'GET' && FILES[url.pathname]) {
        const [file, type] = FILES[url.pathname];
        res.setHeader('Content-Type', `${type}; charset=utf-8`);
        return res.end(await readFile(new URL(`./public/${file}`, import.meta.url)));
      }
      const { cookie, ...data } = [await route(req, url)].map((r) => (Array.isArray(r) ? { list: r } : r))[0];
      if (cookie) res.setHeader('Set-Cookie', `sid=${cookie}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(data.list ?? data));
    } catch (e) {
      if (!e.status) console.error(e);
      res.writeHead(e.status ?? 500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.status ? e.message : 'Something went wrong.' }));
    }
  });
  server.on('close', () => db.close());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const staffPassword = process.env.STAFF_PASSWORD || randomBytes(6).toString('hex');
  const port = process.env.PORT || 3000;
  createApp({ dbPath: process.env.DB_PATH || 'bookings.db', staffPassword }).listen(port, '127.0.0.1', () => {
    console.log(`Corner Chair is running at http://localhost:${port}`);
    if (!process.env.STAFF_PASSWORD) console.log(`Staff password for this run: ${staffPassword}`);
  });
}
