const telegram = window.Telegram?.WebApp;
const initData = telegram?.initData ||
  new URLSearchParams(window.location.hash.slice(1)).get('tgWebAppData') || '';
telegram?.ready();
telegram?.expand();

const select = query => document.querySelector(query);
const uuid = localStorage.getItem('newbron-demo') || crypto.randomUUID();
localStorage.setItem('newbron-demo', uuid);
const date = new Intl.DateTimeFormat('uz-UZ', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tashkent' });
const day = new Intl.DateTimeFormat('uz-UZ', { dateStyle: 'medium', timeZone: 'Asia/Tashkent' });
const dayKey = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Asia/Tashkent' });
const clock = new Intl.DateTimeFormat('uz-UZ', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Tashkent' });
const money = new Intl.NumberFormat('uz-UZ');
const formatMoney = amount => money.format(amount).replace(/[\u00a0\u202f]/g, ' ');
const priceText = amount => formatMoney(amount) + ' so‘m';
const notice = select('#notice');
const dialog = select('#confirm');
let view = 'open';
let category = 'Barchasi';
let state;
let pending;
let busy = false;
let requestNumber = 0;
let bookingMessageTimer;
let refreshError = '';

async function api(path, body) {
  const headers = { accept: 'application/json', 'x-demo-id': uuid, 'x-telegram-init-data': initData };
  const options = body === undefined ? { headers } : {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body)
  };
  const connectionError = 'NewBron serveriga ulanishda muammo yuz berdi. Birozdan so‘ng qayta urinib ko‘ring.';
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error(connectionError);
  }
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    throw new Error(connectionError);
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(connectionError);
  }
  if (!response.ok) throw new Error(data?.error || connectionError);
  return data;
}

