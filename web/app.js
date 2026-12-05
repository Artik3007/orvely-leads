'use strict';
// Orvely — основная логика панели: вход, каркас, экран «Заявки», карточка заявки.
// Экраны «Входящие», «Компании», «Источники», «Команда» — в views.js.

const CFG = window.ORVELY_CONFIG || {};
const API = CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY ? makeSupabaseApi(CFG) : makeDemoApi();

// ---------- словари ----------
const L = {
  status: { found: 'Найдено', draft: 'Черновик', sent: 'Отправлено', replied: 'Ответ', in_work: 'В работе', rejected: 'Отказ', not_fit: 'Не подходит' },
  direction: { ads_kv: 'Реклама и Key Visual', presentations: 'Презентации и pitch deck', graphic: 'Графдизайн', branding: 'Брендинг', web_ui: 'Веб / UI/UX', motion: 'Motion и видео' },
  format: { one_off: 'Разовый проект', long_term: 'Долгосрочный', outsource: 'Аутсорс / white-label', vacancy: 'Вакансия' },
  poster: { customer: 'Заказчик', intermediary: 'Посредник', individual: 'Частное лицо' },
  period: { project: 'за проект', hour: 'в час', month: 'в месяц', unspecified: 'период не указан' },
  field: { company_id: 'Компания', poster_type: 'Кто разместил', title: 'Название', original_text: 'Оригинальный текст', url: 'Ссылка', source_id: 'Источник', country: 'Страна', direction: 'Направление', format: 'Формат', budget_amount: 'Бюджет', budget_currency: 'Валюта', budget_period: 'Период бюджета', published_at: 'Дата публикации', score: 'Оценка', score_reason: 'Почему такая оценка', portfolio_pages: 'Страницы портфолио', draft_en: 'Черновик отклика', notes: 'Заметки', status: 'Статус' },
};
const STATUS_ORDER = Object.keys(L.status);
const LONG_FIELDS = ['original_text', 'draft_en', 'notes', 'score_reason', 'company_id', 'source_id', 'portfolio_pages'];

