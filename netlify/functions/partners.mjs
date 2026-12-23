// Concierge partners: registration (/conciergereg/) and client referrals (/concierge/).
// POST {action:"register", company, name, email, whatsapp}
// POST {action:"refer", code, pin, partnerName, client:{name,email,whatsapp,people,date,time}}
import { getStore } from "@netlify/blobs";
import { createHash, randomInt } from "node:crypto";
import { send, esc, webhookSecret } from "../lib/telegram.mjs";
import { getChat } from "../lib/reputation.mjs";
import { gmail } from "./team.mjs";

export const cpstore = () => getStore("partners");
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
export const partnerPinHash = (code, pin) => createHash("sha256").update(`${webhookSecret()}|partner|${code}|${pin}`).digest("hex");
const clean = (v, n = 80) => String(v || "").replace(/[<>]/g, "").trim().slice(0, n);
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const validPhone = (p) => (p.replace(/\D/g, "").length >= 8);
export const partnerLabel = (p) => p.company ? `${p.company} (${p.name})` : p.name;

// Codes avoid look-alike characters (0/O, 1/I)
export async function newCode() {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (let i = 0; i < 20; i++) {
    const code = "AS-" + Array.from({ length: 4 }, () => A[randomInt(A.length)]).join("");
    if (!(await cpstore().get("code-" + code))) return code;
  }
  throw new Error("could not create code");
}
export const newPin = () => String(randomInt(1000, 10000));

async function limit(key, max) {
  const s = cpstore(); const k = `rate-${key}-${new Date().toISOString().slice(0, 13)}`;
  const n = Number((await s.get(k)) || 0);
  if (n >= max) return false;
  await s.set(k, String(n + 1)); return true;
}

async function register(d) {
  const p = { company: clean(d.company), name: clean(d.name), email: clean(d.email, 120).toLowerCase(), whatsapp: clean(d.whatsapp, 30) };
  if (!p.name) return json({ error: "Escribe tu nombre / Enter your name" }, 400);
  if (!validEmail(p.email)) return json({ error: "Escribe un correo válido / Enter a valid email" }, 400);
  if (!validPhone(p.whatsapp)) return json({ error: "Escribe tu número de WhatsApp / Enter your WhatsApp number" }, 400);
  if (!(await limit("reg", 15))) return json({ error: "Intenta más tarde / Please try later" }, 429);
  const id = Date.now().toString(36);
  Object.assign(p, { id, status: "pending", lang: d.lang === "en" ? "en" : "es", at: new Date().toISOString() });
  await cpstore().setJSON("p-" + id, p);
  const owner = await getChat("assistant");
  if (owner) await send(owner,
    `🤝 <b>New concierge registration</b>\n\n👤 ${esc(p.name)}${p.company ? `\n🏢 ${esc(p.company)}` : ""}\n📧 ${esc(p.email)}\n📱 ${esc(p.whatsapp)}\n\nApprove to create their code and PIN.`,
    { reply_markup: { inline_keyboard: [[{ text: "✅ Approve", callback_data: `cpok:${id}` }, { text: "❌ Decline", callback_data: `cpno:${id}` }]] } });
  return json({ ok: true });
}

async function refer(d) {
  const s = cpstore();
  const code = clean(d.code, 12).toUpperCase().replace(/^AS(?!-)/, "AS-");
  if (!(await limit("ref-" + code, 30))) return json({ error: "Demasiados intentos / Too many tries, wait an hour" }, 429);
  const id = await s.get("code-" + code);
  const p = id && (await s.get("p-" + id, { type: "json" }));
  if (!p || p.status !== "active" || p.pin !== partnerPinHash(code, String(d.pin || "").trim()))
    return json({ error: "Código o PIN incorrecto / Wrong code or PIN" }, 401);

  const c = d.client || {};
  const client = { name: clean(c.name), email: clean(c.email, 120).toLowerCase(), whatsapp: clean(c.whatsapp, 30), people: Math.max(1, Math.min(30, Number(c.people) || 1)), date: clean(c.date, 10), time: clean(c.time, 5) };
  if (!client.name) return json({ error: "Escribe el nombre del cliente / Enter the client's name" }, 400);
  if (client.email && !validEmail(client.email)) return json({ error: "Correo del cliente no válido / Client email not valid" }, 400);
  if (!validPhone(client.whatsapp)) return json({ error: "Escribe el WhatsApp del cliente / Enter the client's WhatsApp" }, 400);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(client.date) || !/^\d{2}:\d{2}$/.test(client.time)) return json({ error: "Elige fecha y hora / Pick a date and time" }, 400);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Cancun" });
  if (client.date < today) return json({ error: "La fecha ya pasó / That date has passed" }, 400);

  const rid = Date.now().toString(36);
  const ref = { id: rid, partner: p.id, code, partnerName: partnerLabel(p), client, status: "new", at: new Date().toISOString() };
  await s.setJSON("ref-" + rid, ref);
  p.referrals = (p.referrals || 0) + 1; await s.setJSON("p-" + p.id, p);

  const when = new Date(client.date + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const wa = client.whatsapp.replace(/\D/g, "");
  const owner = await getChat("assistant");
  if (owner) await send(owner,
    `🛎️ <b>New client from a concierge</b>\n\n🤝 ${esc(ref.partnerName)} · <code>${code}</code>\n\n👤 ${esc(client.name)}\n👥 ${client.people} ${client.people === 1 ? "person" : "people"}\n🗓️ ${when} at ${client.time}\n📱 ${esc(client.whatsapp)}${client.email ? `\n📧 ${esc(client.email)}` : ""}\n\nContact the client to confirm the treatment and booking.`,
    { reply_markup: { inline_keyboard: [[{ text: "💬 WhatsApp the client", url: `https://wa.me/${wa}` }]] } });
  await gmail(p.email, p.lang === "en" ? `Referral received · ${client.name}` : `Referido recibido · ${client.name}`,
    `${p.lang === "en" ? `Hi ${p.name},\n\nThank you! We received your client and will contact them to confirm.` : `Hola ${p.name},\n\n¡Gracias! Recibimos a tu cliente y lo contactaremos para confirmar.`}\n\n${client.name} · ${client.people} pax · ${client.date} ${client.time}\n\nThe Art Spa Tulum`);
  return json({ ok: true, id: rid });
}

export default async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const d = await req.json().catch(() => ({}));
  if (d.action === "register") return register(d);
  if (d.action === "refer") return refer(d);
  return json({ error: "unknown action" }, 400);
};
