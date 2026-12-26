import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2.105.0";

const db = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"));
const cors = { "Access-Control-Allow-Origin": "https://marekptacnik37.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const reply = (body, status = 200) => Response.json(body, { status, headers: cors });

async function config() {
  let { data } = await db.from("push_config").select("*").eq("id", 1).maybeSingle();
  if (!data) {
    const k = webpush.generateVAPIDKeys();
    await db.from("push_config").upsert({ id: 1, public_key: k.publicKey, private_key: k.privateKey }, { onConflict: "id", ignoreDuplicates: true });
    ({ data } = await db.from("push_config").select("*").eq("id", 1).single());
  }
  webpush.setVapidDetails("https://marekptacnik37.github.io/Tasks/", data.public_key, data.private_key);
  return data;
}

async function send(row, message) {
  try {
    await webpush.sendNotification(row.sub, JSON.stringify(message));
  } catch (e) {
    console.error(e.statusCode, e.body);
    if (e.statusCode === 404 || e.statusCode === 410) await db.from("push_subs").delete().eq("endpoint", row.endpoint);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const { action, id } = await req.json().catch(() => ({}));
  const cfg = await config();
  if (action === "key") return reply({ key: cfg.public_key });

  if (action === "test") {
    const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const { data } = await db.auth.getUser(token);
    if (!data.user) return reply({ error: "neprihlasen" }, 401);
    const { data: subs } = await db.from("push_subs").select("*").eq("user_id", data.user.id);
    for (const s of subs || []) await send(s, { title: "Tasks", body: "Upozornění fungují ✓" });
    return reply({ ok: true });
  }

  // Volá databáze po vložení úkolu do inbox. Každý úkol se ohlásí jen jednou.
  if (action === "new") {
    if (!Number.isSafeInteger(id)) return reply({ error: "chybi id" }, 400);
    const { data: rows, error } = await db.from("inbox").update({ notified: true })
      .eq("id", id).eq("notified", false).select("owner,task");
    if (error) { console.error(error.message); return reply({ error: "chyba" }, 500); }
    if (!rows.length) return reply({ skipped: true });
    const { owner, task: t } = rows[0];
    const { data: subs } = await db.from("push_subs").select("*").eq("user_id", owner);
    const due = /^\d{4}-\d{2}-\d{2}$/.test(t?.due || "") ? t.due.split("-").map(Number) : null;
    const body = String(t?.title || "").slice(0, 200) + (due ? `\nTermín ${due[2]}. ${due[1]}. ${due[0]}` : "");
    for (const s of subs || []) await send(s, { title: "Máš další úkol od Migelky", body });
    return reply({ ok: true });
  }

  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Prague", hour: "2-digit", hourCycle: "h23" }).format(now));
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague" }).format(now);
  if (hour !== 7) return reply({ skipped: true });
  const { data: first } = await db.from("push_config").update({ last_sent: today })
    .eq("id", 1).or(`last_sent.is.null,last_sent.neq.${today}`).select();
  if (!first?.length) return reply({ skipped: true });

  const { data: subs } = await db.from("push_subs").select("*");
  for (const user of new Set((subs || []).map((s) => s.user_id))) {
    const { data: row } = await db.from("app_data").select("data").eq("user_id", user).maybeSingle();
    const diff = (t) => Math.round((Date.parse(t.due) - Date.parse(today)) / 864e5);
    const open = (row?.data.tasks || []).filter((t) => !t.due || diff(t) <= (t.lead || 0))
      .sort((a, b) => (a.pr || 2) - (b.pr || 2));
    const messages = [];
    if (open.length) messages.push({ title: `Dnes máš k řešení: ${open.length}`,
      body: open.slice(0, 6).map((t) => `${t.cat}: ${t.title}`).join("\n") });
    const due = open.filter((t) => t.due && t.rep !== "day" && (diff(t) === 0 || diff(t) === t.lead));
    for (const t of due.slice(0, 5)) {
      messages.push({ title: `${t.cat}: ${t.title}`,
        body: diff(t) === 0 ? "Termín je dnes" : `Termín za ${diff(t)} dní` });
    }
    // Pravidelná upozornění, která nejsou úkoly: ohlásí se n.lead dní před dalším začátkem.
    for (const n of row?.data.notes || []) {
      if (!(n.len >= 1) || !(Date.parse(n.start) > 0)) continue;
      const since = Math.round((Date.parse(today) - Date.parse(n.start)) / 864e5);
      const left = since <= 0 ? -since : (n.len - since % n.len) % n.len;
      if (left !== n.lead) continue;
      const [y, m, d] = new Date(Date.parse(today) + left * 864e5).toISOString().slice(0, 10).split("-").map(Number);
      messages.push({ title: n.title, body: `${left === 0 ? "Dnes" : left === 1 ? "Zítra" : `Za ${left} ${left < 5 ? "dny" : "dní"}`}, předpoklad ${d}. ${m}. ${y}` });
    }
    for (const s of subs.filter((s) => s.user_id === user))
      for (const m of messages) await send(s, m);
  }
  return reply({ ok: true });
});