// ---------- мелкие помощники ----------
// replaceChildren пропускает пустые места (null/false), а не пишет слово "null"
const nativeReplace = Element.prototype.replaceChildren;
Element.prototype.replaceChildren = function (...kids) {
  return nativeReplace.apply(this, kids.flat(Infinity).filter((k) => k != null && k !== false));
};
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'href') el.setAttribute('href', safeUrl(v));
    else if (['value', 'checked', 'disabled', 'selected'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}
function safeUrl(u) {
  const s = String(u || '');
  if (s.startsWith('#')) return s;
  try { const x = new URL(s); return ['http:', 'https:', 'mailto:'].includes(x.protocol) ? s : '#'; } catch { return '#'; }
}
const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
function fmtDate(v) { if (!v) return '—'; const d = new Date(v); return isNaN(d) ? '—' : `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`; }
function fmtDT(v) { if (!v) return '—'; const d = new Date(v); return `${fmtDate(v)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function budgetText(l) {
  if (l.budget_amount == null) return 'Не указан';
  const n = Number(l.budget_amount).toLocaleString('ru-RU');
  return `${n} ${l.budget_currency || ''} ${l.budget_period && l.budget_period !== 'unspecified' ? L.period[l.budget_period] : ''}`.replace(/\s+/g, ' ').trim();
}
function scoreEl(n) {
  if (!n) return h('span', { class: 'faint' }, '—');
  return h('span', { class: 'score', title: `Оценка ${n} из 5` }, '●'.repeat(n), h('span', { class: 'off' }, '●'.repeat(5 - n)));
}
const statusEl = (s) => h('span', { class: `st st-${s}` }, L.status[s] || s);
function toast(msg, err) {
  const t = h('div', { class: 'toast' + (err ? ' err' : '') }, msg);
  $('toasts').append(t);
  setTimeout(() => t.remove(), err ? 6000 : 2600);
}
function errText(e) {
  const m = String(e?.message || e);
  if (m.includes('url_norm')) return 'Заявка с такой ссылкой уже есть';
  if (m.includes('sources_name_uniq')) return 'Источник с таким названием уже есть';
  if (m.includes('Invalid login')) return 'Неверная почта или пароль';
  if (m.includes('Email not confirmed')) return 'Почта не подтверждена. Администратору нужно выключить «Confirm email» в Supabase (см. инструкцию)';
  if (m.includes('Database error saving new user') || m.includes('списке доступа')) return 'Этой почты нет в списке команды. Попросите администратора добавить её на экране «Команда»';
  if (m.includes('allowed_emails_pkey')) return 'Эта почта уже есть в списке';
  if (m.includes('allowed_emails_email_check')) return 'Похоже, это не адрес почты';
  if (m.includes('последнего администратора')) return 'Нельзя убрать последнего администратора';
  if (m.includes('already registered')) return 'Такая почта уже зарегистрирована — войдите';
  if (m.includes('Password should be')) return 'Пароль слишком короткий (минимум 8 символов)';
  if (m.includes('permission denied') || m.includes('allowed_emails') && m.includes('schema cache')) return 'База ещё не обновлена: запустите файл supabase/update-access.sql в Supabase → SQL Editor (см. инструкцию)';
  if (m.includes('Failed to fetch')) return 'Нет связи с базой. Проверьте интернет и config.js';
  return m;
}
async function guard(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg); return r ?? true; } catch (e) { console.error(e); toast(errText(e), true); return false; }
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch { const t = h('textarea', { value: text }); document.body.append(t); t.select(); document.execCommand('copy'); t.remove(); }
}
function opts(map, current, empty) {
  return [empty !== undefined ? h('option', { value: '' }, empty) : null,
    ...Object.entries(map).map(([k, v]) => h('option', { value: k, selected: k === current }, v))];
}
const nn = (v) => { const s = String(v ?? '').trim(); return s === '' ? null : s; };
function initials(m) { const s = (m?.full_name || m?.email || '?').trim(); return s.slice(0, 1).toUpperCase(); }

// ---------- состояние ----------
const S = {
  me: null, view: 'leads', facets: null, sourcesList: [],
  f: { status: null, source: null, direction: null, country: null, format: null, q: '', showNotFit: false },
  limit: 100, sel: null,
};

// ---------- вход / регистрация ----------
function renderAuth(mode = 'in', note) {
  const app = $('app');
  const err = h('div', { class: 'err' });
  const ok = h('div', { class: 'ok' }, note || '');
  const name = h('input', { class: 'input', placeholder: 'Как вас зовут', autocomplete: 'name' });
  const email = h('input', { class: 'input', type: 'email', placeholder: 'Почта', autocomplete: 'email' });
  const pass = h('input', { class: 'input', type: 'password', placeholder: 'Пароль (от 8 символов)', autocomplete: mode === 'up' ? 'new-password' : 'current-password' });
  const submit = async (ev) => {
    ev.preventDefault(); err.textContent = ''; ok.textContent = '';
    try {
      if (mode === 'reset') {
        await API.resetPassword(email.value.trim());
        ok.textContent = 'Письмо со ссылкой для смены пароля отправлено.';
      } else if (mode === 'up') {
        if (pass.value.length < 8) throw new Error('Password should be at least 8');
        const r = await API.signUp(email.value.trim(), pass.value, name.value.trim());
        if (r && !r.session) {
          try { await API.signIn(email.value.trim(), pass.value); } catch { return renderAuth('in', 'Аккаунт создан. Войдите со своей почтой и паролем.'); }
        }
        await start();
      } else {
        await API.signIn(email.value.trim(), pass.value);
        await start();
      }
    } catch (e) { err.textContent = errText(e); }
  };
  app.replaceChildren(h('form', { class: 'auth', onsubmit: submit },
    h('h1', {}, 'Orvely'),
    h('div', { class: 'muted' }, 'Панель заявок студии'),
    mode !== 'reset' && h('div', { class: 'tabs' },
      h('button', { type: 'button', class: mode === 'in' ? 'on' : '', onclick: () => renderAuth('in') }, 'Вход'),
      h('button', { type: 'button', class: mode === 'up' ? 'on' : '', onclick: () => renderAuth('up') }, 'Регистрация')),
    mode === 'reset' && h('p', { class: 'muted' }, 'Введите почту — пришлём ссылку для нового пароля.'),
    mode === 'up' && [h('label', { class: 'f' }, 'Имя'), name],
    h('label', { class: 'f' }, 'Почта'), email,
    mode !== 'reset' && [h('label', { class: 'f' }, 'Пароль'), pass],
    h('button', { class: 'btn primary', type: 'submit' }, mode === 'up' ? 'Зарегистрироваться' : mode === 'reset' ? 'Отправить ссылку' : 'Войти'),
    err, ok,
    h('p', { class: 'small muted', style: 'margin-top:16px' },
      mode === 'in' ? h('button', { type: 'button', class: 'linkbtn', onclick: () => renderAuth('reset') }, 'Забыли пароль?')
        : mode === 'reset' ? h('button', { type: 'button', class: 'linkbtn', onclick: () => renderAuth('in') }, '← Ко входу')
          : 'Регистрация открыта только для почт, которые администратор добавил на экране «Команда».')));
}

function renderSetPassword() {
  const pass = h('input', { class: 'input', type: 'password', placeholder: 'Новый пароль', autocomplete: 'new-password' });
  const err = h('div', { class: 'err' });
  $('app').replaceChildren(h('form', {
    class: 'auth', onsubmit: async (e) => {
      e.preventDefault();
      try { if (pass.value.length < 8) throw new Error('Password should be'); await API.setPassword(pass.value); toast('Пароль изменён'); S.recovery = false; location.hash = ''; start(); }
      catch (x) { err.textContent = errText(x); }
    },
  }, h('h1', {}, 'Новый пароль'), h('label', { class: 'f' }, 'Пароль (от 8 символов)'), pass,
  h('button', { class: 'btn primary', type: 'submit' }, 'Сохранить'), err));
}

function renderPending() {
  $('app').replaceChildren(h('div', { class: 'auth' },
    h('h1', {}, 'Нет доступа'),
    h('p', { class: 'muted' }, `Почты ${S.me.email} нет в списке команды. Попросите администратора добавить её на экране «Команда», затем нажмите «Обновить».`),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', onclick: () => location.reload() }, 'Обновить'),
      h('button', { class: 'btn', onclick: () => API.signOut() }, 'Выйти'))));
}

// ---------- каркас ----------
const NAV = [['leads', 'Заявки'], ['inbox', 'Входящие'], ['companies', 'Компании'], ['sources', 'Источники'], ['team', 'Команда']];
function renderShell() {
  const nav = h('nav', { class: 'nav' }, NAV.map(([k, t]) =>
    h('a', { href: `#/${k}`, id: `nav-${k}` }, t, k === 'inbox' ? h('span', { class: 'badge hidden', id: 'unread-badge' }) : null)));
  const user = h('div', {
    class: 'user', title: 'Выйти', onclick: () => { if (confirm('Выйти из панели?')) API.signOut(); },
  }, h('span', { class: 'avatar' }, initials(S.me)), h('span', {}, S.me.full_name || S.me.email));
  $('app').replaceChildren(
    API.demo ? h('div', { class: 'demo-bar' }, 'Демо-режим: примеры заявок, ничего не сохраняется. Чтобы подключить базу — заполните config.js (см. ИНСТРУКЦИЯ.md).') : null,
    h('header', { class: 'top' }, h('div', { class: 'brand' }, 'Orvely', h('span', {}, '.')), nav, user),
    h('main', { class: 'page', id: 'page' }));
}
function setBadge(n) {
  const b = $('unread-badge'); if (!b) return;
  b.textContent = n; b.classList.toggle('hidden', !n);
}
async function loadFacets() {
  S.facets = await API.facets();
  setBadge(S.facets.unread || 0);
}

function route() {
  if (!S.me) return;
  const [view, id] = location.hash.replace(/^#\/?/, '').split('/');
  S.view = NAV.some(([k]) => k === view) ? view : 'leads';
  NAV.forEach(([k]) => $(`nav-${k}`)?.classList.toggle('on', k === S.view));
  const fn = { leads: renderLeads, inbox: renderInbox, companies: renderCompanies, sources: renderSources, team: renderTeam }[S.view];
  guard(() => fn(id ? decodeURIComponent(id) : null));
}
function setHashSilently(view, id) { history.replaceState(null, '', `#/${view}${id ? '/' + encodeURIComponent(id) : ''}`); }

function pageHead(title, ...right) {
  return h('div', { class: 'page-head' }, h('h1', {}, title), h('div', { class: 'spacer' }), right);
}

// ---------- экран «Заявки» ----------
async function renderLeads(selId) {
  S.sel = selId;
  $('page').replaceChildren(
    pageHead('Заявки',
      h('button', { class: 'btn', onclick: () => refreshLeads() }, '↻ Обновить'),
      h('button', { class: 'btn primary', onclick: () => openLeadForm(null) }, '+ Добавить')),
    h('div', { class: 'layout' },
      h('aside', { class: 'filters', id: 'filters' }),
      h('div', {},
        h('div', { id: 'stats' }),
        h('div', { class: 'toolbar' },
          h('input', { class: 'input search', id: 'q', placeholder: 'Компания или название', value: S.f.q, oninput: debounce((e) => { S.f.q = e.target.value; loadLeads(); }, 300) }),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: S.f.showNotFit, onchange: (e) => { S.f.showNotFit = e.target.checked; loadLeads(); } }), 'Показывать «не подходит»'),
          anyFilter() ? h('button', { class: 'btn sm ghost', onclick: resetFilters }, 'Сбросить фильтры') : null),
        h('div', { class: 'box', id: 'table' }, h('div', { class: 'empty' }, 'Загрузка…'))),
      h('div', { id: 'card', class: 'card' + (selId ? '' : ' none') })));
  await Promise.all([loadFacets(), API.sources().then((s) => (S.sourcesList = s))]);
  drawFilters(); drawStats();
  await loadLeads();
  if (selId) loadCard(selId); else drawCardEmpty();
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
const anyFilter = () => ['status', 'source', 'direction', 'country', 'format'].some((k) => S.f[k]) || S.f.q;
function resetFilters() { Object.assign(S.f, { status: null, source: null, direction: null, country: null, format: null, q: '' }); renderLeads(S.sel); }
async function refreshLeads() { await loadFacets(); drawFilters(); drawStats(); await loadLeads(); if (S.sel) loadCard(S.sel); }