function render() {
  if (!state) return;
  const views = select('#views');
  const isOwner = state.role === 'owner';
  select('#demo').hidden = !state.demo;
  select('#guest-access').hidden = state.role !== 'guest';
  select('.hero').hidden = isOwner;
  select('#access').hidden = !isOwner;
  select('#admin').hidden = isOwner || view !== 'admin';
  select('#schedule').hidden = isOwner;
  views.hidden = isOwner;
  if (isOwner) {
    const list = select('#service-admins');
    list.replaceChildren(...state.serviceAdmins.map(({ telegramId, category }) => {
      const row = document.createElement('li');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Ruxsatni bekor qilish';
      remove.setAttribute('aria-label', telegramId + ' uchun ruxsatni bekor qilish');
      remove.disabled = busy;
      remove.onclick = () => mutate('/api/service-admins', { telegramId, revoke: true },
        'Ruxsat bekor qilindi.', select('#grant-notice'));
      row.append(telegramId + ' · ' + (category || 'Toifa tanlanmagan') + ' ', remove);
      return row;
    }));
    if (!list.children.length) {
      const empty = document.createElement('li');
      empty.textContent = 'Xizmat adminlari hali qo‘shilmagan.';
      list.append(empty);
    }
    select('#unassigned').hidden = !state.unassignedSlots.length;
    select('#unassigned-slots').replaceChildren(...state.unassignedSlots.map(slot => {
      const row = document.createElement('li');
      const admins = state.serviceAdmins.filter(admin => admin.category === slot.category);
      const picker = document.createElement('select');
      picker.setAttribute('aria-label', 'Xizmat admini');
      picker.append(...admins.map(admin => new Option(admin.telegramId, admin.telegramId)));
      const assign = document.createElement('button');
      assign.type = 'button';
      assign.textContent = 'Biriktirish';
      assign.disabled = busy;
      assign.onclick = () => mutate('/api/assign-slot', { id: slot.id, telegramId: picker.value },
        'Vaqt xizmat adminiga biriktirildi.', select('#grant-notice'));
      row.textContent = [slot.organization, slot.service, slot.category, date.format(slot.starts)].join(' · ') + ' ';
      if (admins.length) row.append(picker, assign);
      else row.append('— Bu toifaga admin qo‘shing.');
      return row;
    }));
    return;
  }

  const categoryField = select('#create').elements.category;
  categoryField.disabled = Boolean(state.category);
  if (state.category) categoryField.value = state.category;

  const active = views.querySelector('[data-view=' + view + ']');
  for (const button of views.querySelectorAll('[data-view]')) {
    button.hidden = (button.dataset.view === 'admin') !== state.admin ||
      (state.role === 'guest' && button.dataset.view === 'mine');
  }
  pressIn(views, active);
  const chosen = state.slots.filter(slot => {
    if (view === 'admin') return true;
    if (view === 'mine') return slot.status === 'mine';
    return category === 'Barchasi' || category === slot.category;
  });
  select('#filters').hidden = view !== 'open';
  select('#heading').textContent = { open: 'Mavjud vaqtlar', mine: 'Mening bronlarim', admin: 'Xizmat jadvali' }[view];
  select('#count').textContent = chosen.length + ' ta';
  if (state.stats) select('#stats').textContent = 'Qayta band qilingan: ' + state.stats.count + ' ta · ' + priceText(state.stats.amount);
  const groups = new Map();
  for (const slot of chosen) {
    const key = JSON.stringify([slot.organization, slot.service, slot.category, dayKey.format(slot.starts), slot.duration, slot.price]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(slot);
  }
  const cards = [...groups.values()].map(slots => {
    const [first] = slots;
    const card = select('#card').content.firstElementChild.cloneNode(true);
    card.querySelector('.category').textContent = first.category;
    card.querySelector('h3').textContent = first.service;
    card.querySelector('.organization').textContent = first.organization;
    card.querySelector('.when').textContent = day.format(first.starts) + ' · ' + first.duration + ' daqiqa';
    card.querySelector('.price').textContent = priceText(first.price);
    card.querySelector('.time-grid').append(...slots.map(renderTime));
    return card;
  });
  if (!cards.length) {
    const empty = document.createElement('p');
    empty.textContent = view === 'mine' ? 'Sizda hali faol bron yo‘q.' : 'Hozircha bu yerda vaqtlar yo‘q.';
    cards.push(empty);
  }
  select('#slots').replaceChildren(...cards);
}

function renderTime(slot) {
  const button = select('#time-slot').content.firstElementChild.cloneNode(true);
  const open = slot.status === 'open';
  const canCancel = slot.status === 'mine' || (view === 'admin' && !open);
  const action = open ? 'book' : 'cancel';
  const hour = clock.format(slot.starts);
  button.dataset.status = open ? 'open' : 'booked';
  button.disabled = busy || state.role === 'guest' || !(canCancel || (open && view === 'open'));
  button.querySelector('.slot-hour').textContent = hour;
  const status = open ? 'Bo‘sh' : 'Band';
  button.querySelector('.slot-state').textContent = canCancel ? 'Band · Bekor qilish' : status;
  button.setAttribute('aria-label', hour + ' · ' + (canCancel ? 'Bronni bekor qilish' : status));
  const customer = button.querySelector('.customer');
  const customerDetails = [slot.customerName, slot.customerPhone].filter(Boolean).join(' · ');
  customer.hidden = view !== 'admin' || !customerDetails;
  customer.textContent = customerDetails;
  button.onclick = () => {
    pending = { slot, action };
    dialog.returnValue = '';
    select('#confirm-title').textContent = open ? 'Bronni tasdiqlaysizmi?' : 'Bronni bekor qilasizmi?';
    select('#confirm-details').textContent = slot.service + ' · ' + date.format(slot.starts) + ' · ' + priceText(slot.price);
    dialog.showModal();
  };
  return button;
}

async function refresh() {
  const request = ++requestNumber;
  try {
    const data = await api('/api/slots');
    if (request !== requestNumber) return;
    const changed = JSON.stringify(state) !== JSON.stringify(data);
    state = data;
    if (data.admin) view = 'admin';
    else if (view === 'admin' || data.role === 'guest') view = 'open';
    if (notice.textContent === 'Yuklanmoqda…' || notice.textContent === refreshError) notice.textContent = '';
    refreshError = '';
    if (changed) render();
  } catch (error) {
    if (request === requestNumber) {
      refreshError = error.message;
      notice.textContent = refreshError;
    }
  }
}

function pressIn(group, active) {
  for (const button of group.querySelectorAll('button')) button.setAttribute('aria-pressed', button === active);
}

function animateList() {
  const grid = select('#slots');
  grid.classList.remove('is-switching');
  requestAnimationFrame(() => requestAnimationFrame(() => grid.classList.add('is-switching')));
}

function changeView(button) {
  view = button.dataset.view;
  render();
  animateList();
}

select('#views').onclick = event => {
  const button = event.target.closest('[data-view]');
  if (!button || button.hidden || view === button.dataset.view) return;
  changeView(button);
};
select('#filters').onclick = event => {
  const button = event.target.closest('button');
  if (!button || category === button.textContent) return;
  category = button.textContent;
  pressIn(select('#filters'), button);
  render();
  animateList();
};

async function mutate(path, body, message, feedback = notice) {
  if (busy) return false;
  busy = true;
  render();
  try {
    await api(path, body);
    feedback.textContent = message;
    return true;
  } catch (error) {
    feedback.textContent = error.message;
    return false;
  } finally {
    await refresh();
    busy = false;
    render();
  }
}
dialog.onclose = async () => {
  if (dialog.returnValue !== 'yes' || !pending) return;
  const { slot, action } = pending;
  pending = undefined;
  const message = action === 'book' ? 'Bron qilindi' : 'Bron bekor qilindi. Vaqt qayta ochildi.';
  const ok = await mutate('/api/slots/' + slot.id + '/' + action, { revision: slot.revision }, '');
  if (!ok) return;
  if (action === 'cancel' && view === 'mine') {
    category = 'Barchasi';
    pressIn(select('#filters'), select('#filters button'));
    changeView(select('[data-view=open]'));
  }
  const notification = select('#booking-message');
  notification.textContent = message;
  clearTimeout(bookingMessageTimer);
  bookingMessageTimer = setTimeout(() => { notification.textContent = ''; }, 4500);
};

const createForm = select('#create');
createForm.elements.date.defaultValue = dayKey.format(Date.now());

function generateStarts() {
  const { date: dateInput, startTime, endTime, duration } = createForm.elements;
  const start = Date.parse(dateInput.value + 'T' + startTime.value + '+05:00');
  const end = Date.parse(dateInput.value + 'T' + endTime.value + '+05:00');
  const step = Number(duration.value) * 60000;
  if (!Number.isFinite(start) || !Number.isFinite(end) || !duration.validity.valid || step <= 0) return [];

  const times = [];
  const now = Date.now();
  for (let time = start; time + step <= end; time += step) {
    if (time > now) times.push(time);
  }
  return times;
}

function renderGeneratedTimes() {
  const times = generateStarts();
  select('#generated-times').textContent = times.length
    ? times.map(time => clock.format(time)).join(', ')
    : 'Kelajakdagi sana va xizmat davomiyligiga mos vaqt oralig‘ini tanlang.';
}

createForm.addEventListener('input', event => {
  if (['date', 'startTime', 'endTime', 'duration'].includes(event.target.name)) renderGeneratedTimes();
  if (event.target.name === 'price') {
    const value = event.target.value.replace(/\s/g, '');
    if (/^\d{1,10}$/.test(value)) event.target.value = formatMoney(Number(value));
  }
});
renderGeneratedTimes();

createForm.onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  const submit = form.querySelector('button[type=submit]');
  const feedback = select('#create-notice');
  const startsList = generateStarts();
  if (!startsList.length) {
    feedback.textContent = 'Tanlangan oraliqda xizmatga yetarli bo‘sh vaqt yo‘q.';
    return;
  }
  const price = values.price.replace(/\s/g, '');
  if (!/^\d{1,10}$/.test(price) || Number(price) > 1000000000) {
    feedback.textContent = 'Narxni 0–1 000 000 000 oralig‘ida butun son qilib kiriting.';
    return;
  }
  feedback.textContent = 'Saqlanmoqda…';
  submit.disabled = true;
  const ok = await mutate('/api/slots', {
    organization: values.organization, service: values.service, category: values.category,
    startsList, duration: Number(values.duration),
    price: Number(price), customerName: values.customerName
  }, startsList.length + ' ta vaqt jadvalga qo‘shildi.', feedback);
  if (ok) {
    form.reset();
    if (state.category) form.elements.category.value = state.category;
    renderGeneratedTimes();
  }
  submit.disabled = false;
};

select('#grant-access').onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  const form = event.currentTarget;
  const submit = form.querySelector('button[type=submit]');
  const feedback = select('#grant-notice');
  const telegramId = form.elements.telegramId.value.trim();
  submit.disabled = true;
  feedback.textContent = 'Saqlanmoqda…';
  const category = form.elements.category.value;
  const ok = await mutate('/api/service-admins', { telegramId, category }, 'Xizmat adminiga ruxsat berildi.', feedback);
  if (ok) form.reset();
  submit.disabled = false;
};

void refresh();
setInterval(() => { if (!document.hidden && !busy) void refresh(); }, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !busy) void refresh(); });
