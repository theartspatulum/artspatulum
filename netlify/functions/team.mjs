// Freelancer service submissions (hidden page /team/).
// GET  ?catalog=1  -> freelancers + treatments with pre-computed commissions
// POST {name, pin, items:[{date, service_id, minutes, tip}]} -> verify PIN, recompute, save,
//      notify owner in Telegram (Approve / Paid buttons) and by email (Netlify Forms notification).
import { createHash } from "node:crypto";
import { send, esc, webhookSecret } from "../lib/telegram.mjs";
import { getChat } from "../lib/reputation.mjs";
import { pstore, money } from "../lib/payroll.mjs";

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
export const pinHash = (name, pin) => createHash("sha256").update(`${webhookSecret()}|${name.toLowerCase()}|${pin}`).digest("hex");

// Therapists on the page and the services they can log, with commissions.
// "fl" = freelancers, "rebeca" = Rebeca (salary $2,000 + these commissions). Keys = minutes.
export const TEAM = ["Azar", "Laidi", "Liliana", "Rebeca", "Rosi"];
const L3 = (a, b, c) => ({ 60: a, 75: b, 90: c });
const SERVICES = [
  { id: 1, name: "Relax Massage", fl: L3(500, 600, 700), rebeca: L3(200, 250, 300) },
  { id: 2, name: "Deep Tissue", fl: L3(500, 600, 700), rebeca: L3(250, 300, 350) },
  { id: 3, name: "Cacao Butter", fl: L3(500, 600, 700), rebeca: L3(200, 250, 300) },
  { id: 4, name: "Facial 30 min", fl: { 30: 250 }, rebeca: { 30: 100 } },
  { id: 5, name: "Facial 60 min", fl: { 60: 500 }, rebeca: { 60: 200 } },
  { id: 6, name: "Mayan Clay", fl: L3(500, 600, 700), rebeca: L3(250, 300, 350) },
  { id: 7, name: "Hot Stone", fl: L3(500, 600, 700), rebeca: L3(250, 300, 350) },
  { id: 8, name: "Lymphatic Massage", fl: L3(500, 600, 700), rebeca: L3(300, 350, 400) },
  { id: 9, name: "Muscle Recovery", fl: L3(500, 600, 700), rebeca: L3(250, 300, 350) },
  { id: 10, name: "Ritual", fl: { 90: 700 }, rebeca: { 90: 350 } },
  { id: 11, name: "Warm Candle Massage", fl: L3(500, 600, 700), rebeca: L3(200, 250, 300) },
  { id: 12, name: "Ayurvedic Honey & Oil", fl: L3(500, 600, 700), rebeca: L3(200, 250, 300) },
  { id: 13, name: "Coffee & Cacao Ritual", fl: { 90: 600 }, rebeca: { 90: 300 } },
  { id: 14, name: "Ear Candling 30 min", fl: { 30: 200 }, rebeca: { 30: 100 } },
];
const isRebecaName = (n) => /^rebec+a$/i.test(n);
const ratesFor = (svc, who) => (isRebecaName(who) ? svc.rebeca : svc.fl) || null;

async function services() { return SERVICES; }

async function emailCopy(base, sub, text) {
  // Netlify Forms emails the owner (set up once in Netlify: Forms -> Form notifications -> Email)
  const body = new URLSearchParams({ "form-name": "freelancer-submission", name: sub.name, total: String(sub.total), id: sub.id, services: text });
  try { await fetch(base + "/team/thanks/", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body }); } catch {}
}

export default async (req) => {
  const ps = pstore();
  if (req.method === "GET") return json({ therapists: TEAM, services: SERVICES });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  const d = await req.json().catch(() => ({}));
  const name = TEAM.find((f) => f.toLowerCase() === String(d.name || "").toLowerCase());
  if (!name) return json({ error: "Elige el nombre de terapeuta / Pick the therapist name" }, 400);

  // PIN check with lockout after 5 wrong tries (15 min)
  const lockKey = "pinfail-" + name;
  const fails = (await ps.get(lockKey, { type: "json" })) || { n: 0, at: 0 };
  if (fails.n >= 5 && Date.now() - fails.at < 15 * 60 * 1000) return json({ error: "Demasiados intentos. Espera 15 minutos. / Too many tries, wait 15 minutes." }, 429);
  const saved = await ps.get("pin-" + name);
  if (!saved || saved !== pinHash(name, String(d.pin || "").trim())) {
    await ps.setJSON(lockKey, { n: (Date.now() - fails.at < 15 * 60 * 1000 ? fails.n : 0) + 1, at: Date.now() });
    return json({ error: saved ? "PIN incorrecto / Wrong PIN" : "Aún no tienes PIN. Pídelo a Leon. / No PIN yet, ask Leon." }, 401);
  }
  await ps.delete(lockKey);

  // Recompute every line on the server (never trust amounts from the browser)
  const svc = new Map(SERVICES.map((x) => [x.id, x]));
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Cancun" });
  const items = [];
  for (const it of (Array.isArray(d.items) ? d.items : []).slice(0, 60)) {
    const s = svc.get(Number(it.service_id)); const rates = s && ratesFor(s, name);
    const minutes = Number(it.minutes); const date = String(it.date || "");
    if (!rates || rates[minutes] == null || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) continue;
    const tip = Math.max(0, Math.min(100000, Math.round(Number(it.tip) || 0)));
    items.push({ date, service: s.name, minutes, commission: rates[minutes], tip });
  }
  if (!items.length) return json({ error: "Agrega al menos un servicio válido / Add at least one valid service" }, 400);
  items.sort((a, b) => a.date.localeCompare(b.date));

  const commissions = items.reduce((t, i) => t + i.commission, 0);
  const tips = items.reduce((t, i) => t + i.tip, 0);
  const id = Date.now().toString(36);
  const sub = { id, name, items, commissions, tips, total: commissions + tips, at: new Date().toISOString(), status: "pending" };
  await ps.setJSON("sub-" + id, sub);

  const lines = items.map((i, n) => `${n + 1}. ${i.date} · ${i.service} · ${i.minutes} min · ${money(i.commission)}${i.tip ? ` + tip ${money(i.tip)}` : ""}`);
  const owner = await getChat();
  if (owner) await send(owner,
    `⏳ <b>Pending</b> · 🧾 <b>${esc(name)}</b> submitted ${items.length} service${items.length > 1 ? "s" : ""}\n\n${esc(lines.join("\n"))}\n\nCommissions: <b>${money(commissions)}</b>\nTips: <b>${money(tips)}</b>\n<b>Total to pay: ${money(sub.total)}</b>`,
    { reply_markup: { inline_keyboard: [[{ text: "✅ Approve", callback_data: `tmok:${id}` }, { text: "💸 Mark paid", callback_data: `tmpd:${id}` }]] } });
  await emailCopy(process.env.URL || new URL(req.url).origin, sub, lines.join("\n") + `\n\nCommissions: ${money(commissions)}\nTips: ${money(tips)}\nTotal: ${money(sub.total)}`);

  return json({ ok: true, id, items, commissions, tips, total: sub.total });
};
