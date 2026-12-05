// Демо-режим: те же функции, что в api.js, но данные живут только в памяти браузера.
window.makeDemoApi = function () {
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));
  const day = (d, h = 10) => new Date(Date.UTC(2026, 11, 5 - d, h, 0)).toISOString();
  const me = { user_id: 'demo', email: 'demo@orvely.studio', full_name: 'Вы (демо)', role: 'admin', approved: true };
  const members = [me, { user_id: 'e', email: 'eldar@orvely.studio', full_name: 'Эльдар', role: 'admin', approved: true }];

  const sources = ['Upwork', 'LinkedIn', 'Behance Jobs', 'Dribbble Jobs', 'Contra'].map((name) => ({ id: uid(), name, url: null, notes: null, active: true, created_at: day(60) }));
  const S = Object.fromEntries(sources.map((s) => [s.name, s.id]));
  const companies = [];
  const company = (name) => {
    let c = companies.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!c) { c = { id: uid(), name, website: null, notes: null, created_at: day(30) }; companies.push(c); }
    return c.id;
  };
  const leads = [];
  const messages = [];
  const events = [];
  const add = (o) => {
    const l = {
      id: uid(), poster_type: 'customer', original_text: '', url: null, country: null, direction: null, format: 'one_off',
      budget_amount: null, budget_currency: null, budget_period: 'unspecified', published_at: null, score: null,
      score_reason: null, portfolio_pages: [], draft_en: null, notes: null, status: 'found', possible_duplicate_of: null,
      human_locked: [], sent_at: null, created_by: 'Grok Bot', ...o,
    };
    l.company_id = company(o.company); delete l.company;
    l.source_id = S[o.source]; delete l.source;
    l.created_at = l.updated_at = l.found_at;
    leads.push(l);
    events.push({ id: events.length + 1, lead_id: l.id, at: l.found_at, actor: 'Grok Bot', kind: 'created', summary: 'Заявка добавлена' });
    return l;
  };
  const text = (t) => t + '\n\nWe are looking for a studio with a strong portfolio. Please share relevant cases, your approach and an estimate. Timeline: 3–4 weeks.';
  const draft = (c) => `Hi ${c} team,\n\nWe're Orvely, a design studio focused on brand and campaign visuals. Your brief is very close to what we did for a fintech launch last spring — case attached.\n\nWe can start next week and deliver a first concept in 5 working days.\n\nBest,\nOrvely`;

  const a = add({ company: 'Nordlicht Media GmbH', title: 'Key Visual for winter campaign (DOOH + social)', source: 'LinkedIn', country: 'DE', direction: 'ads_kv', format: 'one_off', budget_amount: 6000, budget_currency: 'EUR', budget_period: 'project', published_at: '2026-11-28', found_at: day(7), score: 5, score_reason: 'Прямой заказчик, наш профиль KV, адекватный бюджет', portfolio_pages: ['https://orvely.studio/work/kv-aurora', 'https://orvely.studio/work/ooh'], draft_en: draft('Nordlicht'), original_text: text('Nordlicht Media is looking for an agency to create a key visual for our winter campaign.'), url: 'https://www.linkedin.com/jobs/view/1001', status: 'sent', sent_at: day(6) });
  add({ company: 'Pitchwise', title: 'Series A pitch deck redesign (25 slides)', source: 'Upwork', country: 'US', direction: 'presentations', format: 'one_off', budget_amount: 2500, budget_currency: 'USD', budget_period: 'project', published_at: '2026-12-03', found_at: day(2), score: 4, score_reason: 'Хороший бюджет, сжатые сроки', portfolio_pages: ['https://orvely.studio/work/decks'], draft_en: draft('Pitchwise'), original_text: text('We need a designer to redesign our Series A deck.'), url: 'https://www.upwork.com/jobs/~01aa', status: 'draft' });
  const c = add({ company: 'Hej Studio AB', title: 'White-label design partner for brand identities', source: 'Contra', country: 'SE', direction: 'branding', format: 'outsource', budget_amount: 45, budget_currency: 'EUR', budget_period: 'hour', published_at: '2026-11-20', found_at: day(14), score: 4, score_reason: 'Долгосрочный аутсорс, посредник', poster_type: 'intermediary', draft_en: draft('Hej Studio'), original_text: text('Swedish agency looking for a white-label partner.'), url: 'https://contra.com/opportunity/hej', status: 'in_work', sent_at: day(12) });
  add({ company: 'Fintra', title: 'Product designer (UI/UX) for banking app — contract', source: 'Dribbble Jobs', country: 'NL', direction: 'web_ui', format: 'long_term', budget_amount: 7000, budget_currency: 'EUR', budget_period: 'month', published_at: '2026-12-01', found_at: day(3), score: 3, score_reason: 'Скорее ищут одного человека', original_text: text('Fintra is hiring a product designer.'), url: 'https://dribbble.com/jobs/555' });
  add({ company: 'Loop Motion', title: '30-sec explainer animation', source: 'Behance Jobs', country: 'GB', direction: 'motion', format: 'one_off', found_at: day(1), score: 3, score_reason: 'Бюджет не указан', poster_type: 'individual', original_text: text('Looking for a motion designer for a short explainer.'), url: 'https://www.behance.net/joblist/777' });
  add({ company: 'Nordlicht Media GmbH', title: 'Key visual for winter campaign — DOOH & social', source: 'Upwork', country: 'DE', direction: 'ads_kv', format: 'one_off', found_at: day(1, 15), score: 4, score_reason: 'Похоже на ту же задачу с LinkedIn', original_text: text('Repost of our KV brief.'), url: 'https://www.upwork.com/jobs/~01bb', possible_duplicate_of: a.id });
  add({ company: 'Kaffeerösterei Wien', title: 'Packaging & label design for 4 SKUs', source: 'Upwork', country: 'AT', direction: 'graphic', format: 'one_off', budget_amount: 1200, budget_currency: 'EUR', budget_period: 'project', found_at: day(4), score: 2, score_reason: 'Малый бюджет', original_text: text('Coffee roastery needs packaging.'), url: 'https://www.upwork.com/jobs/~01cc', status: 'not_fit' });
  add({ company: 'Atlas HR', title: 'Senior Graphic Designer (in-house, Berlin)', source: 'LinkedIn', country: 'DE', direction: 'graphic', format: 'vacancy', poster_type: 'intermediary', found_at: day(5), score: 1, score_reason: 'Вакансия в штат через рекрутера', original_text: text('Recruiting for a client.'), url: 'https://www.linkedin.com/jobs/view/1002', status: 'not_fit' });
  const r = add({ company: 'Velo Club Zürich', title: 'Brand refresh + website', source: 'Contra', country: 'CH', direction: 'branding', format: 'one_off', budget_amount: 15000, budget_currency: 'CHF', budget_period: 'project', found_at: day(20), score: 5, score_reason: 'Крупный проект, полный цикл', draft_en: draft('Velo Club'), original_text: text('Cycling club brand refresh.'), url: 'https://contra.com/opportunity/velo', status: 'rejected', sent_at: day(19) });
  add({ company: 'Brightdeck Agency', title: 'Ongoing presentation design support', source: 'LinkedIn', country: 'GB', direction: 'presentations', format: 'outsource', budget_amount: 35, budget_currency: 'GBP', budget_period: 'hour', found_at: day(0, 9), score: 4, score_reason: 'Регулярный поток задач', poster_type: 'intermediary', original_text: text('Agency looking for overflow support.'), url: 'https://www.linkedin.com/jobs/view/1003' });
  const rep = add({ company: 'Monte Labs', title: 'Landing page UI for AI product launch', source: 'Dribbble Jobs', country: 'US', direction: 'web_ui', format: 'one_off', budget_amount: 4000, budget_currency: 'USD', budget_period: 'project', found_at: day(9), score: 4, score_reason: 'Подходит под наш веб-портфель', draft_en: draft('Monte Labs'), original_text: text('Launch landing page.'), url: 'https://dribbble.com/jobs/556', status: 'replied', sent_at: day(8) });

  const msg = (l, dir, body, sender, at, read = dir === 'out') => messages.push({ id: uid(), lead_id: l.id, direction: dir, body, sender, received_at: at, is_read: read, created_by: sender, created_at: at });
  msg(a, 'out', a.draft_en, 'Эльдар', day(6));
  msg(c, 'out', c.draft_en, 'Эльдар', day(12));
  msg(c, 'in', 'Hej! Thanks for the portfolio. Could you do a test task — a logo refresh for one of our clients? Paid, 8 hours.', 'Linnea', day(11), true);
  msg(r, 'out', r.draft_en, 'Вы (демо)', day(19));
  msg(r, 'in', 'Thank you, but we decided to go with a local agency.', 'Club board', day(15), true);
  msg(rep, 'out', rep.draft_en, 'Вы (демо)', day(8));
  msg(rep, 'in', 'Hi Orvely — love the cases! Are you available for a 20-min call on Tuesday? What would be your rough estimate for 5 sections + mobile?', 'Jordan Lee', day(1, 17));
  events.push({ id: 99, lead_id: rep.id, at: day(8), actor: 'Вы (демо)', kind: 'status', field: 'status', old_value: 'draft', new_value: 'sent' });
  events.push({ id: 100, lead_id: rep.id, at: day(1, 17), actor: 'Grok Bot', kind: 'reply', summary: 'Ответ клиента от Jordan Lee' });

  const actor = me.full_name;
  const allowed = members.map((m) => ({ email: m.email, added_by: 'Система', created_at: day(30) }));
  const nameOf = (arr, id) => arr.find((x) => x.id === id)?.name ?? null;
  const view = (l) => ({
    ...l,
    company_name: nameOf(companies, l.company_id),
    source_name: nameOf(sources, l.source_id),
    replies_count: messages.filter((m) => m.lead_id === l.id && m.direction === 'in').length,
    unread_count: messages.filter((m) => m.lead_id === l.id && m.direction === 'in' && !m.is_read).length,
    company_contacted_at: leads.filter((x) => x.company_id === l.company_id && x.id !== l.id && x.sent_at).map((x) => x.sent_at).sort().pop() || null,
  });
  const count = (key) => leads.reduce((acc, l) => { const k = (l[key] ?? '') === '' ? 'none' : l[key]; acc[k] = (acc[k] || 0) + 1; return acc; }, {});
  const later = (v) => new Promise((res) => setTimeout(() => res(structuredClone(v)), 60));

  return {
    demo: true,
    async session() { return { user: { id: 'demo', email: me.email } }; },
    onAuth() {},
    async signIn() {}, async signUp() {}, async resetPassword() {}, async setPassword() {}, async signOut() { location.reload(); },
    async me() { return me; },
    async facets() {
      return later({ total: leads.length, status: count('status'), source: count('source_id'), direction: count('direction'), country: count('country'), format: count('format'), unread: messages.filter((m) => m.direction === 'in' && !m.is_read).length });
    },
    async listLeads(f, limit) {
      const s = (f.q || '').toLowerCase();
      const key = { source: 'source_id', direction: 'direction', country: 'country', format: 'format' };
      const rows = leads.map(view).filter((l) =>
        (f.status ? l.status === f.status : f.showNotFit || l.status !== 'not_fit') &&
        Object.entries(key).every(([k, col]) => !f[k] || (f[k] === 'none' ? !l[col] : l[col] === f[k])) &&
        (!s || (l.company_name || '').toLowerCase().includes(s) || l.title.toLowerCase().includes(s)))
        .sort((x, y) => y.found_at.localeCompare(x.found_at));
      return later({ rows: rows.slice(0, limit), count: rows.length });
    },
    async getLead(id) {
      const l = leads.find((x) => x.id === id);
      if (!l) return null;
      return later({
        ...view(l),
        events: events.filter((e) => e.lead_id === id).sort((x, y) => y.at.localeCompare(x.at)),
        messages: messages.filter((m) => m.lead_id === id).sort((x, y) => x.received_at.localeCompare(y.received_at)),
        siblings: leads.filter((x) => x.company_id === l.company_id && x.id !== id),
      });
    },
    async ensureCompany(name) { return company(name); },
    async updateLead(id, patch) {
      const l = leads.find((x) => x.id === id);
      for (const [k, v] of Object.entries(patch)) {
        if (JSON.stringify(l[k]) === JSON.stringify(v)) continue;
        events.push({ id: events.length + 1000, lead_id: id, at: new Date().toISOString(), actor, kind: k === 'status' ? 'status' : 'update', field: k, old_value: l[k] == null ? null : String(l[k]), new_value: v == null ? null : String(v) });
        if (!l.human_locked.includes(k)) l.human_locked.push(k);
        if (k === 'status' && v === 'sent' && !l.sent_at) {
          l.sent_at = new Date().toISOString();
          if (l.draft_en) msg(l, 'out', patch.draft_en ?? l.draft_en, actor, l.sent_at);
        }
        l[k] = v;
      }
      l.updated_at = new Date().toISOString();
    },
    async createLead(row) {
      const l = { id: uid(), status: 'found', human_locked: [], portfolio_pages: [], budget_period: 'unspecified', found_at: new Date().toISOString(), created_by: actor, ...row };
      if (l.draft_en && l.status === 'found') l.status = 'draft';
      leads.push(l);
      events.push({ id: events.length + 1000, lead_id: l.id, at: l.found_at, actor, kind: 'created', summary: 'Заявка добавлена' });
      return l.id;
    },
    async deleteLead(id) { leads.splice(leads.findIndex((x) => x.id === id), 1); },
    async markLeadRead(leadId) { messages.forEach((m) => { if (m.lead_id === leadId) m.is_read = true; }); },
    async setMessageRead(id, v) { messages.find((m) => m.id === id).is_read = v; },
    async addMessage(m) {
      const l = leads.find((x) => x.id === m.lead_id);
      msg(l, m.direction, m.body, m.sender || actor, m.received_at || new Date().toISOString(), m.direction === 'out');
      if (m.direction === 'in') {
        events.push({ id: events.length + 1000, lead_id: l.id, at: new Date().toISOString(), actor, kind: 'reply', summary: 'Ответ клиента' + (m.sender ? ' от ' + m.sender : '') });
        if (['found', 'draft', 'sent'].includes(l.status)) l.status = 'replied';
      }
    },
    async inbox(unreadOnly) {
      return later(messages.filter((m) => m.direction === 'in' && (!unreadOnly || !m.is_read))
        .sort((x, y) => y.received_at.localeCompare(x.received_at))
        .map((m) => { const l = leads.find((x) => x.id === m.lead_id); return { ...m, lead: l && { id: l.id, title: l.title, status: l.status, company: { name: nameOf(companies, l.company_id) } } }; }));
    },
    async sources() {
      return later(sources.map((s) => {
        const ls = leads.filter((l) => l.source_id === s.id);
        const sc = ls.filter((l) => l.score);
        return { ...s, found_count: ls.length, sent_count: ls.filter((l) => l.sent_at).length, replied_count: ls.filter((l) => messages.some((m) => m.lead_id === l.id && m.direction === 'in')).length, in_work_count: ls.filter((l) => l.status === 'in_work').length, avg_score: sc.length ? (sc.reduce((a, l) => a + l.score, 0) / sc.length).toFixed(1) : null };
      }).sort((a, b) => a.name.localeCompare(b.name)));
    },
    async saveSource(s) {
      if (sources.some((x) => x.id !== s.id && x.name.toLowerCase() === s.name.trim().toLowerCase())) throw new Error('Источник с таким названием уже есть');
      if (s.id) Object.assign(sources.find((x) => x.id === s.id), s);
      else sources.push({ id: uid(), created_at: new Date().toISOString(), active: true, ...s });
    },
    async deleteSource(id) { sources.splice(sources.findIndex((x) => x.id === id), 1); leads.forEach((l) => { if (l.source_id === id) l.source_id = null; }); },
    async companies(q) {
      const s = (q || '').toLowerCase();
      return later(companies.filter((c) => !s || c.name.toLowerCase().includes(s)).map((c) => {
        const ls = leads.filter((l) => l.company_id === c.id);
        return { ...c, leads_count: ls.length, sent_count: ls.filter((l) => l.sent_at).length, replied_count: ls.filter((l) => messages.some((m) => m.lead_id === l.id && m.direction === 'in')).length, last_sent_at: ls.map((l) => l.sent_at).filter(Boolean).sort().pop() || null, last_found_at: ls.map((l) => l.found_at).sort().pop() || null };
      }).sort((a, b) => (b.last_found_at || '').localeCompare(a.last_found_at || '')));
    },
    async company(id) {
      const c = (await this.companies('')).find((x) => x.id === id);
      return later({ ...c, leads: leads.filter((l) => l.company_id === id).map(view).sort((x, y) => y.found_at.localeCompare(x.found_at)) });
    },
    async updateCompany(id, patch) { Object.assign(companies.find((c) => c.id === id), patch); },
    async members() { return later(members); },
    async updateMember(user_id, patch) { Object.assign(members.find((m) => m.user_id === user_id), patch); },
    async allowedEmails() { return later(allowed); },
    async addAllowedEmail(email) {
      const e = email.trim().toLowerCase();
      if (allowed.some((a) => a.email === e)) throw new Error('allowed_emails_pkey');
      allowed.push({ email: e, added_by: actor, created_at: new Date().toISOString() });
    },
    async removeAllowedEmail(email) { allowed.splice(allowed.findIndex((a) => a.email === email), 1); },
  };
};
