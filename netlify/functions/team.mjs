// Freelancer service submissions (hidden page /team/).
// GET  ?catalog=1  -> freelancers + treatments with pre-computed commissions
// POST {name, pin, items:[{date, service_id, minutes, tip}]} -> verify PIN, recompute, save,
//      notify owner in Telegram (Approve / Paid buttons) and by email (Netlify Forms notification).
import { createHash } from "node:crypto";
import { send, esc, webhookSecret, tg } from "../lib/telegram.mjs";
import { getChat } from "../lib/reputation.mjs";
import { pstore, money } from "../lib/payroll.mjs";
import nodemailer from "nodemailer";


// ---- Shared helpers for Telegram (text, buttons, totals) ----
export const STATUS = { submitted: "⏳ Pending", pending: "⏳ Pending", approved: "✅ Approved", paid: "💸 Paid", cancelled: "❌ Cancelled" };
export function recalc(sub) {
  sub.items.sort((a, b) => a.date.localeCompare(b.date));
  sub.commissions = sub.items.reduce((t, i) => t + (Number(i.commission) || 0), 0);
  sub.tips = sub.items.reduce((t, i) => t + (Number(i.tip) || 0), 0);
  sub.total = sub.commissions + sub.tips + (Number(sub.salary) || 0);
  return sub;
}
export const totalsText = (sub) => `\n\n${sub.salary ? `Salario / Salary: ${money(sub.salary)}\n` : ""}Comisiones / Commissions: ${money(sub.commissions)}\nPropinas / Tips: ${money(sub.tips)}\nTotal: ${money(sub.total)}`;
export const itemLines = (sub) => sub.items.map((i, n) => `${n + 1}. ${i.date} · ${i.service} · ${i.minutes} min · ${money(i.commission)}${i.tip ? ` + tip ${money(i.tip)}` : ""}`);
export function subText(sub) {
  return `${STATUS[sub.status] || sub.status} · 🧾 <b>${esc(sub.name)}</b>${sub.other ? " (Other, no PIN)" : ""}${sub.email ? " · " + esc(sub.email) : ""}${sub.edited ? " · ✏️ edited" : ""}\n\n${esc(itemLines(sub).join("\n") || "(no services)")}\n\n${sub.salary ? `Salary: <b>${money(sub.salary)}</b>\n` : ""}Commissions: <b>${money(sub.commissions)}</b>\nTips: <b>${money(sub.tips)}</b>\n<b>Total to pay: ${money(sub.total)}</b>\n#${sub.id}`;
}
export function subKeyboard(sub) {
  // Done steps show as ☑️ and do nothing when tapped ("tmx"); Edit reopens the report.
  const id = sub.id, b = (text, a) => ({ text, callback_data: `${a}:${id}` }), done = (text) => b(text, "tmx");
  if (sub.status === "cancelled") return { inline_keyboard: [[done("✖️ Cancelled")], [b("✏️ Edit (reopen)", "tmed")]] };
  if (sub.status === "paid") return { inline_keyboard: [[done("☑️ Approved"), done("☑️ Paid")], [b("✏️ Edit (reopen)", "tmed")]] };
  return { inline_keyboard: [
    [sub.status === "approved" ? done("☑️ Approved") : b("✅ Approve", "tmok"), b("💸 Mark paid", "tmpd")],
    [b("✏️ Edit", "tmed"), b("❌ Cancel", "tmcx")]] };
}


// Every Telegram message that shows a report is remembered, so all copies update together.
export async function postReport(chat, sub, text = subText(sub)) {
  const r = await send(chat, text, { reply_markup: subKeyboard(sub) });
  const mid = r?.result?.message_id;
  if (mid) { sub.msgs = [...(sub.msgs || []).filter((m) => m.mid !== mid), { chat: String(chat), mid }].slice(-12); await pstore().setJSON("sub-" + sub.id, sub); }
  return r;
}
export async function refreshReport(sub, skipMid = null) {
  for (const m of sub.msgs || []) {
    if (m.mid === skipMid) continue;
    await tg("editMessageText", { chat_id: m.chat, message_id: m.mid, text: subText(sub), parse_mode: "HTML", disable_web_page_preview: true, reply_markup: subKeyboard(sub) });
  }
}

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
export const pinHash = (name, pin) => createHash("sha256").update(`${webhookSecret()}|${name.toLowerCase()}|${pin}`).digest("hex");

