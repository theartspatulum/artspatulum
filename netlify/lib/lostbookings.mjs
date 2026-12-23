// "Lost booking" rescue: when SimplyBook cancels a booking because the client didn't pay in time,
// it emails the spa. We read those emails from the spa's Gmail (IMAP, same app password as sending),
// email the client a short friendly note with our WhatsApp, and alert Leon on Telegram with a
// one-tap "WhatsApp the client" button (message already written).
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";
import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { send, esc } from "./telegram.mjs";
import { getChat } from "./reputation.mjs";

export const lbstore = () => getStore("lostbookings");
export const SPA_WA = "529841007119";
export const SPA_WA_PRETTY = "+52 984 100 7119";
const DEDUPE_HOURS = 12;

const creds = () => ({
  user: (process.env.GMAIL_USER || "").trim(),
  pass: (process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, ""),
});

// "Unfortunately the payment for NAME, +PHONE, EMAIL on the 18-12-2026 13:19 did not get paid ..."
export function parseLost(text) {
  const t = String(text || "").replace(/\s+/g, " ");
  const m = t.match(/payment for (.+?),\s*(\+?[\d][\d\s().-]{5,}\d)?\s*,?\s*([^\s,]+@[^\s,]+)?\s*on the (\d{2})-(\d{2})-(\d{4}) (\d{2}):(\d{2})/i);
  if (!m) return null;
  const name = m[1].trim().replace(/\s+/g, " ");
  const phone = (m[2] || "").replace(/[^\d+]/g, "");
  const email = (m[3] || "").replace(/[.;]+$/, "").toLowerCase();
  return { name, phone, email, date: `${m[4]}-${m[5]}-${m[6]}`, time: `${m[7]}:${m[8]}` };
}

const titleCase = (s) => s.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (c) => c.toUpperCase());
export const firstName = (name) => titleCase(String(name || "").trim().split(/\s+/)[0] || "");
export const isSpanish = (c) => /^\+?52/.test(c.phone || "") || /\.mx$/i.test(c.email || "");
export const clientKey = (c) => createHash("sha1").update((c.email || c.phone.replace(/\D/g, "") || c.name).toLowerCase()).digest("hex").slice(0, 12);

// Message Leon sends from WhatsApp (prefilled via the Telegram button)
export function waToClientText(c) {
  const n = firstName(c.name);
  return isSpanish(c)
    ? `¡Hola${n ? " " + n : ""}! Somos The Art Spa Tulum 🌿 Vimos que intentaste reservar con nosotros pero el pago no se completó y la reserva se canceló sola. ¿Te ayudamos a apartar tu lugar? 😊`
    : `Hi${n ? " " + n : ""}! This is The Art Spa Tulum 🌿 We saw you tried to book with us, but the payment didn't go through and the booking was cancelled automatically. Would you like us to help you reserve your spot? 😊`;
}

