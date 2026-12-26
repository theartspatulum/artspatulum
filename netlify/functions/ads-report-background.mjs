// Weekly Google Ads report → Telegram "Spa Email" group.
// Reads the last 8 days of Google Ads emails from the spa's Gmail (scheduled .csv reports,
// weekly results, promotions, alerts), asks Claude for a short plain-English summary, posts it.
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { send, esc, webhookSecret } from "../lib/telegram.mjs";
import { getChat } from "../lib/reputation.mjs";
import { lbstore } from "../lib/lostbookings.mjs";

const MODEL = "claude-sonnet-5-5";

const CONTEXT = `The Art Spa Tulum, day spa in La Veleta, Tulum. One active Search campaign "Spa Tulum", budget MX$288.41/day (~MX$8,700/month), Maximize clicks, Tulum + 20 mi.
Paused campaign "Our Spa is Simply Cool" must stay paused (flag any spend).
Baseline before Dec 23, 2026: 30 days ≈ 631 clicks, MX$8,662, avg CPC ≈ MX$13.73. Week Dec 15–21: 169 clicks, CPC MX$12.03.
Conversions added Dec 22–23: "WhatsApp Click" and "Book Click" (website), plus "Clicks to call" and "Conversation started". Plan: around Jan 6, 2027, once some WhatsApp/Book conversions appear, switch the campaign goal from phone calls to WhatsApp + Book clicks; later consider Maximize conversions.
Negative keywords already blocked: cheap, barato, baratos, pas cher, erotic, erotico, eroticos, tantric, tantrico, tantricos, happy ending, a domicilio, in home, nails, pedicure, manicure, wax, yoga, pilates, temazcal, dreams, secrets, catalonia, conrad, hilton, bahia principe, azulik, ana y jose, all inclusive, resort, hotel, day pass, jobs, empleo, trabajo, curso.
Credits: MX$4,000 (redeemed Dec 23; needs ≥1 website conversion before Jan 21, 2027). MX$7,000 "spend MX$7,000" credit (redeemed Oct 17, deadline Dec 16, was "Processing").
Prices (Dec 25, 2026): massages from MX$1,300; Reset Ritual MX$1,400; Couples Ritual MX$2,800. About 6 bookings a month cover the ad spend.`;

async function collectEmails() {
  const user = (process.env.GMAIL_USER || "").trim(), pass = (process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");
  const client = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user, pass }, logger: false });
  const out = [];
  await client.connect();
  try {
    const boxes = await client.list();
    const all = boxes.find((b) => b.specialUse === "\\All")?.path || "INBOX";
    const lock = await client.getMailboxLock(all);
    try {
      const since = new Date(Date.now() - 8 * 24 * 3600e3);
      const uids = (await client.search({ from: "google.com", since }, { uid: true })) || [];
      for (const uid of uids.slice(-40)) {
        const m = await client.fetchOne(String(uid), { source: true }, { uid: true });
        const p = await simpleParser(m.source);
        const subj = p.subject || "";
        if (!/ads|adwords|report|promotion|credit|conversion|campaign|results|billing|payment|disapprov|policy/i.test(subj + " " + (p.from?.text || ""))) continue;
        const csv = (p.attachments || []).filter((a) => /csv|text|spreadsheet/i.test(a.contentType || "") || /\.csv$/i.test(a.filename || ""))
          .map((a) => `--- attachment ${a.filename} ---\n` + a.content.toString("utf8").slice(0, 12000));
        out.push(`=== ${p.date?.toISOString().slice(0, 10)} · ${subj} (from ${p.from?.text || ""}) ===\n${String(p.text || "").replace(/\n{3,}/g, "\n\n").slice(0, 3000)}\n${csv.join("\n")}`);
      }
    } finally { lock.release(); }
  } finally { try { await client.logout(); } catch {} }
  return out;
}

async function lostBookingsWeek() {
  try {
    const s = lbstore(); const { blobs } = await s.list({ prefix: "c-" }); let n = 0, handled = 0;
    for (const b of blobs) { const x = await s.get(b.key, { type: "json" }); if (x && Date.now() - Date.parse(x.at) < 7 * 24 * 3600e3) { n++; if (x.status === "handled") handled++; } }
    return `Lost bookings (not paid in time) this week: ${n}, marked handled: ${handled}.`;
  } catch { return ""; }
}

async function summarize(emails, extra) {
  const system = `You write the weekly Google Ads report for Leon, owner of The Art Spa Tulum. He is a beginner: plain simple English, short sentences, no jargon. Use ONLY numbers found in the emails/CSVs below; if something isn't there, say "not available". Never invent figures.
Format for Telegram (plain text, emoji headers OK, max ~1800 characters):
📊 Spend, clicks, avg cost per click, impressions (vs previous week if available)
🎯 Results: WhatsApp Clicks, Book Clicks, calls/messages, cost per result
🚫 Up to 5 new wasted search terms not already in the negative list, with cost, ready to paste
⚠️ Anything unusual (cost jump, disapproved ad, billing problem, paused campaign spending)
🎁 Credits status
👉 This week's suggestion (one action)
If no scheduled .csv report is present, say so and explain: Google Ads → Campaigns → Download ⬇ (table toolbar) → Schedule → weekly Monday, .csv, to theartspatulum@gmail.com.

Account context:\n${CONTEXT}`;
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, max_tokens: 1500, system, messages: [{ role: "user", content: `${extra}\n\nGoogle emails from the last 8 days:\n\n${emails.join("\n\n").slice(0, 90000) || "(none found)"}` }] }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || "Claude error");
  return data.content?.map((c) => c.text || "").join("").trim();
}

export default async (req) => {
  const d = await req.json().catch(() => ({}));
  if (d.key !== webhookSecret()) return new Response("forbidden", { status: 403 });
  const chat = d.chat || (await getChat("email"));
  if (!chat) return new Response("no chat");
  try {
    const emails = await collectEmails();
    const text = await summarize(emails, await lostBookingsWeek());
    await send(chat, `📈 <b>Weekly Google Ads report</b>\n\n${esc(text).slice(0, 3900)}`);
  } catch (e) {
    await send(chat, `⚠️ Couldn't make the Google Ads report: ${esc(String(e.message || e)).slice(0, 200)}`);
  }
  return new Response("ok");
};
