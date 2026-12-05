// Orvely — API для агента Grok Bot (Supabase Edge Function "agent-api")
// Скопируйте весь файл в Supabase → Edge Functions → agent-api → Code.
//
// Агент шлёт POST-запросы с заголовком  x-api-key: <ORVELY_AGENT_KEY>
// Тело запроса: { "action": "...", ... }  — подробности в API.md
//
// Что агент НЕ может (это проверяет и функция, и сама база):
//   • удалять что-либо;
//   • ставить статус «отправлено» (sent);
//   • затирать поля, которые правил человек.

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const AGENT_KEY = Deno.env.get("ORVELY_AGENT_KEY") ?? "";
const MAX_BATCH = 100;

const db = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const ENUMS: Record<string, string[]> = {
  poster_type: ["customer", "intermediary", "individual"],
  direction: ["ads_kv", "presentations", "graphic", "branding", "web_ui", "motion"],
  format: ["one_off", "long_term", "outsource", "vacancy"],
  budget_period: ["project", "hour", "month", "unspecified"],
  status: ["found", "draft", "not_fit"],
};
const TEXT_FIELDS = [
  "company", "title", "original_text", "url", "source", "country", "budget_currency",
  "score_reason", "draft_en", "notes",
];
const ALLOWED = new Set([
  ...TEXT_FIELDS, ...Object.keys(ENUMS), "id", "budget_amount", "published_at", "found_at",
  "score", "portfolio_pages",
]);

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function safeEqual(a: string, b: string) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// Проверка одной заявки; возвращает текст ошибки или null
function validateLead(l: Record<string, unknown>, requireTitle: boolean): string | null {
  if (!l || typeof l !== "object" || Array.isArray(l)) return "Заявка должна быть объектом";
  for (const k of Object.keys(l)) {
    if (!ALLOWED.has(k)) return `Неизвестное поле: ${k}`;
  }
  if ("status" in l && l.status === "sent") return "Агенту нельзя ставить статус «отправлено» (sent)";
  for (const [k, vals] of Object.entries(ENUMS)) {
    if (l[k] != null && !vals.includes(String(l[k]))) return `${k}: допустимо ${vals.join(", ")}`;
  }
  for (const k of TEXT_FIELDS) {
    if (l[k] != null && typeof l[k] !== "string") return `${k} должно быть строкой`;
  }
  if (requireTitle && !String(l.title ?? "").trim()) return "Поле title обязательно";
  if (l.url != null && !/^https?:\/\//i.test(String(l.url))) return "url должен начинаться с http:// или https://";
  if (l.score != null && !(Number.isInteger(l.score) && (l.score as number) >= 1 && (l.score as number) <= 5)) {
    return "score — целое число от 1 до 5";
  }
  if (l.budget_amount != null && !(typeof l.budget_amount === "number" && l.budget_amount >= 0)) {
    return "budget_amount — число";
  }
  if (l.portfolio_pages != null &&
      !(Array.isArray(l.portfolio_pages) && l.portfolio_pages.every((p) => typeof p === "string"))) {
    return "portfolio_pages — список строк";
  }
  for (const k of ["published_at", "found_at"]) {
    if (l[k] != null && isNaN(Date.parse(String(l[k])))) return `${k} — дата в формате 2026-12-05`;
  }
  return null;
}

async function rpc(fn: string, args: Record<string, unknown>) {
  const { data, error } = await db.rpc(fn, args);
  if (error) return json({ ok: false, error: error.message }, 400);
  return json({ ok: true, data });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ ok: false, error: "Используйте POST" }, 405);
  if (AGENT_KEY.length < 24) {
    return json({ ok: false, error: "Секрет ORVELY_AGENT_KEY не настроен (нужно 24+ символа)" }, 500);
  }
  const given = req.headers.get("x-api-key") ?? "";
  if (!safeEqual(given, AGENT_KEY)) return json({ ok: false, error: "Неверный ключ" }, 401);

  let body: Record<string, any>;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "Тело запроса должно быть JSON" }, 400);
  }
  const action = String(body.action ?? "");

  switch (action) {
    case "check": {
      // { action:"check", items:[{url, company?, title?}] }  или  { action:"check", url, company, title }
      const items = Array.isArray(body.items) ? body.items : [{ url: body.url, company: body.company, title: body.title }];
      if (items.length > MAX_BATCH) return json({ ok: false, error: `Не больше ${MAX_BATCH} за раз` }, 400);
      return rpc("agent_check", { p_items: items });
    }

    case "add": {
      // { action:"add", lead:{...} }  или  { action:"add", leads:[{...}, ...] }
      const leads = Array.isArray(body.leads) ? body.leads : body.lead ? [body.lead] : [];
      if (!leads.length) return json({ ok: false, error: "Передайте lead или leads" }, 400);
      if (leads.length > MAX_BATCH) return json({ ok: false, error: `Не больше ${MAX_BATCH} за раз` }, 400);
      const results: unknown[] = new Array(leads.length);
      const good: Record<string, unknown>[] = [];
      const goodIdx: number[] = [];
      leads.forEach((l: Record<string, unknown>, i: number) => {
        const { id: _ignored, ...rest } = l ?? {};
        const e = validateLead(l, true) ?? ("id" in (l ?? {}) ? "Для add не передавайте id" : null);
        if (e) results[i] = { index: i, url: l?.url ?? null, ok: false, error: e };
        else { good.push(rest); goodIdx.push(i); }
      });
      if (good.length) {
        const { data, error } = await db.rpc("agent_add_leads", { p_items: good });
        if (error) return json({ ok: false, error: error.message }, 400);
        (data as any[]).forEach((r, j) => (results[goodIdx[j]] = { ...r, index: goodIdx[j] }));
      }
      const created = results.filter((r: any) => r.result === "created").length;
      return json({ ok: true, created, total: leads.length, results });
    }

    case "update": {
      // { action:"update", id | url, score?, score_reason?, draft_en?, notes?, portfolio_pages?, status? ... }
      const { action: _a, ...patch } = body;
      if (!patch.id && !patch.url) return json({ ok: false, error: "Нужен id или url заявки" }, 400);
      const e = validateLead(patch, false);
      if (e) return json({ ok: false, error: e }, 400);
      return rpc("agent_update_lead", { p: patch });
    }

    case "add_reply": {
      // { action:"add_reply", id | url, body, sender?, received_at? }
      if (!body.id && !body.url) return json({ ok: false, error: "Нужен id или url заявки" }, 400);
      if (typeof body.body !== "string" || !body.body.trim()) {
        return json({ ok: false, error: "body — текст ответа клиента" }, 400);
      }
      if (body.received_at != null && isNaN(Date.parse(String(body.received_at)))) {
        return json({ ok: false, error: "received_at — дата/время" }, 400);
      }
      return rpc("agent_add_reply", {
        p: { id: body.id, url: body.url, body: body.body, sender: body.sender ?? null, received_at: body.received_at ?? null },
      });
    }

    case "sources":
      return rpc("agent_sources", {});

    case "delete":
    case "remove":
    case "send":
      return json({ ok: false, error: "Агенту это действие запрещено. Удаляет и отправляет только человек." }, 403);

    default:
      return json({ ok: false, error: "Неизвестное action. Доступно: check, add, update, add_reply, sources" }, 400);
  }
});
