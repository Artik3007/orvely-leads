// Работа с базой Supabase. Все запросы панели проходят здесь.
window.makeSupabaseApi = function (cfg) {
  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  const must = ({ data, error, count }) => {
    if (error) throw new Error(error.message);
    return count === undefined || count === null ? data : { data, count };
  };
  const LIST_COLS =
    'id,title,company_id,company_name,source_id,source_name,country,direction,format,status,score,' +
    'found_at,published_at,budget_amount,budget_currency,budget_period,unread_count,company_contacted_at,possible_duplicate_of';
  const clean = (s) => String(s || '').replace(/[,()*%\\]/g, ' ').trim();
  const redirect = () => location.origin + location.pathname;

  return {
    demo: false,
    async session() { return (await sb.auth.getSession()).data.session; },
    onAuth(cb) { sb.auth.onAuthStateChange((event, session) => cb(event, session)); },
    async signIn(email, password) { must(await sb.auth.signInWithPassword({ email, password })); },
    async signUp(email, password, full_name) {
      return must(await sb.auth.signUp({ email, password, options: { data: { full_name }, emailRedirectTo: redirect() } }));
    },
    async resetPassword(email) { must(await sb.auth.resetPasswordForEmail(email, { redirectTo: redirect() })); },
    async setPassword(password) { must(await sb.auth.updateUser({ password })); },
    async signOut() { await sb.auth.signOut(); },
    async me() {
      const s = await this.session();
      if (!s) return null;
      const rows = must(await sb.from('members').select('*').eq('user_id', s.user.id));
      const allowed = must(await sb.rpc('is_member'));
      return { ...(rows[0] || { email: s.user.email, role: 'member' }), approved: allowed === true };
    },

    async facets() { return must(await sb.rpc('lead_facets')); },

    async listLeads(f, limit) {
      let q = sb.from('lead_view').select(LIST_COLS, { count: 'exact' });
      if (f.status) q = q.eq('status', f.status);
      else if (!f.showNotFit) q = q.neq('status', 'not_fit');
      for (const [key, col] of [['source', 'source_id'], ['direction', 'direction'], ['country', 'country'], ['format', 'format']]) {
        if (f[key] === 'none') q = q.is(col, null);
        else if (f[key]) q = q.eq(col, f[key]);
      }
      const s = clean(f.q);
      if (s) q = q.or(`company_name.ilike.*${s}*,title.ilike.*${s}*`);
      q = q.order('found_at', { ascending: false }).range(0, limit - 1);
      const r = must(await q);
      return { rows: r.data, count: r.count };
    },

    async getLead(id) {
      const [lead, events, messages] = await Promise.all([
        sb.from('lead_view').select('*').eq('id', id).maybeSingle(),
        sb.from('lead_events').select('*').eq('lead_id', id).order('at', { ascending: false }).limit(200),
        sb.from('messages').select('*').eq('lead_id', id).order('received_at', { ascending: true }),
      ]);
      const l = must(lead);
      if (!l) return null;
      let siblings = [];
      if (l.company_id) {
        siblings = must(await sb.from('leads').select('id,title,status,sent_at,found_at')
          .eq('company_id', l.company_id).neq('id', id).order('found_at', { ascending: false }));
      }
      return { ...l, events: must(events), messages: must(messages), siblings };
    },
    async ensureCompany(name) { return must(await sb.rpc('ensure_company', { p_name: name })); },
    async updateLead(id, patch) { must(await sb.from('leads').update(patch).eq('id', id)); },
    async createLead(row) { return must(await sb.from('leads').insert(row).select('id').single()).id; },
    async deleteLead(id) { must(await sb.from('leads').delete().eq('id', id)); },
    async markLeadRead(leadId) {
      must(await sb.from('messages').update({ is_read: true }).eq('lead_id', leadId).eq('direction', 'in').eq('is_read', false));
    },
    async setMessageRead(id, v) { must(await sb.from('messages').update({ is_read: v }).eq('id', id)); },
    async addMessage(m) { must(await sb.from('messages').insert(m)); },

    async inbox(unreadOnly) {
      let q = sb.from('messages')
        .select('id,lead_id,body,sender,received_at,is_read,lead:leads(id,title,status,company:companies(name))')
        .eq('direction', 'in').order('received_at', { ascending: false }).limit(300);
      if (unreadOnly) q = q.eq('is_read', false);
      return must(await q);
    },

    async sources() { return must(await sb.from('source_stats').select('*').order('name')); },
    async saveSource(s) {
      const row = { name: s.name, url: s.url || null, notes: s.notes || null, active: s.active !== false };
      if (s.id) must(await sb.from('sources').update(row).eq('id', s.id));
      else must(await sb.from('sources').insert(row));
    },
    async deleteSource(id) { must(await sb.from('sources').delete().eq('id', id)); },

    async companies(q) {
      let r = sb.from('company_stats').select('*').order('last_found_at', { ascending: false, nullsFirst: false }).limit(500);
      const s = clean(q);
      if (s) r = r.ilike('name', `%${s}%`);
      return must(await r);
    },
    async company(id) {
      const [c, leads] = await Promise.all([
        sb.from('company_stats').select('*').eq('id', id).maybeSingle(),
        sb.from('lead_view').select(LIST_COLS + ',sent_at,replies_count').eq('company_id', id).order('found_at', { ascending: false }),
      ]);
      return { ...must(c), leads: must(leads) };
    },
    async updateCompany(id, patch) { must(await sb.from('companies').update(patch).eq('id', id)); },

    async members() { return must(await sb.from('members').select('*').order('created_at')); },
    async updateMember(user_id, patch) { must(await sb.from('members').update(patch).eq('user_id', user_id)); },
    async allowedEmails() { return must(await sb.from('allowed_emails').select('*').order('created_at')); },
    async addAllowedEmail(email) { must(await sb.from('allowed_emails').insert({ email: email.trim().toLowerCase() })); },
    async removeAllowedEmail(email) { must(await sb.from('allowed_emails').delete().eq('email', email)); },
    async deleteMember(user_id) { must(await sb.from('members').delete().eq('user_id', user_id)); },
  };
};