// Therapists on the page and the services they can log, with commissions.
// "fl" = freelancers, "rebeca" = Rebeca (salary $2,000 + these commissions). Keys = minutes.
export const TEAM = ["Azar", "Cynthia", "Juanita", "Liliana", "Leidi", "Rebeca", "Rosi"];
const L3 = (a, b, c) => ({ 60: a, 75: b, 90: c });
const SERVICES = [
  { id: 1, name: "Relax Massage", name_es: "Masaje Relajante", fl: L3(500, 600, 700), rebeca: L3(200, 250, 300) },
  { id: 2, name: "Deep Tissue", name_es: "Deep Tissue", fl: L3(500, 600, 700), rebeca: L3(250, 300, 350) },
  { id: 3, name: "Cacao Butter", name_es: "Manteca de Cacao", fl: L3(500, 600, 700), rebeca: L3(200, 250, 300) },
  { id: 4, name: "Facial 30 min", name_es: "Facial 30 min", fl: { 30: 250 }, rebeca: { 30: 100 } },
  { id: 5, name: "Facial 60 min", name_es: "Facial 60 min", fl: { 60: 500 }, rebeca: { 60: 200 } },
  { id: 6, name: "Mayan Clay", name_es: "Mayan Clay", fl: L3(500, 600, 700), rebeca: L3(250, 300, 350) },
  { id: 7, name: "Hot Stone", name_es: "Piedras Calientes", fl: L3(500, 600, 700), rebeca: L3(250, 300, 350) },
  { id: 8, name: "Lymphatic Massage", name_es: "Drenaje Linfático", fl: L3(500, 600, 700), rebeca: L3(300, 350, 400) },
  { id: 9, name: "Muscle Recovery", name_es: "Recuperación Muscular", fl: L3(500, 600, 700), rebeca: L3(250, 300, 350) },
  { id: 10, name: "Ritual", name_es: "Ritual", fl: { 90: 700 }, rebeca: { 90: 350 } },
  { id: 11, name: "Warm Candle Massage", name_es: "Masaje con Vela Tibia", fl: L3(500, 600, 700), rebeca: L3(200, 250, 300) },
  { id: 12, name: "Ayurvedic Honey & Oil", name_es: "Ayurvédico de Miel y Aceite", fl: L3(500, 600, 700), rebeca: L3(200, 250, 300) },
  { id: 13, name: "Coffee & Cacao Ritual", name_es: "Ritual de Café y Cacao", fl: { 75: 600 }, rebeca: { 75: 300 } },
  { id: 14, name: "Ear Candling 30 min", name_es: "Velas de Oído 30 min", fl: { 30: 200 }, rebeca: { 30: 100 } },
];
const isRebecaName = (n) => /^rebec+a$/i.test(n);
const ratesFor = (svc, who) => (isRebecaName(who) ? svc.rebeca : svc.fl) || null;

async function services() { return SERVICES; }

