import { createClient } from "npm:@supabase/supabase-js@2.105.0";

// Kalendář s úkoly na soukromém odkazu: /functions/v1/calendar/<token>.ics
const db = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"));
const utf8 = new TextEncoder();
const day = (y, m, d) => new Date(Date.UTC(y, m, d));
const ymd = (d) => d.toISOString().slice(0, 10).replaceAll("-", "");
const esc = (s) => String(s ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

// Řádek v kalendáři smí mít nejvýš 75 bajtů.
function fold(line) {
  let out = "", len = 0;
  for (const ch of line) {
    const n = utf8.encode(ch).length;
    if (len + n > 74) { out += "\r\n "; len = 1; }
    out += ch; len += n;
  }
  return out;
}

// Opakování počítá stejně jako aplikace. Denní úkoly by kalendář zahltily, proto tu nejsou.
function dates(t) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t.due || "") || t.rep === "day") return [];
  const [y, m, d] = t.due.split("-").map(Number);
  if (t.rep === "week") return Array.from({ length: 26 }, (_, i) => day(y, m - 1, d + 7 * i));
  if (t.rep !== "month" && t.rep !== "year") return [day(y, m - 1, d)];
  const step = t.rep === "year" ? 12 : 1;
  return Array.from({ length: t.rep === "year" ? 3 : 12 }, (_, i) => {
    if (!i) return day(y, m - 1, d);
    const last = day(y, m + i * step, 0).getUTCDate();
    return day(y, m - 1 + i * step, t.end ? last : Math.min(t.day || d, last));
  });
}

function ics(tasks, updated) {
  const stamp = new Date(updated).toISOString().replace(/[-:]|\.\d+/g, "");
  const out = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Tasks//Moje ukoly//CS", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "X-WR-CALNAME:Moje úkoly", "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H"];
  for (const t of tasks) {
    dates(t).forEach((d, i) => {
      const end = new Date(d.getTime() + 864e5);
      const sub = i ? [] : (t.sub || []).map((p) => (p.d ? "✓ " : "– ") + p.t);
      out.push("BEGIN:VEVENT", `UID:${esc(t.id)}-${ymd(d)}@tasks`, `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${ymd(d)}`, `DTEND;VALUE=DATE:${ymd(end)}`,
        `SUMMARY:${esc(`${t.cat}: ${t.title}`)}`, `CATEGORIES:${esc(t.cat)}`, "TRANSP:TRANSPARENT");
      if (sub.length) out.push(`DESCRIPTION:${esc(sub.join("\n"))}`);
      out.push("END:VEVENT");
    });
  }
  out.push("END:VCALENDAR");
  return out.map(fold).join("\r\n") + "\r\n";
}

Deno.serve(async (req) => {
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("", { status: 405 });
  const token = /\/([0-9a-f]{48})\.ics$/.exec(new URL(req.url).pathname)?.[1];
  if (!token) return new Response("Nenalezeno", { status: 404 });
  const { data: feed, error } = await db.from("calendar_feeds").select("user_id").eq("token", token).maybeSingle();
  if (error) { console.error(error.message); return new Response("Chyba", { status: 500 }); }
  if (!feed) return new Response("Nenalezeno", { status: 404 });
  const { data: row, error: e2 } = await db.from("app_data").select("data,updated_at").eq("user_id", feed.user_id).maybeSingle();
  if (e2) { console.error(e2.message); return new Response("Chyba", { status: 500 }); }
  return new Response(ics(row?.data?.tasks || [], row?.updated_at || 0),
    { headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "no-store" } });
});
