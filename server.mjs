import { createServer } from 'node:http';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { startBot } from './bot.mjs';

const { BOT_TOKEN, APP_URL, ADMIN_TELEGRAM_IDS = '', DB_PATH = './newbron.sqlite', PORT = 3000 } = process.env;
const owners = new Set(ADMIN_TELEGRAM_IDS.split(',').map(id => id.trim()).filter(Boolean));
const categories = ['Sartarosh', 'Salon', 'Klinika', 'Avtoservis', 'Boshqa'];
const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS slots (
    id INTEGER PRIMARY KEY, organization TEXT NOT NULL, service TEXT NOT NULL,
    category TEXT NOT NULL, starts INTEGER NOT NULL, duration INTEGER NOT NULL,
    price INTEGER NOT NULL, customer TEXT, customer_name TEXT,
    recovered INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0, admin_id TEXT
  );
  CREATE TABLE IF NOT EXISTS registrations (
    telegram_id TEXT PRIMARY KEY, phone TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS service_admins (
    telegram_id TEXT PRIMARY KEY, category TEXT
  );
`);
db.exec('BEGIN IMMEDIATE');
try {
  if (!db.prepare("SELECT 1 FROM pragma_table_info('slots') WHERE name='admin_id'").get()) {
    db.exec('ALTER TABLE slots ADD COLUMN admin_id TEXT');
  }
  if (!db.prepare("SELECT 1 FROM pragma_table_info('service_admins') WHERE name='category'").get()) {
    db.exec('ALTER TABLE service_admins ADD COLUMN category TEXT');
  }
  db.exec('CREATE INDEX IF NOT EXISTS slots_admin ON slots (admin_id, category, starts); COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  throw error;
}

const findRegistration = db.prepare('SELECT 1 FROM registrations WHERE telegram_id=?');
const isRegistered = id => Boolean(findRegistration.get(id));
const saveRegistration = db.prepare(`
  INSERT INTO registrations (telegram_id, phone) VALUES (?, ?)
  ON CONFLICT (telegram_id) DO UPDATE SET phone=excluded.phone
`);
const findServiceAdmin = db.prepare('SELECT category FROM service_admins WHERE telegram_id=?');
const grantServiceAdmin = db.prepare(`
  INSERT INTO service_admins (telegram_id, category) VALUES (?, ?)
  ON CONFLICT (telegram_id) DO UPDATE SET category=excluded.category
`);
const revokeServiceAdmin = db.prepare('DELETE FROM service_admins WHERE telegram_id=?');
const listServiceAdmins = db.prepare('SELECT telegram_id AS telegramId, category FROM service_admins ORDER BY telegram_id');
const unassigned = 'NOT EXISTS (SELECT 1 FROM service_admins WHERE telegram_id=slots.admin_id AND service_admins.category=slots.category)';

if (!BOT_TOKEN && !db.prepare('SELECT 1 FROM slots LIMIT 1').get()) {
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() + 1);
  const add = db.prepare('INSERT INTO slots (organization,service,category,starts,duration,price,customer,customer_name) VALUES (?,?,?,?,?,?,?,?)');
  add.run('Lola Studio', 'Soch turmagi', 'Salon', +start + 6.5 * 3600000, 60, 120000, null, null);
  add.run('Medline Clinic', 'Stomatolog ko‘rigi', 'Klinika', +start + 9 * 3600000, 30, 150000, null, null);
  add.run('AutoPoint', 'Avtomobil diagnostikasi', 'Avtoservis', +start + 11 * 3600000, 45, 180000, null, null);
  add.run('Lola Studio', 'Manikyur', 'Salon', +start + 12 * 3600000, 60, 90000, 'demo-original', 'Demo mijoz');
}

const staticFiles = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']]
].map(([url, [file, type]]) => [url, [readFileSync(new URL('./' + file, import.meta.url)), type]]));

function userFor(req) {
  if (!BOT_TOKEN) {
    const id = req.headers['x-demo-id'];
    return { id: /^[a-f0-9-]{36}$/.test(id || '') ? id : randomUUID(), name: 'Demo mijoz', role: 'service_admin' };
  }
  const params = new URLSearchParams(req.headers['x-telegram-init-data']);
  const hash = params.get('hash') || '';
  const authDate = Number(params.get('auth_date'));
  const age = Date.now() / 1000 - authDate;
  if (!/^[a-f0-9]{64}$/.test(hash) || !Number.isSafeInteger(authDate) || age < -60 || age > 86400) return null;
  params.delete('hash');
  params.sort();
  const data = [...params].map(([key, value]) => key + '=' + value).join('\n');
  const key = createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const expected = createHmac('sha256', key).update(data).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return null;
  try {
    const user = JSON.parse(params.get('user'));
    if (!Number.isSafeInteger(user?.id)) return null;
    const id = String(user.id);
    const category = findServiceAdmin.get(id)?.category;
    const role = owners.has(id) ? 'owner' : category ? 'service_admin' : 'customer';
    return { id, name: [user.first_name, user.last_name].filter(Boolean).join(' '), role, category };
  } catch {
    return null;
  }
}

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  let payload = '';
  for await (const chunk of req) {
    payload += chunk;
    if (payload.length > 32768) throw new Error('Invalid request body');
  }
  return JSON.parse(payload);
}

async function route(req, res) {
  const path = new URL(req.url, 'http://localhost').pathname;
  const file = staticFiles.get(path);
  if (req.method === 'GET' && file) {
    res.writeHead(200, { 'content-type': file[1] + '; charset=utf-8', 'cache-control': 'no-cache' });
    return res.end(file[0]);
  }
  const user = userFor(req);
  if (BOT_TOKEN && req.method === 'GET' && path === '/api/slots' &&
      (!req.headers['x-telegram-init-data'] || (user && !isRegistered(user.id)))) {
    const slots = db.prepare(`
      SELECT id, organization, service, category, starts, duration, price, revision, 'open' AS status
      FROM slots WHERE starts>? AND customer IS NULL ORDER BY starts
    `).all(Date.now());
    return send(res, 200, { slots, role: 'guest', admin: false });
  }
  if (!user) {
    const error = req.headers['x-telegram-init-data']
      ? 'Telegram sessiyasini tasdiqlab bo‘lmadi. Oynani yoping va bot menyusidagi NewBron tugmasini qayta bosing.'
      : 'Telegram kirish ma’lumotini yubormadi. Oynani yoping va bot menyusidagi NewBron tugmasidan oching.';
    return send(res, 401, { error });
  }
  if (BOT_TOKEN && !isRegistered(user.id)) {
    return send(res, 403, { error: 'Ilovani yoping, bot chatida /start yuboring va telefon raqamingizni ulashing.' });
  }

  if (req.method === 'POST' && path === '/api/service-admins') {
    if (user.role !== 'owner') return send(res, 403, { error: 'Ruxsat berish huquqi faqat bosh adminda.' });
    let body;
    try { body = await readBody(req); } catch { return send(res, 400, { error: 'Telegram ID’ni tekshiring.' }); }
    const id = typeof body?.telegramId === 'string' ? body.telegramId.trim() : '';
    if (!/^[1-9]\d{0,15}$/.test(id) || !Number.isSafeInteger(Number(id))) {
      return send(res, 400, { error: 'Telegram ID’ni raqam bilan kiriting. Uni botdagi /id buyrug‘idan olish mumkin.' });
    }
    if (owners.has(id)) return send(res, 400, { error: 'Bu ID bosh adminga tegishli. Xizmat adminining ID’sini kiriting.' });
    if (body.revoke === true) {
      revokeServiceAdmin.run(id);
      return send(res, 200, { ok: true });
    }
    if (!categories.includes(body.category)) return send(res, 400, { error: 'Xizmat toifasini tanlang.' });
    grantServiceAdmin.run(id, body.category);
    return send(res, 200, { ok: true });
  }

  if (user.role === 'owner') {
    if (req.method === 'GET' && path === '/api/slots') {
      const unassignedSlots = db.prepare('SELECT id, category, organization, service, starts FROM slots WHERE starts>? AND ' + unassigned + ' ORDER BY starts').all(Date.now());
      return send(res, 200, { role: user.role, slots: [], serviceAdmins: listServiceAdmins.all(), unassignedSlots });
    }
    if (req.method === 'POST' && path === '/api/assign-slot') {
      let body;
      try { body = await readBody(req); } catch { return send(res, 400, { error: 'Ma’lumotlarni tekshiring.' }); }
      if (!Number.isSafeInteger(body?.id) || typeof body.telegramId !== 'string' || owners.has(body.telegramId)) {
        return send(res, 400, { error: 'Vaqt va xizmat adminini tanlang.' });
      }
      const result = db.prepare(`
        UPDATE slots SET admin_id=?, revision=revision+1 WHERE id=? AND starts>? AND ${unassigned}
          AND EXISTS (SELECT 1 FROM service_admins WHERE telegram_id=? AND service_admins.category=slots.category)
      `).run(body.telegramId, body.id, Date.now(), body.telegramId);
      if (!result.changes) return send(res, 409, { error: 'Vaqt yoki admin ruxsati o‘zgargan. Qayta urinib ko‘ring.' });
      return send(res, 200, { ok: true });
    }
    return send(res, 403, { error: 'Bosh admin hisobida xizmat adminiga ruxsat berish mumkin.' });
  }

  const admin = user.role === 'service_admin';
  if (req.method === 'GET' && path === '/api/slots') {
    const scope = BOT_TOKEN && admin ? [user.id, user.category] : [];
    const where = scope.length ? ' AND admin_id=? AND category=?' : '';
    const phone = admin ? ', (SELECT phone FROM registrations WHERE telegram_id=slots.customer) AS customer_phone' : '';
    const rows = db.prepare('SELECT slots.*' + phone + ' FROM slots WHERE starts > ?' + where + ' ORDER BY starts').all(Date.now(), ...scope);
    const slots = rows.map(s => ({
      id: s.id, organization: s.organization, service: s.service, category: s.category,
      starts: s.starts, duration: s.duration, price: s.price, revision: s.revision,
      status: !s.customer ? 'open' : s.customer === user.id ? 'mine' : 'booked',
      customerName: admin ? s.customer_name : undefined,
      customerPhone: admin ? s.customer_phone : undefined
    }));
    const stats = admin && db.prepare('SELECT count(*) AS count, coalesce(sum(price),0) AS amount FROM slots WHERE recovered = 1 AND customer IS NOT NULL' + where).get(...scope);
    return send(res, 200, { slots, stats, admin, category: user.category, role: user.role, demo: !BOT_TOKEN });
  }

  if (req.method === 'POST' && path === '/api/slots') {
    if (!admin) return send(res, 403, { error: 'Vaqt qo‘shish huquqi faqat xizmat adminida.' });
    let body;
    try { body = await readBody(req); } catch { return send(res, 400, { error: 'Ma’lumotlarni tekshiring.' }); }
    const assignedCategory = BOT_TOKEN ? findServiceAdmin.get(user.id)?.category : undefined;
    if (BOT_TOKEN && !assignedCategory) return send(res, 403, { error: 'Xizmat admini ruxsati bekor qilingan.' });
    const { organization, service, starts, startsList = [starts], duration, price, customerName } = body || {};
    const category = assignedCategory ?? body?.category;
    const validText = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 120;
    const hasCustomer = typeof customerName === 'string' && customerName.trim() !== '';
    const now = Date.now();
    const checks = [
      [validText(organization), 'Tashkilot nomini kiriting (120 belgigacha).'],
      [validText(service), 'Xizmat nomini kiriting (120 belgigacha).'],
      [categories.includes(category), 'Xizmat toifasini tanlang.'],
      [Number.isSafeInteger(duration) && duration >= 1 && duration <= 720, 'Davomiylikni 1–720 daqiqa oralig‘ida kiriting.'],
      [Number.isSafeInteger(price) && price >= 0 && price <= 1000000000, 'Narxni 0–1 000 000 000 oralig‘ida butun son qilib kiriting.'],
      [!hasCustomer || validText(customerName), 'Mijoz ismini 120 belgigacha kiriting.']
    ];
    const invalid = checks.find(([valid]) => !valid);
    if (invalid) return send(res, 400, { error: invalid[1] });
    if (!Array.isArray(startsList) || !startsList.length || !startsList.every(Number.isSafeInteger)) {
      return send(res, 400, { error: 'Sana va soatlarni to‘liq kiriting.' });
    }
    if (new Set(startsList).size !== startsList.length) {
      return send(res, 400, { error: 'Bir xil soat takrorlangan. Takroriy soatni olib tashlang.' });
    }
    if (startsList.some(time => time <= now)) {
      return send(res, 400, { error: 'Soatlardan biri o‘tib ketgan. Toshkent vaqti bilan kelajakdagi soatlarni kiriting.' });
    }
    if (startsList.some(time => time > now + 365 * 86400000)) {
      return send(res, 400, { error: 'Vaqtlarni keyingi 365 kun ichidan tanlang.' });
    }

    const insert = db.prepare('INSERT INTO slots (organization,service,category,starts,duration,price,customer,customer_name,admin_id) VALUES (?,?,?,?,?,?,?,?,?)');
    const cleanName = hasCustomer ? customerName.trim() : null;
    db.exec('BEGIN');
    try {
      for (const time of startsList) {
        insert.run(organization.trim(), service.trim(), category, time, duration, price, hasCustomer ? 'manual:' + randomUUID() : null, cleanName, BOT_TOKEN ? user.id : null);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return send(res, 201, { ok: true, count: startsList.length });
  }

  const action = /^\/api\/slots\/(\d+)\/(book|cancel)$/.exec(path);
  if (req.method === 'POST' && action) {
    if (BOT_TOKEN && admin && action[2] === 'book') {
      return send(res, 403, { error: 'Bron qilish mijozlar uchun mavjud.' });
    }
    let body;
    try { body = await readBody(req); } catch { return send(res, 400, { error: 'So‘rovni qayta yuboring.' }); }
    if (!Number.isSafeInteger(body?.revision)) return send(res, 400, { error: 'Ro‘yxatni yangilang.' });
    const id = Number(action[1]);
    const result = action[2] === 'book'
      ? db.prepare('UPDATE slots SET customer=?,customer_name=?,revision=revision+1 WHERE id=? AND revision=? AND starts>? AND customer IS NULL')
        .run(user.id, user.name, id, body.revision, Date.now())
      : db.prepare(`
        UPDATE slots SET customer=NULL,customer_name=NULL,recovered=1,revision=revision+1
        WHERE id=? AND revision=? AND starts>? AND customer IS NOT NULL
          AND (customer=? OR ?=1 OR (admin_id=? AND EXISTS (
            SELECT 1 FROM service_admins WHERE telegram_id=? AND service_admins.category=slots.category
          )))
      `).run(id, body.revision, Date.now(), user.id, Number(!BOT_TOKEN && admin), user.id, user.id);
    if (!result.changes) return send(res, 409, { error: 'Bu vaqt yangilangan. Ro‘yxatni tekshirib, qayta urinib ko‘ring.' });
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'Sahifa topilmadi.' });
}

const server = createServer((req, res) => route(req, res).catch(error => {
  console.error(error);
  if (!res.headersSent) send(res, 500, { error: 'Serverda xatolik yuz berdi.' });
  else res.end();
}));
server.listen(Number(PORT), BOT_TOKEN ? '0.0.0.0' : '127.0.0.1', () => {
  console.log('NewBron http://localhost:' + server.address().port);
});

if (BOT_TOKEN) {
  if (APP_URL && new URL(APP_URL).protocol !== 'https:') throw new Error('APP_URL https:// bilan boshlanishi kerak.');
  void startBot(BOT_TOKEN, APP_URL, {
    isRegistered,
    register: (id, phone) => saveRegistration.run(id, phone)
  });
}
