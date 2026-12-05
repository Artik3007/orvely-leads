'use strict';
// Экраны «Входящие», «Компании», «Источники», «Команда».
// Помощники (h, API, S, L, guard, …) объявлены в app.js.

// ---------- Входящие: ответы клиентов ----------
let inboxUnreadOnly = false;
async function renderInbox(selId) {
  S.sel = selId;
  $('page').replaceChildren(
    pageHead('Входящие',
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: inboxUnreadOnly, onchange: (e) => { inboxUnreadOnly = e.target.checked; loadInbox(); } }), 'Только непрочитанные'),
      h('button', { class: 'btn', onclick: () => { loadFacets(); loadInbox(); } }, '↻ Обновить')),
    h('p', { class: 'muted', style: 'margin:-10px 0 16px' }, 'Ответы клиентов в оригинале. Автоответов нет — отвечаете вы сами.'),
    h('div', { class: 'layout two' },
      h('div', { class: 'box', id: 'inbox' }, h('div', { class: 'empty' }, 'Загрузка…')),
      h('div', { id: 'card', class: 'card' + (selId ? '' : ' none') })));
  await loadFacets();
  await loadInbox();
  if (selId) loadCard(selId); else drawCardEmpty();
}
async function loadInbox() {
  const box = $('inbox'); if (!box) return;
  const items = await API.inbox(inboxUnreadOnly);
  if (!items.length) { box.replaceChildren(h('div', { class: 'empty' }, inboxUnreadOnly ? 'Непрочитанных ответов нет.' : 'Ответов от клиентов пока нет.')); return; }
  box.replaceChildren(...items.map((m) => h('div', {
    class: 'inbox-item' + (m.is_read ? '' : ' unread') + (m.lead_id === S.sel ? ' sel' : ''),
    'data-lead': m.lead_id,
    onclick: () => selectLead(m.lead_id),
  },
  h('div', { class: 'top-line' },
    m.is_read ? null : h('span', { class: 'dot', title: 'Не прочитано' }),
    h('span', { class: 'co' }, m.lead?.company?.name || '—'),
    m.lead ? statusEl(m.lead.status) : null,
    h('span', { class: 'date' }, fmtDT(m.received_at))),
  h('div', { class: 'small muted' }, (m.sender ? m.sender + ' · ' : '') + (m.lead?.title || '')),
  h('div', { class: 'preview' }, m.body))));
}