function drawFilters() {
  const F = S.facets;
  const group = (title, key, items) => h('div', { class: 'fgroup' }, h('h4', {}, title),
    items.map(([val, label, n]) => h('button', {
      class: 'fitem' + (S.f[key] === val ? ' on' : '') + (n ? '' : ' zero'),
      onclick: () => { S.f[key] = S.f[key] === val ? null : val; drawFilters(); loadLeads(); },
    }, h('span', {}, label), h('span', { class: 'n' }, n || 0))));
  const src = S.sourcesList.map((s) => [s.id, s.name, F.source[s.id]]);
  if (F.source.none) src.push(['none', 'Без источника', F.source.none]);
  const countries = Object.entries(F.country).sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, k === 'none' ? 'Не указана' : k, n]);
  $('filters').replaceChildren(
    group('Источник', 'source', src),
    group('Направление', 'direction', Object.entries(L.direction).map(([k, v]) => [k, v, F.direction[k]])),
    group('Страна', 'country', countries),
    group('Формат', 'format', Object.entries(L.format).map(([k, v]) => [k, v, F.format[k]])));
}
function drawStats() {
  const F = S.facets;
  const stat = (val, label, n) => h('button', {
    class: 'stat' + (S.f.status === val ? ' on' : ''),
    onclick: () => { S.f.status = S.f.status === val ? null : val; drawStats(); loadLeads(); },
  }, h('div', { class: 'l' + (val ? ` st-${val}` : '') }, label), h('div', { class: 'v' + (val ? ` st-${val}` : '') }, n || 0));
  $('stats').replaceChildren(h('div', { class: 'stats' },
    stat(null, 'Всего', F.total), STATUS_ORDER.map((s) => stat(s, L.status[s], F.status[s]))));
}