export function clientEmail(c) {
  const n = firstName(c.name);
  const es = isSpanish(c);
  const waText = es ? "¡Hola! Intenté reservar en línea y me gustaría ayuda con mi reserva." : "Hi! I tried to book online and would like help with my booking.";
  const wa = `https://wa.me/${SPA_WA}?text=${encodeURIComponent(waText)}`;
  const subject = es ? "Tu reserva en The Art Spa Tulum 🌿" : "Your booking at The Art Spa Tulum 🌿";
  const lines = es
    ? [`Hola${n ? " " + n : ""},`,
       "Vimos que intentaste reservar con nosotros, pero el pago no se completó y la reserva se canceló automáticamente.",
       "¡No te preocupes! Escríbenos por WhatsApp y con gusto te ayudamos a reservar:",
       "Si ya completaste tu reserva, ignora este mensaje.",
       "¡Nos vemos pronto!", "Abierto todos los días 10:00–20:00 · La Veleta, Tulum", "Escríbenos por WhatsApp"]
    : [`Hi${n ? " " + n : ""},`,
       "We noticed you tried to book with us, but the payment didn't go through, so the reservation was cancelled automatically.",
       "No worries! Just message us on WhatsApp and we'll happily help you book:",
       "If you've already completed your booking, please ignore this message.",
       "See you soon!", "Open daily 10:00–20:00 · La Veleta, Tulum", "WhatsApp us"];
  const [hi, p1, p2, p3, bye, foot, btn] = lines;
  const text = `${hi}\n\n${p1}\n\n${p2}\n${SPA_WA_PRETTY}\n${wa}\n\n${p3}\n\n${bye}\nThe Art Spa Tulum\n${foot}\nwww.theartspatulum.mx`;
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#f4f1ea">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ea;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;padding:32px 28px;font-family:Georgia,'Times New Roman',serif;color:#2f2b25">
<tr><td style="font-size:13px;letter-spacing:3px;text-transform:uppercase;color:#7a7350;padding-bottom:18px">The Art Spa Tulum</td></tr>
<tr><td style="font-size:17px;line-height:1.6">
<p style="margin:0 0 14px">${esc(hi)}</p>
<p style="margin:0 0 14px">${esc(p1)}</p>
<p style="margin:0 0 22px">${esc(p2)}</p>
<p style="margin:0 0 22px;text-align:center"><a href="${wa}" style="display:inline-block;background:#25D366;color:#ffffff;text-decoration:none;font-family:Arial,sans-serif;font-weight:bold;font-size:16px;padding:14px 26px;border-radius:30px">💬 ${esc(btn)} · ${SPA_WA_PRETTY}</a></p>
<p style="margin:0 0 14px;font-size:14px;color:#7a7350">${esc(p3)}</p>
<p style="margin:18px 0 0">${esc(bye)}<br>The Art Spa Tulum</p>
</td></tr>
<tr><td style="padding-top:22px;border-top:1px solid #eee5d3;margin-top:22px;font-family:Arial,sans-serif;font-size:12px;color:#9a9378">${esc(foot)} · <a href="https://www.theartspatulum.mx${es ? "/es/" : "/"}" style="color:#7a7350">theartspatulum.mx</a></td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

async function sendClientEmail(c) {
  const { user, pass } = creds();
  if (!c.email || !user || !pass) return false;
  try {
    const m = clientEmail(c);
    const tr = nodemailer.createTransport({ service: "gmail", auth: { user, pass } });
    await tr.sendMail({ from: `"The Art Spa Tulum" <${user}>`, to: c.email, replyTo: user, subject: m.subject, text: m.text, html: m.html });
    return true;
  } catch (e) { console.log("lost-booking mail error", e.message); return false; }
}

export function alertKeyboard(c, key, done = false) {
  const rows = [];
  if (c.phone) rows.push([{ text: `💬 WhatsApp ${firstName(c.name) || "client"}`, url: `https://wa.me/${c.phone.replace(/\D/g, "")}?text=${encodeURIComponent(waToClientText(c))}` }]);
  rows.push([done ? { text: "☑️ Handled", callback_data: "tmx:x" } : { text: "✅ Mark handled", callback_data: `lbok:${key}` }]);
  return { inline_keyboard: rows };
}

export const alertText = (c, mailed, test = false) =>
  `${test ? "🧪 <b>TEST</b> — " : ""}⚠️ <b>Lost booking</b> (not paid in time)\n\n` +
  `👤 <b>${esc(c.name)}</b>\n` +
  (c.phone ? `📞 ${esc(c.phone)}\n` : "") +
  (c.email ? `✉️ ${esc(c.email)}\n` : "") +
  `🕒 Tried to book ${esc(c.date)} at ${esc(c.time)}\n\n` +
  (c.email ? (mailed ? "📧 Friendly email with our WhatsApp sent to the client." : "⚠️ Email to the client was not sent.") : "No email address — WhatsApp only.") +
  (c.phone ? "\n👇 Tap to WhatsApp them (message already written, just press send)." : "");

export async function handleLost(c, { test = false } = {}) {
  const s = lbstore();
  const key = clientKey(c);
  const prev = test ? null : await s.get("c-" + key, { type: "json" });
  if (prev && Date.now() - Date.parse(prev.at) < DEDUPE_HOURS * 3600e3) {
    prev.tries = (prev.tries || 1) + 1; await s.setJSON("c-" + key, prev);
    return "duplicate";
  }
  const chat = await getChat("assistant");
  const mailed = test ? await sendClientEmail({ ...c, email: creds().user }) : await sendClientEmail(c);
  if (chat) await send(chat, alertText(c, mailed, test), { reply_markup: alertKeyboard(c, key) });
  if (!test) await s.setJSON("c-" + key, { ...c, at: new Date().toISOString(), tries: 1, mailed, status: "new" });
  return mailed ? "alerted+emailed" : "alerted";
}

// Read new SimplyBook "booking got cancelled" emails and handle each once.
export async function checkLostBookings() {
  const s = lbstore();
  const { user, pass } = creds();
  const log = async (o) => { try { await s.setJSON("last-run", { at: new Date().toISOString(), ...o }); } catch {} };
  if (!user || !pass) { await log({ error: "GMAIL_USER / GMAIL_APP_PASSWORD missing" }); return; }
  if ((await s.get("off")) === "1") { await log({ note: "switched off (/loston to resume)" }); return; }
  const client = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user, pass }, logger: false });
  let handled = 0;
  try {
    await client.connect();
    const boxes = await client.list();
    const all = boxes.find((b) => b.specialUse === "\\All")?.path || "INBOX";
    const lock = await client.getMailboxLock(all);
    try {
      const state = (await s.get("state", { type: "json" })) || {};
      const validity = String(client.mailbox.uidValidity);
      const since = new Date(Date.now() - 2 * 24 * 3600e3);
      const uids = (await client.search({ from: "simplybook.me", subject: "got cancelled", since }, { uid: true })) || [];
      const max = uids.length ? Math.max(...uids) : 0;
      if (state.validity !== validity || !state.lastUid) {
        // First run: remember where we are; don't email clients from old messages.
        await s.setJSON("state", { validity, lastUid: max || 1 });
        await log({ note: `started watching (${uids.length} older message(s) skipped)` });
        return;
      }
      const fresh = uids.filter((u) => u > state.lastUid).sort((a, b) => a - b);
      let last = state.lastUid;
      for (const uid of fresh) {
        const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
        const parsed = await simpleParser(msg.source);
        const c = parseLost(parsed.text || parsed.html || "");
        if (c) { const r = await handleLost(c); if (r !== "duplicate") handled++; }
        last = uid;
        await s.setJSON("state", { validity, lastUid: last });
      }
      await log({ checked: uids.length, new: fresh.length, handled });
    } finally { lock.release(); }
  } catch (e) {
    await log({ error: String(e.message || e).slice(0, 200) });
  } finally {
    try { await client.logout(); } catch {}
  }
}