// ---------- Компании ----------
let companyQ = '';
async function renderCompanies(selId) {
  S.sel = null;
  $('page').replaceChildren(
    pageHead('Компании'),
    h('div', { class: 'layout two' },
      h('div', {},
        h('div', { class: 'toolbar' }, h('input', { class: 'input search', placeholder: 'Поиск компании', value: companyQ, oninput: debounce((e) => { companyQ = e.target.value; loadCompanies(selId); }, 300) })),
        h('div', { class: 'box', id: 'companies' }, h('div', { class: 'empty' }, 'Загрузка…'))),
      h('div', { id: 'card', class: 'card' + (selId ? '' : ' none') })));
  await loadCompanies(selId);
  if (selId) loadCompany(selId);
  else { $('card').classList.add('none'); $('card').replaceChildren(h('div', { class: 'empty' }, 'Выберите компанию, чтобы увидеть всю историю с ней.')); }
}
async function loadCompanies(selId) {
  const rows = await API.companies(companyQ);
  const box = $('companies'); if (!box) return;
  if (!rows.length) { box.replaceChildren(h('div', { class: 'empty' }, 'Компаний пока нет.')); return; }
  box.replaceChildren(h('table', { class: 't' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Компания'), h('th', { class: 'num' }, 'Заявок'), h('th', { class: 'num' }, 'Отправлено'), h('th', { class: 'num hide-sm' }, 'Ответов'), h('th', { class: 'hide-sm' }, 'Последний отклик'))),
    h('tbody', {}, rows.map((c) => h('tr', {
      'data-id': c.id, class: c.id === selId ? 'sel' : '',
      onclick: () => {
        setHashSilently('companies', c.id);
        document.querySelectorAll('tr[data-id]').forEach((r) => r.classList.toggle('sel', r.dataset.id === c.id));
        loadCompany(c.id);
      },
    },
    h('td', { class: 'co' }, c.name, c.sent_count > 0 ? h('span', { class: 'tag warn' }, 'уже писали') : null),
    h('td', { class: 'num' }, c.leads_count),
    h('td', { class: 'num' }, c.sent_count),
    h('td', { class: 'num hide-sm' }, c.replied_count),
    h('td', { class: 'small muted hide-sm' }, fmtDate(c.last_sent_at)))))));
}
async function loadCompany(id) {
  const card = $('card'); card.classList.remove('none');
  const c = await API.company(id);
  if (!c) { card.replaceChildren(h('div', { class: 'empty' }, 'Компания не найдена.')); return; }
  const notes = h('textarea', { class: 'input', rows: 3, value: c.notes || '', placeholder: 'Что важно знать об этой компании' });
  const website = h('input', { class: 'input', value: c.website || '', placeholder: 'https://…' });
  card.replaceChildren(
    h('button', { class: 'btn sm ghost close', onclick: () => { card.classList.add('none'); setHashSilently('companies'); } }, '✕'),
    h('h2', {}, c.name),
    h('div', { class: 'role' }, `${c.leads_count} заявок · отправлено ${c.sent_count} · ответов ${c.replied_count}`),
    c.sent_count > 0 ? h('div', { class: 'warnbox' }, `⚠ Этой компании уже писали (последний раз ${fmtDate(c.last_sent_at)}). Перед новым откликом проверьте историю ниже.`) : null,
    h('section', {}, h('h3', {}, 'История заявок'),
      h('ul', { class: 'events' }, c.leads.map((l) => h('li', {},
        h('a', { href: `#/leads/${l.id}` }, l.title), ' · ', statusEl(l.status),
        h('div', {}, `найдена ${fmtDate(l.found_at)}`, l.sent_at ? ` · отклик ${fmtDate(l.sent_at)}` : '', l.replies_count ? ` · ответов: ${l.replies_count}` : '', l.source_name ? ` · ${l.source_name}` : ''))))),
    h('section', {}, h('h3', {}, 'Сайт'), website),
    h('section', {}, h('h3', {}, 'Заметки о компании'), notes,
      h('div', { class: 'row-end' }, h('button', {
        class: 'btn sm primary',
        onclick: async () => { await guard(() => API.updateCompany(id, { notes: nn(notes.value), website: nn(website.value) }), 'Сохранено'); },
      }, 'Сохранить'))));
}

// ---------- Источники ----------
async function renderSources() {
  const name = h('input', { class: 'input', placeholder: 'Название, например Upwork' });
  const url = h('input', { class: 'input', placeholder: 'Ссылка (необязательно)' });
  $('page').replaceChildren(
    pageHead('Источники'),
    h('p', { class: 'muted', style: 'margin:-10px 0 16px' }, 'Где Grok Bot ищет заявки. Список можно менять. Если агент пришлёт новый источник — он появится здесь сам.'),
    h('form', {
      class: 'toolbar', onsubmit: async (e) => {
        e.preventDefault();
        if (!name.value.trim()) return toast('Введите название', true);
        const r = await guard(() => API.saveSource({ name: name.value.trim(), url: nn(url.value) }), 'Источник добавлен');
        if (r) renderSources();
      },
    }, h('div', { style: 'flex:1;min-width:160px' }, name), h('div', { style: 'flex:1;min-width:160px' }, url), h('button', { class: 'btn primary', type: 'submit' }, '+ Добавить')),
    h('div', { class: 'box', id: 'sources' }, h('div', { class: 'empty' }, 'Загрузка…')));
  const rows = await API.sources();
  S.sourcesList = rows;
  const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '—');
  $('sources').replaceChildren(rows.length ? h('table', { class: 't' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Источник'), h('th', { class: 'num' }, 'Найдено'), h('th', { class: 'num' }, 'Отправлено'), h('th', { class: 'num' }, 'Ответов'), h('th', { class: 'num hide-sm' }, '% ответов'), h('th', { class: 'num hide-sm' }, 'В работе'), h('th', { class: 'num hide-sm' }, 'Ср. оценка'), h('th', {}, ''))),
    h('tbody', {}, rows.map((s) => sourceRow(s, pct)))) : h('div', { class: 'empty' }, 'Источников нет — добавьте первый.'));
}
function sourceRow(s, pct) {
  const tr = h('tr', { style: 'cursor:default' });
  const view = () => tr.replaceChildren(
    h('td', {}, h('div', { class: 'co' + (s.active ? '' : ' faint') }, s.name, s.active ? null : h('span', { class: 'tag' }, 'выключен')),
      s.url ? h('div', { class: 'sub' }, h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer' }, s.url)) : null,
      s.notes ? h('div', { class: 'sub' }, s.notes) : null),
    h('td', { class: 'num' }, s.found_count), h('td', { class: 'num' }, s.sent_count), h('td', { class: 'num' }, s.replied_count),
    h('td', { class: 'num hide-sm' }, pct(s.replied_count, s.sent_count)), h('td', { class: 'num hide-sm' }, s.in_work_count),
    h('td', { class: 'num hide-sm' }, s.avg_score ?? '—'),
    h('td', { class: 'nowrap', style: 'text-align:right' }, h('button', { class: 'btn sm', onclick: edit }, 'Изменить')));
  const edit = () => {
    const n = h('input', { class: 'input', value: s.name });
    const u = h('input', { class: 'input', value: s.url || '', placeholder: 'Ссылка' });
    const no = h('input', { class: 'input', value: s.notes || '', placeholder: 'Заметка' });
    const act = h('input', { type: 'checkbox', checked: s.active });
    tr.replaceChildren(h('td', { colspan: 8 },
      h('div', { class: 'grid3' }, n, u, no),
      h('div', { class: 'row-end' },
        h('label', { class: 'check', style: 'margin-right:auto' }, act, 'Активен (агент ищет здесь)'),
        h('button', {
          class: 'btn sm ghost danger', onclick: async () => {
            if (!confirm(`Удалить источник «${s.name}»? Заявки останутся, но без источника.`)) return;
            await guard(() => API.deleteSource(s.id), 'Источник удалён'); renderSources();
          },
        }, 'Удалить'),
        h('button', { class: 'btn sm', onclick: view }, 'Отмена'),
        h('button', {
          class: 'btn sm primary', onclick: async () => {
            if (!n.value.trim()) return toast('Введите название', true);
            await guard(() => API.saveSource({ id: s.id, name: n.value.trim(), url: nn(u.value), notes: nn(no.value), active: act.checked }), 'Сохранено');
            renderSources();
          },
        }, 'Сохранить'))));
  };
  view();
  return tr;
}

// ---------- Команда: кто может войти ----------
async function renderTeam() {
  const isAdmin = S.me.role === 'admin';
  const email = h('input', { class: 'input', type: 'email', placeholder: 'почта@пример.com' });
  $('page').replaceChildren(
    pageHead('Команда'),
    h('p', { class: 'muted', style: 'margin:-10px 0 16px' }, isAdmin
      ? 'Добавьте почту — и этот человек сможет сам зарегистрироваться и сразу войти. Без писем и подтверждений. Чужие почты зарегистрироваться не смогут.'
      : 'Добавлять и убирать людей может только администратор.'),
    isAdmin ? h('form', {
      class: 'toolbar', onsubmit: async (e) => {
        e.preventDefault();
        if (!email.value.trim()) return toast('Введите почту', true);
        if (await guard(() => API.addAllowedEmail(email.value), 'Почта добавлена. Отправьте человеку ссылку на панель')) renderTeam();
      },
    }, h('div', { style: 'flex:1;min-width:200px' }, email), h('button', { class: 'btn primary', type: 'submit' }, '+ Добавить почту')) : null,
    h('div', { class: 'box', id: 'team' }, h('div', { class: 'empty' }, 'Загрузка…')));
  const [list, members] = await Promise.all([API.allowedEmails(), API.members()]);
  const byEmail = Object.fromEntries(members.map((m) => [m.email.trim().toLowerCase(), m]));
  $('team').replaceChildren(h('table', { class: 't' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Почта'), h('th', {}, 'Имя'), h('th', {}, 'Роль'), h('th', {}, 'Статус'), h('th', {}, ''))),
    h('tbody', {}, list.map((a) => {
      const m = byEmail[a.email];
      const self = m && m.user_id === S.me.user_id;
      return h('tr', { style: 'cursor:default' },
        h('td', { class: 'co' }, a.email, self ? h('span', { class: 'tag acc' }, 'вы') : null),
        h('td', {}, m?.full_name || '—'),
        h('td', {}, m ? (m.role === 'admin' ? 'Администратор' : 'Участник') : '—'),
        h('td', { class: 'small' }, m ? h('span', { class: 'st st-replied' }, 'Зарегистрирован') : h('span', { class: 'muted' }, 'Ещё не зарегистрировался')),
        h('td', { class: 'nowrap', style: 'text-align:right' }, isAdmin && !self ? [
          m ? h('button', {
            class: 'btn sm ghost',
            onclick: () => setMember(m, { role: m.role === 'admin' ? 'member' : 'admin' }, m.role === 'admin' ? null : `Сделать ${a.email} администратором? Этот человек сможет добавлять и убирать других.`),
          }, m.role === 'admin' ? 'Снять админа' : 'Сделать админом') : null,
          ' ',
          h('button', {
            class: 'btn sm ghost danger', onclick: async () => {
              if (!confirm(`Убрать ${a.email} из команды? Доступ к панели закроется сразу.`)) return;
              if (await guard(() => API.removeAllowedEmail(a.email), 'Доступ закрыт')) renderTeam();
            },
          }, 'Убрать'),
        ] : null));
    }))));
}
async function setMember(m, patch, question) {
  if (question && !confirm(question)) return;
  await guard(() => API.updateMember(m.user_id, patch), 'Сохранено');
  renderTeam();
}