async function loadLeads() {
  const box = $('table'); if (!box) return;
  const { rows, count } = await API.listLeads(S.f, S.limit);
  if (!rows.length) {
    box.replaceChildren(h('div', { class: 'empty' }, anyFilter() ? 'По этим фильтрам заявок нет.' : 'Заявок пока нет. Их добавит Grok Bot или вы — кнопкой «+ Добавить».'));
    return;
  }
  const tr = (l) => h('tr', { 'data-id': l.id, class: l.id === S.sel ? 'sel' : '', onclick: () => selectLead(l.id) },
    h('td', {},
      h('div', { class: 'co' }, l.unread_count > 0 ? h('span', { class: 'dot', title: 'Новый ответ' }) : null, l.company_name || '—',
        l.company_contacted_at ? h('span', { class: 'tag warn', title: 'Этой компании уже писали' }, 'писали') : null,
        l.possible_duplicate_of ? h('span', { class: 'tag warn' }, 'дубль?') : null),
      h('div', { class: 'sub' }, l.title)),
    h('td', { class: 'hide-sm small' }, L.direction[l.direction] || '—'),
    h('td', { class: 'small' }, l.country || '—'),
    h('td', { class: 'hide-sm' }, scoreEl(l.score)),
    h('td', {}, statusEl(l.status)),
    h('td', { class: 'small nowrap muted hide-sm' }, fmtDate(l.found_at)));
  box.replaceChildren(
    h('table', { class: 't' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Компания / заявка'), h('th', { class: 'hide-sm' }, 'Направление'), h('th', {}, 'Страна'), h('th', { class: 'hide-sm' }, 'Оценка'), h('th', {}, 'Статус'), h('th', { class: 'hide-sm' }, 'Найдена'))),
      h('tbody', {}, rows.map(tr))),
    count > rows.length ? h('div', { class: 'more' },
      h('button', { class: 'btn sm', onclick: () => { S.limit += 100; loadLeads(); } }, `Показать ещё (показано ${rows.length} из ${count})`)) : null);
}
function selectLead(id) {
  S.sel = id;
  setHashSilently(S.view, id);
  document.querySelectorAll('tr[data-id]').forEach((r) => r.classList.toggle('sel', r.dataset.id === id));
  document.querySelectorAll('.inbox-item').forEach((r) => r.classList.toggle('sel', r.dataset.lead === id));
  loadCard(id);
}
function closeCard() {
  S.sel = null; setHashSilently(S.view, null);
  document.querySelectorAll('tr.sel, .inbox-item.sel').forEach((r) => r.classList.remove('sel'));
  drawCardEmpty();
}
function drawCardEmpty() {
  const c = $('card'); if (!c) return;
  c.classList.add('none');
  c.replaceChildren(h('div', { class: 'empty' }, 'Выберите заявку слева, чтобы увидеть детали.'));
}

// Что обновить после изменения в карточке — зависит от экрана
async function afterChange() {
  if (S.view === 'leads') { await loadFacets(); drawFilters(); drawStats(); await loadLeads(); }
  else if (S.view === 'inbox') { await loadFacets(); await loadInbox(); }
  else await loadFacets();
  if (S.sel) await loadCard(S.sel);
}

// ---------- карточка заявки ----------
async function loadCard(id) {
  const c = $('card'); if (!c) return;
  c.classList.remove('none');
  const l = await API.getLead(id);
  if (S.sel !== id) return;
  if (!l) { c.replaceChildren(h('div', { class: 'empty' }, 'Заявка не найдена (возможно, удалена).')); return; }
  c.replaceChildren(...buildCard(l));
  if (l.unread_count > 0) {
    await guard(() => API.markLeadRead(id));
    await loadFacets();
    if (S.view === 'leads') loadLeads(); else if (S.view === 'inbox') loadInbox();
  }
}

function eventText(e) {
  if (e.summary) return e.summary;
  const name = L.field[e.field] || e.field;
  if (e.field === 'status') return `Статус: ${L.status[e.old_value] || '—'} → ${L.status[e.new_value] || '—'}`;
  if (LONG_FIELDS.includes(e.field)) return `Изменено: ${name.toLowerCase()}`;
  const map = { direction: L.direction, format: L.format, poster_type: L.poster, budget_period: L.period }[e.field];
  const v = (x) => (x == null ? '—' : map?.[x] || x);
  return `${name}: ${v(e.old_value)} → ${v(e.new_value)}`;
}

function buildCard(l) {
  const draft = h('textarea', { class: 'input', rows: 9, value: l.draft_en || '', placeholder: 'Черновик отклика на английском' });
  const notes = h('textarea', { class: 'input', rows: 3, value: l.notes || '', placeholder: 'Заметки для себя и команды' });
  const saveDraft = h('button', { class: 'btn sm primary', disabled: true, onclick: () => saveField('draft_en', draft.value) }, 'Сохранить черновик');
  const saveNotes = h('button', { class: 'btn sm primary', disabled: true, onclick: () => saveField('notes', notes.value) }, 'Сохранить заметки');
  draft.addEventListener('input', () => (saveDraft.disabled = draft.value === (l.draft_en || '')));
  notes.addEventListener('input', () => (saveNotes.disabled = notes.value === (l.notes || '')));

  async function saveField(field, value) {
    const r = await guard(() => API.updateLead(l.id, { [field]: nn(value) === null ? null : value }), 'Сохранено');
    if (r) afterChange();
  }
  async function setStatus(s) {
    if (s === l.status) return;
    if (s === 'sent' && !confirm('Отметить «Отправлено»?\n\nПанель сама ничего не отправляет — подтвердите, что вы уже отправили отклик клиенту вручную.')) return;
    const patch = { status: s };
    if (draft.value !== (l.draft_en || '')) patch.draft_en = draft.value;
    await guard(() => API.updateLead(l.id, patch), `Статус: ${L.status[s]}`);
    afterChange();
  }

  const msgForm = h('div', { class: 'hidden' });
  const msgBody = h('textarea', { class: 'input', rows: 4, placeholder: 'Текст ответа клиента (как есть, в оригинале)' });
  const msgSender = h('input', { class: 'input', placeholder: 'От кого (необязательно)' });
  msgForm.append(msgBody, h('div', { style: 'margin-top:6px' }, msgSender), h('div', { class: 'row-end' },
    h('button', { class: 'btn sm', onclick: () => msgForm.classList.add('hidden') }, 'Отмена'),
    h('button', {
      class: 'btn sm primary', onclick: async () => {
        if (!msgBody.value.trim()) return toast('Вставьте текст ответа', true);
        await guard(() => API.addMessage({ lead_id: l.id, direction: 'in', body: msgBody.value, sender: nn(msgSender.value) }), 'Ответ добавлен');
        afterChange();
      },
    }, 'Добавить ответ')));

  const meta = [
    ['Кто разместил', L.poster[l.poster_type] || '—'],
    ['Источник', l.source_name || '—'],
    ['Страна', l.country || '—'],
    ['Направление', L.direction[l.direction] || '—'],
    ['Формат', L.format[l.format] || '—'],
    ['Бюджет', budgetText(l)],
    ['Опубликовано', fmtDate(l.published_at)],
    ['Найдено', fmtDT(l.found_at)],
    ['Добавил', l.created_by || '—'],
    l.sent_at ? ['Отправлено', fmtDT(l.sent_at)] : null,
  ].filter(Boolean);
  const locked = (l.human_locked || []).filter((f) => f !== 'status').map((f) => (L.field[f] || f).toLowerCase());

  return [
    h('button', { class: 'btn sm ghost close', onclick: closeCard }, '✕'),
    h('h2', {}, l.company_name || 'Компания не указана'),
    h('div', { class: 'role' }, l.title),
    l.company_contacted_at ? h('div', { class: 'warnbox' }, `⚠ Этой компании уже писали ${fmtDate(l.company_contacted_at)}. `,
      h('a', { href: `#/companies/${l.company_id}` }, 'Посмотреть историю')) : null,
    l.possible_duplicate_of ? h('div', { class: 'warnbox' }, '⚠ Возможный дубль: похожая заявка этой компании уже есть. ',
      h('a', { href: `#/leads/${l.possible_duplicate_of}`, onclick: (e) => { e.preventDefault(); selectLead(l.possible_duplicate_of); } }, 'Открыть'),
      ' · ', h('a', { href: '#', onclick: async (e) => { e.preventDefault(); await guard(() => API.updateLead(l.id, { possible_duplicate_of: null }), 'Отметка снята'); afterChange(); } }, 'Это не дубль')) : null,

    h('section', {}, h('div', { class: 'pills' }, STATUS_ORDER.map((s) =>
      h('button', { class: 'pill' + (s === l.status ? ' on' : '') + ` st-${s}`, onclick: () => setStatus(s) }, L.status[s])))),

    h('div', { class: 'actions' },
      l.url ? h('a', { class: 'btn', href: l.url, target: '_blank', rel: 'noopener noreferrer' }, '↗ Открыть оригинал') : null,
      h('button', { class: 'btn primary', onclick: async () => { if (!draft.value.trim()) return toast('Черновик пустой', true); await copyText(draft.value); toast('Отклик скопирован'); } }, '⧉ Копировать отклик'),
      h('button', { class: 'btn', onclick: () => openLeadForm(l) }, 'Изменить')),

    h('section', {}, h('dl', { class: 'meta' }, meta.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]))),

    h('section', {}, h('h3', {}, 'Оценка'),
      h('div', {}, scoreEl(l.score), l.score ? h('span', { class: 'muted' }, ` ${l.score} из 5`) : null),
      l.score_reason ? h('div', { class: 'note', style: 'color:var(--text)' }, l.score_reason) : null),

    l.portfolio_pages?.length ? h('section', {}, h('h3', {}, 'Портфолио для отклика'),
      h('div', {}, l.portfolio_pages.map((p) => h('div', {}, h('a', { href: p, target: '_blank', rel: 'noopener noreferrer' }, p))))) : null,

    h('section', {}, h('h3', {}, 'Черновик отклика (EN)'), draft,
      h('div', { class: 'row-end' }, saveDraft),
      h('div', { class: 'note' }, 'Панель ничего не отправляет. Скопируйте текст, отправьте клиенту сами и поставьте статус «Отправлено».')),

    h('section', {}, h('h3', {}, 'Заметки'), notes, h('div', { class: 'row-end' }, saveNotes)),

    l.original_text ? h('section', {}, h('details', {}, h('summary', {}, 'Оригинальный текст заявки'), h('div', { class: 'pre', style: 'margin-top:8px' }, l.original_text))) : null,

    h('section', {}, h('h3', {}, `Переписка (${l.messages.length})`),
      l.messages.length ? l.messages.map((m) => h('div', { class: `msg ${m.direction}` },
        h('div', { class: 'who' }, m.direction === 'in' ? `Клиент${m.sender ? ' · ' + m.sender : ''}` : `Мы${m.sender ? ' · ' + m.sender : ''}`, ' · ', fmtDT(m.received_at)),
        h('div', { class: 'body' }, m.body))) : h('div', { class: 'muted small' }, 'Пока пусто.'),
      h('button', { class: 'btn sm', onclick: () => { msgForm.classList.remove('hidden'); msgBody.focus(); } }, '+ Добавить ответ клиента вручную'),
      msgForm),

    l.siblings?.length ? h('section', {}, h('h3', {}, 'Другие заявки компании'),
      l.siblings.map((s) => h('div', { class: 'small', style: 'margin-bottom:4px' },
        h('a', { href: '#', onclick: (e) => { e.preventDefault(); selectLead(s.id); } }, s.title), ' · ', statusEl(s.status), ' · ', h('span', { class: 'muted' }, fmtDate(s.found_at))))) : null,

    h('section', {}, h('h3', {}, 'История'),
      locked.length ? h('div', { class: 'note', style: 'margin:0 0 8px' }, `Правлено вручную — агент это не перезапишет: ${locked.join(', ')}.`) : null,
      h('ul', { class: 'events' }, l.events.map((e) => h('li', {}, fmtDT(e.at), ' · ', h('b', {}, e.actor), ' · ', eventText(e))))),

    h('section', {}, h('button', {
      class: 'btn sm ghost danger', onclick: async () => {
        if (!confirm(`Удалить заявку «${l.title}» навсегда? Вместе с ней удалится переписка и история. Отменить нельзя.\n\nЕсли заявка просто не нужна — лучше поставьте статус «Не подходит».`)) return;
        await guard(() => API.deleteLead(l.id), 'Заявка удалена');
        closeCard(); afterChange();
      },
    }, 'Удалить заявку')),
  ];
}