// Email through the spa's Gmail (needs GMAIL_USER + GMAIL_APP_PASSWORD in Netlify). Returns true if sent.
export async function gmail(to, subject, text) {
  const user = (process.env.GMAIL_USER || "").trim(), pass = (process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");
  const note = async (error) => { try { await pstore().setJSON("mail-last", { at: new Date().toISOString(), to, error }); } catch {} };
  if (!to) return false;
  if (!user || !pass) { await note(`Missing in Netlify: ${!user ? "GMAIL_USER " : ""}${!pass ? "GMAIL_APP_PASSWORD" : ""}`.trim()); return false; }
  try {
    const tr = nodemailer.createTransport({ service: "gmail", auth: { user, pass } });
    await tr.sendMail({ from: `"The Art Spa Tulum" <${user}>`, to, subject, text });
    await note("");
    return true;
  } catch (e) { console.log("mail error", e.message); await note(String(e.message || e).slice(0, 300)); return false; }
}

export async function mailCheck() {
  const user = (process.env.GMAIL_USER || "").trim(), pass = (process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");
  return { user: user || "(not set)", passLen: pass.length, last: await pstore().get("mail-last", { type: "json" }) };
}

async function emailCopy(base, sub, text) {
  // Netlify Forms emails the owner (set up once in Netlify: Forms -> Form notifications -> Email)
  const body = new URLSearchParams({ "form-name": "freelancer-submission", name: sub.name, email: sub.email || "", total: String(sub.total), id: sub.id, services: text });
  try { await fetch(base + "/team/thanks/", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body }); } catch {}
}

export default async (req) => {
  const ps = pstore();
  if (req.method === "GET") return json({ therapists: TEAM, services: SERVICES });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  const d = await req.json().catch(() => ({}));
  const other = String(d.name || "") === "Other";
  const email = String(d.email || "").trim().slice(0, 120);
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  let name;
  if (other) {
    const first = String(d.first || "").trim().replace(/[^\p{L}\p{M}' -]/gu, "").slice(0, 30);
    if (!first) return json({ error: "Escribe tu nombre / Enter your first name" }, 400);
    if (!validEmail) return json({ error: "Escribe un correo válido / Enter a valid email" }, 400);
    const hour = "othercount-" + new Date().toISOString().slice(0, 13);
    const n = Number((await ps.get(hour)) || 0);
    if (n >= 10) return json({ error: "Intenta más tarde / Please try later" }, 429);
    await ps.set(hour, String(n + 1));
    name = first;
  } else {
    name = TEAM.find((f) => f.toLowerCase() === String(d.name || "").toLowerCase());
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
  }
  const rateName = other ? "Freelancer" : name;

  // Recompute every line on the server (never trust amounts from the browser)
  const svc = new Map(SERVICES.map((x) => [x.id, x]));
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Cancun" });
  const items = [];
  for (const it of (Array.isArray(d.items) ? d.items : []).slice(0, 60)) {
    const s = svc.get(Number(it.service_id)); const rates = s && ratesFor(s, rateName);
    const minutes = Number(it.minutes); const date = String(it.date || "");
    if (!rates || rates[minutes] == null || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) continue;
    const tip = Math.max(0, Math.min(100000, Math.round(Number(it.tip) || 0)));
    items.push({ date, service: s.name, minutes, commission: rates[minutes], tip });
  }
  if (!items.length && !(isRebecaName(name) && Number(d.salary) > 0)) return json({ error: "Agrega al menos un servicio válido / Add at least one valid service" }, 400);
  items.sort((a, b) => a.date.localeCompare(b.date));

  const salary = isRebecaName(name) ? Math.max(0, Math.min(100000, Math.round(Number(d.salary) || 0))) : 0;
  const commissions = items.reduce((t, i) => t + i.commission, 0);
  const tips = items.reduce((t, i) => t + i.tip, 0);
  const id = Date.now().toString(36);
  const savedEmail = other ? "" : (await ps.get("email-" + name)) || "";
  const sub = { id, lang: d.lang === "en" ? "en" : "es", name, other, email: savedEmail || (validEmail ? email : ""), items, commissions, tips, salary, total: commissions + tips + salary, at: new Date().toISOString(), status: "pending" };
  await ps.setJSON("sub-" + id, sub);

  const lines = items.map((i, n) => `${n + 1}. ${i.date} · ${i.service} · ${i.minutes} min · ${money(i.commission)}${i.tip ? ` + tip ${money(i.tip)}` : ""}`);
  const owner = await getChat("payroll");
  if (owner) await postReport(owner, sub);
  const totals = totalsText(sub);
  const ownerMail = process.env.GMAIL_USER;
  const sentOwner = await gmail(ownerMail, `Service log: ${name} · ${money(sub.total)}`, `${name}${other ? " (Other)" : ""}${sub.email ? " <" + sub.email + ">" : ""} submitted:\n\n${lines.join("\n")}${totals}\n\nRef #${id}`);
  if (!sentOwner) await emailCopy(process.env.URL || new URL(req.url).origin, sub, lines.join("\n") + totals);
  if (sub.email) await gmail(sub.email, d.lang === "en" ? `Your service report · ${money(sub.total)}` : `Tu reporte de servicios · ${money(sub.total)}`,
    (d.lang === "en" ? `Hi ${name},\n\nThis is the report you submitted to The Art Spa Tulum:\n\n` : `Hola ${name},\n\nEste es el reporte que enviaste a The Art Spa Tulum:\n\n`) + lines.join("\n") + totals + `\n\nRef #${id}`);

  return json({ ok: true, id, items, commissions, tips, salary, total: sub.total });
};
