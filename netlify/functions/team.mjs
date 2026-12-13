// Freelancer service submissions (hidden page /team/).
// GET  ?catalog=1  -> freelancers + treatments with pre-computed commissions
// POST {name, pin, items:[{date, service_id, minutes, tip}]} -> verify PIN, recompute, save,
//      notify owner in Telegram (Approve / Paid buttons) and by email (Netlify Forms notification).
import { createHash } from "node:crypto";
import { send, esc, webhookSecret } from "../lib/telegram.mjs";
import { getChat } from "../lib/reputation.mjs";
import { catalog } from "../lib/concierge.mjs";
import { pstore, FREELANCERS, amountFor, money } from "../lib/payroll.mjs";

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
export const pinHash = (name, pin) => createHash("sha256").update(`${webhookSecret()}|${name.toLowerCase()}|${pin}`).digest("hex");

function lengths(s) {
  const fixed = /ritual|couple|pareja|sauna|wrap|facial|ear candl|hydration/i.test(s.name);
  return [...new Set(fixed ? [s.minutes] : [s.minutes, 60, 75, 90])].filter(Boolean).sort((a, b) => a - b);
}

async function services() {
  const list = (await catalog()).filter((s) => !/^\s*sauna (and|&) (whirlpool|pool)/i.test(s.name));
  return list.map((s) => {
    const opts = lengths(s).map((m) => ({ minutes: m, commission: amountFor("Freelancer", s.name, m).amount || 0 }));
    return { id: s.id, name: s.name.trim(), options: opts };
  }).filter((s) => s.options.some((o) => o.commission > 0)).sort((a, b) => a.name.localeCompare(b.name));
}

async function emailCopy(base, sub, text) {
  // Netlify Forms emails the owner (set up once in Netlify: Forms -> Form notifications -> Email)
  const body = new URLSearchParams({ "form-name": "freelancer-submission", name: sub.name, total: String(sub.total), id: sub.id, services: text });
  try { await fetch(base + "/team/thanks/", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body }); } catch {}
}

export default async (req) => {
  const ps = pstore();
  if (req.method === "GET") return json({ freelancers: FREELANCERS, services: await services() });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  const d = await req.json().catch(() => ({}));
  const name = FREELANCERS.find((f) => f.toLowerCase() === String(d.name || "").toLowerCase());
  if (!name) return json({ error: "Elige tu nombre / Pick your name" }, 400);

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
  const svc = new Map((await services()).map((s) => [s.id, s]));
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Cancun" });
  const items = [];
  for (const it of (Array.isArray(d.items) ? d.items : []).slice(0, 60)) {
    const s = svc.get(Number(it.service_id));
    const opt = s?.options.find((o) => o.minutes === Number(it.minutes));
    const date = String(it.date || "");
    if (!s || !opt || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) continue;
    const tip = Math.max(0, Math.min(100000, Math.round(Number(it.tip) || 0)));
    items.push({ date, service: s.name, minutes: opt.minutes, commission: opt.commission, tip });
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