// ---------- форма добавления / правки ----------
async function openLeadForm(l) {
  if (!S.sourcesList.length) S.sourcesList = await API.sources();
  const isNew = !l; l = l || {};
  const F = {
    company: h('input', { class: 'input', value: l.company_name || '', placeholder: 'Например, Acme GmbH' }),
    title: h('input', { class: 'input', value: l.title || '', required: true }),
    poster_type: h('select', { class: 'input' }, opts(L.poster, l.poster_type, '—')),
    source_id: h('select', { class: 'input' }, h('option', { value: '' }, '—'), S.sourcesList.map((s) => h('option', { value: s.id, selected: s.id === l.source_id }, s.name))),
    country: h('input', { class: 'input', value: l.country || '', placeholder: 'DE, US, Remote…' }),
    direction: h('select', { class: 'input' }, opts(L.direction, l.direction, '—')),
    format: h('select', { class: 'input' }, opts(L.format, l.format, '—')),
    budget_amount: h('input', { class: 'input', type: 'number', min: 0, step: 'any', value: l.budget_amount ?? '' }),
    budget_currency: h('input', { class: 'input', value: l.budget_currency || '', placeholder: 'EUR' }),
    budget_period: h('select', { class: 'input' }, opts(L.period, l.budget_period || 'unspecified')),
    published_at: h('input', { class: 'input', type: 'date', value: l.published_at ? String(l.published_at).slice(0, 10) : '' }),
    url: h('input', { class: 'input', type: 'url', value: l.url || '', placeholder: 'https://…' }),
    score: h('select', { class: 'input' }, h('option', { value: '' }, '—'), [1, 2, 3, 4, 5].map((n) => h('option', { value: n, selected: n === l.score }, n))),
    score_reason: h('input', { class: 'input', value: l.score_reason || '' }),
    portfolio_pages: h('textarea', { class: 'input', rows: 2, value: (l.portfolio_pages || []).join('\n'), placeholder: 'По одной ссылке на строку' }),
    original_text: h('textarea', { class: 'input', rows: 4, value: l.original_text || '' }),
    draft_en: h('textarea', { class: 'input', rows: 4, value: '' }),
  };
  const lab = (t, el) => h('div', {}, h('label', { class: 'f' }, t), el);
  const err = h('div', { class: 'err', style: 'color:var(--st-rejected);margin-top:8px' });
  const dlg = h('dialog', {}, h('form', {
    class: 'dlg', method: 'dialog', onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      try {
        const row = {
          title: F.title.value.trim(), poster_type: nn(F.poster_type.value), source_id: nn(F.source_id.value),
          country: nn(F.country.value), direction: nn(F.direction.value), format: nn(F.format.value),
          budget_amount: F.budget_amount.value === '' ? null : Number(F.budget_amount.value),
          budget_currency: nn(F.budget_currency.value)?.toUpperCase() || null, budget_period: F.budget_period.value,
          published_at: nn(F.published_at.value), url: nn(F.url.value),
          score: F.score.value ? Number(F.score.value) : null, score_reason: nn(F.score_reason.value),
          portfolio_pages: F.portfolio_pages.value.split('\n').map((s) => s.trim()).filter(Boolean),
          original_text: nn(F.original_text.value),
        };
        if (!row.title) throw new Error('Укажите название заявки');
        if (row.url && safeUrl(row.url) === '#') throw new Error('Ссылка должна начинаться с https://');
        const cname = F.company.value.trim();
        if (cname !== (l.company_name || '')) row.company_id = cname ? await API.ensureCompany(cname) : null;
        let id = l.id;
        if (isNew) { if (nn(F.draft_en.value)) row.draft_en = F.draft_en.value; id = await API.createLead(row); }
        else await API.updateLead(l.id, row);
        dlg.close(); dlg.remove();
        toast(isNew ? 'Заявка добавлена' : 'Сохранено');
        if (S.view !== 'leads') { location.hash = `#/leads/${id}`; return; }
        S.sel = id; setHashSilently('leads', id); afterChange();
      } catch (x) { err.textContent = errText(x); }
    },
  },
  h('h2', {}, isNew ? 'Новая заявка' : 'Изменить заявку'),
  !isNew ? h('p', { class: 'note' }, 'Поля, которые вы измените, агент больше не будет перезаписывать.') : null,
  h('div', { class: 'grid2' }, lab('Компания', F.company), lab('Кто разместил', F.poster_type)),
  lab('Название заявки *', F.title),
  h('div', { class: 'grid3' }, lab('Источник', F.source_id), lab('Страна', F.country), lab('Дата публикации', F.published_at)),
  h('div', { class: 'grid2' }, lab('Направление', F.direction), lab('Формат', F.format)),
  h('div', { class: 'grid3' }, lab('Бюджет', F.budget_amount), lab('Валюта', F.budget_currency), lab('За что', F.budget_period)),
  lab('Ссылка на оригинал', F.url),
  h('div', { class: 'grid2' }, lab('Оценка 1–5', F.score), lab('Почему такая оценка', F.score_reason)),
  lab('Страницы портфолио', F.portfolio_pages),
  lab('Оригинальный текст', F.original_text),
  isNew ? lab('Черновик отклика (EN)', F.draft_en) : null,
  err,
  h('div', { class: 'row-end', style: 'margin-top:16px' },
    h('button', { type: 'button', class: 'btn', onclick: () => { dlg.close(); dlg.remove(); } }, 'Отмена'),
    h('button', { type: 'submit', class: 'btn primary' }, isNew ? 'Добавить' : 'Сохранить'))));
  document.body.append(dlg);
  dlg.showModal();
  F.title.focus();
}

// ---------- запуск ----------
async function start() {
  const s = await API.session();
  if (S.recovery) return renderSetPassword();
  if (!s) { S.me = null; return renderAuth(); }
  S.me = await API.me();
  if (!S.me?.approved) return renderPending();
  renderShell();
  route();
}
window.addEventListener('hashchange', route);
window.addEventListener('focus', debounce(() => { if (S.me?.approved) loadFacets().catch(() => {}); }, 500));
API.onAuth((event) => {
  if (event === 'PASSWORD_RECOVERY') { S.recovery = true; renderSetPassword(); }
  else if (event === 'SIGNED_OUT') { S.me = null; renderAuth(); }
});
start().catch((e) => {
  console.error(e);
  $('app').replaceChildren(h('div', { class: 'auth' }, h('h1', {}, 'Не удалось открыть панель'), h('p', { class: 'muted' }, errText(e))));
});
