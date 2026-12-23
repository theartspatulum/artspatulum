// Receives messages and button taps from Telegram.
import { send, tg, esc, webhookSecret, hasTelegram } from "../lib/telegram.mjs";
import { store, getChat, getChannels, setChannel, GROUP_KINDS, fetchPlace, proposeReply, finalCopy, draftReply, keyboard } from "../lib/reputation.mjs";
import { resetConversation, cstore } from "../lib/concierge.mjs";
const cstoreDel = (k) => cstore().delete(k);
import { reportText, getFixed, setFixed, deleteExpense, updateExpense, savedText, savedKeyboard, categoryKeyboard, CATEGORIES, money as emoney, tulumDate as etoday } from "../lib/expenses.mjs";

async function runBook(req, payload) {
  const base = process.env.URL || new URL(req.url).origin;
  await fetch(base + "/.netlify/functions/book-background", { method: "POST", body: JSON.stringify({ ...payload, key: webhookSecret() }) });
}
async function runExpense(req, payload) {
  const base = process.env.URL || new URL(req.url).origin;
  await fetch(base + "/.netlify/functions/expense-background", { method: "POST", body: JSON.stringify({ ...payload, key: webhookSecret() }) });
}
import { pstore, computeDay, dayText, dayKeyboard, tulumDate, owed, isRebeca, money, REBECA_WEEKLY_BASE, FREELANCERS } from "../lib/payroll.mjs";
import { cpstore, newCode, newPin, partnerPinHash, partnerLabel } from "./partners.mjs";
import { lbstore, handleLost, alertKeyboard, checkLostBookings } from "../lib/lostbookings.mjs";
import { pinHash, TEAM, gmail, mailCheck, totalsText, subText, subKeyboard, recalc, itemLines, STATUS, postReport, refreshReport } from "./team.mjs";

// Hand work to the background concierge (it may take up to ~30 seconds).
async function runConcierge(req, payload) {
  const base = process.env.URL || new URL(req.url).origin;
  await fetch(base + "/.netlify/functions/concierge-background", { method: "POST", body: JSON.stringify({ ...payload, key: webhookSecret() }) });
}

export default async (req) => {
  if (!hasTelegram()) return new Response("no token");
  if (req.headers.get("x-telegram-bot-api-secret-token") !== webhookSecret()) return new Response("forbidden", { status: 403 });
  const update = await req.json().catch(() => ({}));
  const s = store();
  const owner = await getChat();
  const channels = await getChannels();
  const allowed = new Set([owner, ...Object.values(channels)].filter(Boolean).map(String));

  try {
    // Button taps
    if (update.callback_query) {
      const q = update.callback_query;
      const chat = String(q.message.chat.id);
      await tg("answerCallbackQuery", { callback_query_id: q.id });
      if (owner && !allowed.has(chat)) return new Response("ok");
      const [action, key] = q.data.split(":");
      if (["exk", "exd", "exc"].includes(action)) {
        const [, month, id, ci] = q.data.split(":");
        if (action === "exk") await send(chat, `Pick a category for #${id}:`, { reply_markup: categoryKeyboard(month, id) });
        else if (action === "exd") { await deleteExpense(month, id); await send(chat, `🗑️ Expense #${id} deleted.`); }
        else { const it = await updateExpense(month, id, { category: CATEGORIES[Number(ci)] }); if (it) await send(chat, savedText(month, it), { reply_markup: savedKeyboard(month, id) }); }
        return new Response("ok");
      }
      if (action === "bkok") { await send(chat, "⏳ Booking…"); await runBook(req, { step: "confirm", id: key, chat }); return new Response("ok"); }
      if (action === "mgok") { await send(chat, "⏳ Updating SimplyBook…"); await runBook(req, { step: "manage-confirm", id: key, chat }); return new Response("ok"); }
      if (action === "mgno") { await cstoreDel("mgreq-" + key); await send(chat, "👍 Kept as is, nothing changed."); return new Response("ok"); }
      if (action === "bkno") { await cstoreDel("bkreq-" + key); await send(chat, "👍 Cancelled, nothing was booked."); return new Response("ok"); }
      if (action === "tmno") { await send(chat, "👍 Nothing changed."); return new Response("ok"); }
      if (action === "tmpa" || action === "tmpy") {
        const ps = pstore(); const subs = [];
        const { blobs } = await ps.list({ prefix: "sub-" });
        for (const b of blobs) { const x = await ps.get(b.key, { type: "json" }); if (x && x.name === key && !["paid", "cancelled"].includes(x.status)) subs.push(x); }
        const tot = subs.reduce((t, x) => t + x.total, 0);
        if (!subs.length) { await send(chat, `Nothing unpaid for ${esc(key)}.`); return new Response("ok"); }
        if (action === "tmpa") {
          await send(chat, `Mark <b>${subs.length}</b> report(s) for <b>${esc(key)}</b> as paid, total <b>${money(tot)}</b>?${subs[0].email ? " They'll get one email." : ""}`, { reply_markup: { inline_keyboard: [[{ text: "Yes, mark paid", callback_data: `tmpy:${key}` }, { text: "No", callback_data: "tmno:x" }]] } });
          return new Response("ok");
        }
        const now = new Date().toISOString();
        for (const x of subs) { x.status = "paid"; x.paid_at = now; await ps.setJSON("sub-" + x.id, x); await refreshReport(x); }
        let mailed = "";
        const email = subs.find((x) => x.email)?.email;
        if (email) {
          const items = subs.flatMap((x) => x.items).sort((a, b) => a.date.localeCompare(b.date));
          const list = items.map((i, n) => `${n + 1}. ${i.date} · ${i.service} · ${i.minutes} min · ${money(i.commission)}${i.tip ? " + tip " + money(i.tip) : ""}`).join("\n");
          const c = subs.reduce((t, x) => t + x.commissions, 0), tp = subs.reduce((t, x) => t + x.tips, 0), sl = subs.reduce((t, x) => t + (x.salary || 0), 0);
          const ok = await gmail(email, `Pago realizado 💸 · ${money(tot)}`, `Hola ${key},\n\nTu pago fue realizado. ¡Gracias por tu trabajo!\n(Your payment has been made. Thank you for your work!)\n\n${list}${totalsText({ salary: sl, commissions: c, tips: tp, total: tot })}\n\nThe Art Spa Tulum`);
          mailed = ok ? `\n📧 Email sent to ${esc(email)}` : "\n⚠️ Email not sent (try /emailtest)";
        }
        await send(chat, `💸 <b>${esc(key)}</b> marked paid: ${subs.length} report(s), <b>${money(tot)}</b>${mailed}`);
        return new Response("ok");
      }
      if (action === "cpok" || action === "cpno") {
        const cs = cpstore(); const p = await cs.get("p-" + key, { type: "json" });
        if (!p) { await send(chat, "That registration isn't saved anymore."); return new Response("ok"); }
        if (p.status !== "pending") { await send(chat, `Already ${p.status}: ${esc(partnerLabel(p))}${p.code ? " · " + p.code : ""}`); return new Response("ok"); }
        if (action === "cpno") {
          p.status = "declined"; await cs.setJSON("p-" + key, p);
          await tg("editMessageReplyMarkup", { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: [[{ text: "✖️ Declined", callback_data: "tmx:x" }]] } });
          return new Response("ok");
        }
        const code = await newCode(), pin = newPin();
        Object.assign(p, { status: "active", code, pin: partnerPinHash(code, pin), approved_at: new Date().toISOString() });
        await cs.setJSON("p-" + key, p); await cs.set("code-" + code, key);
        await tg("editMessageReplyMarkup", { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: [[{ text: `☑️ Approved · ${code}`, callback_data: "tmx:x" }]] } });
        const en = p.lang === "en";
        const ok = await gmail(p.email, en ? "Your concierge access · The Art Spa Tulum" : "Tu acceso de concierge · The Art Spa Tulum",
          (en ? `Hi ${p.name},\n\nWelcome! Your concierge account is approved.\n\nCode: ${code}\nPIN: ${pin}\n\nSend us clients here: https://www.theartspatulum.mx/concierge/\nKeep your PIN private.`
              : `Hola ${p.name},\n\n¡Bienvenido! Tu cuenta de concierge fue aprobada.\n\nCódigo: ${code}\nPIN: ${pin}\n\nEnvíanos clientes aquí: https://www.theartspatulum.mx/concierge/\nNo compartas tu PIN.`) + "\n\nThe Art Spa Tulum");
        await send(chat, `✅ <b>${esc(partnerLabel(p))}</b> approved\n\nCode: <code>${code}</code>\nPIN: <code>${pin}</code>\n\n${ok ? `📧 Code and PIN emailed to ${esc(p.email)}` : `⚠️ Email not sent. Send them the code, PIN and link yourself: theartspatulum.mx/concierge/`}\n📱 ${esc(p.whatsapp)}\n\n<i>The PIN is shown only now. Lost it? /partnerpin ${code}</i>`);
        return new Response("ok");
      }
      if (action === "lbok") {
        const ls = lbstore(); const c = await ls.get("c-" + key, { type: "json" });
        if (c) { c.status = "handled"; c.handled_at = new Date().toISOString(); await ls.setJSON("c-" + key, c); }
        await tg("editMessageReplyMarkup", { chat_id: chat, message_id: q.message.message_id, reply_markup: alertKeyboard(c || { name: "", phone: "" }, key, true) });
        return new Response("ok");
      }
      if (action === "tmx") return new Response("ok");   // already-done button: nothing to do
      if (["tmok", "tmpd", "tmpe", "tmed", "tmcx", "tmcy", "tmcn"].includes(action)) {
        const ps = pstore(); const sub = await ps.get("sub-" + key, { type: "json" });
        if (!sub) { await send(chat, "That submission isn't saved anymore."); return new Response("ok"); }
        const mid = q.message.message_id;
        if (!(sub.msgs || []).some((m) => m.mid === mid)) sub.msgs = [...(sub.msgs || []), { chat, mid }].slice(-12);
        const show = (extra = "", markup = subKeyboard(sub)) =>
          tg("editMessageText", { chat_id: chat, message_id: mid, text: subText(sub) + extra, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: markup });
        if (action === "tmcx") {   // ask "are you sure?" on the same message
          await tg("editMessageReplyMarkup", { chat_id: chat, message_id: mid, reply_markup: { inline_keyboard: [[{ text: "❌ Yes, cancel it", callback_data: `tmcy:${key}` }, { text: "↩️ No, keep it", callback_data: `tmcn:${key}` }]] } });
          return new Response("ok");
        }
        if (action === "tmcn") { await ps.setJSON("sub-" + key, sub); await show(); return new Response("ok"); }
        if (action === "tmed") {   // Edit reopens the report: buttons become active again
          if (["approved", "paid", "cancelled"].includes(sub.status)) { sub.status = "pending"; sub.reopened_at = new Date().toISOString(); }
          await ps.setJSON("sub-" + key, sub);
          await ps.set("tm-edit", key);
          await show("\n\n✏️ <i>Editing… instructions below</i>");
          await refreshReport(sub, mid);
          await send(chat, `✏️ <b>Editing ${esc(sub.name)}'s report.</b> Send one change per message:\n<b>2 600</b> – line 2 commission $600\n<b>2 tip 150</b> – line 2 tip $150\n<b>2 date 12/12</b> – change line 2 date\n<b>del 2</b> – remove line 2\n<b>add 12/12 Deep Tissue 90 700 100</b> – add a line (date, service, minutes, commission, tip)\n<b>salary 2000</b> – change the salary (Rebeca)\n<b>done</b> – finish`);
          return new Response("ok");
        }
        sub.status = { tmok: "approved", tmpd: "paid", tmpe: "pending", tmcy: "cancelled" }[action]; sub[sub.status + "_at"] = new Date().toISOString();
        await ps.setJSON("sub-" + key, sub);
        let mailed = "";
        if (sub.email && ["approved", "paid", "cancelled"].includes(sub.status)) {
          const sum = totalsText(sub) + `\n\nRef #${sub.id}`;
          const edited = sub.edited ? "Nota: Leon ajustó tu reporte; este es el reporte final.\n(Note: your report was adjusted; this is the final version.)\n\n" : "";
          const msg = {
            approved: [`Reporte aprobado ✅ · ${money(sub.total)}`, `Hola ${sub.name},\n\nTu reporte de servicios fue aprobado y está listo para pago.\n(Your service report was approved and is ready to be paid.)\n\n${edited}`],
            paid: [`Pago realizado 💸 · ${money(sub.total)}`, `Hola ${sub.name},\n\nTu pago fue realizado. ¡Gracias por tu trabajo!\n(Your payment has been made. Thank you for your work!)\n\n${edited}`],
            cancelled: [`Reporte cancelado ❌`, `Hola ${sub.name},\n\nTu reporte de servicios fue cancelado y no se pagará. Si crees que es un error, habla con Leon o envía un nuevo reporte.\n(Your service report was cancelled and won't be paid. If you think this is a mistake, talk to Leon or submit a new report.)\n\n`],
          }[sub.status];
          const ok = await gmail(sub.email, msg[0], msg[1] + itemLines(sub).join("\n") + sum + "\n\nThe Art Spa Tulum");
          mailed = ok ? `\n📧 Email sent to ${esc(sub.email)}` : "\n⚠️ Email not sent (try /emailtest)";
        }
        await show(mailed);
        await refreshReport(sub, mid);
        return new Response("ok");
      }
      if (["pyok", "pyed", "flpaid"].includes(action)) {
        const ps = pstore();
        if (action === "flpaid") { await ps.set("fl-paid-through", key); await send(chat, `✅ Freelancers marked as paid through ${key}.`); return new Response("ok"); }
        const day = await ps.get("day-" + key, { type: "json" });
        if (!day) { await send(chat, "That day isn't saved anymore. Send /payroll " + key); return new Response("ok"); }
        if (action === "pyok") { day.status = "approved"; await ps.setJSON("day-" + key, day); await send(chat, `✅ Payroll ${key} approved and saved.`); }
        else { await s.set("py-edit", key); await send(chat, `✏️ Editing ${key}. Send one change per message:\n<b>3 600</b> – set line 3 to $600\n<b>3 Rosi</b> – line 3 was done by Rosi\n<b>del 3</b> – remove line 3\n<b>add Rosi 500 Deep Tissue</b> – add a line\n<b>done</b> – finish`); }
        return new Response("ok");
      }
      if (action === "cxok" || action === "cxno") {
        await send(chat, action === "cxok" ? "✅ Got it, I'll tell the guest." : "❌ Got it, I'll offer the guest other times.");
        await runConcierge(req, { pending: key, approved: action === "cxok", channel: "telegram", chat });
        return new Response("ok");
      }
      const rec = await s.get(key, { type: "json" });
      if (!rec) { await send(chat, "I couldn't find that review anymore."); return new Response("ok"); }
      if (action === "ok") {
        rec.state = "approved"; await s.setJSON(key, rec);
        await finalCopy(chat, rec);
      } else if (action === "ed") {
        await s.set("awaiting-edit", key);
        await send(chat, `✏️ Three ways to edit:\n• Send your own reply text, and I'll use it exactly.\n• Send <b>/change</b> + what to change (e.g. <i>/change shorter and mention the sauna</i>).\n• Send <b>/facts</b> + what really happened (e.g. <i>/facts she arrived 40 minutes late and we still gave the full massage</i>) for a firm, factual reply.`);
      } else if (["re", "tw", "tf", "ts"].includes(action)) {
        const notes = { re: "Write a different version from before.", tw: "Tone: WARM.", tf: "Tone: FIRM." + (rec.facts ? " Facts from the owner: " + rec.facts : " No facts given yet; stay factual and general."), ts: "Tone: SHORT." };
        const labels = { re: "🔄 New version", tw: "💛 Warmer version", tf: "🛡️ Firm version", ts: "✂️ Shorter version" };
        rec.draft = await draftReply(rec, notes[action]); await s.setJSON(key, rec);
        const tip = action === "tf" && !rec.facts ? "\n\n<i>Tip: tap ✏️ Edit and send</i> <b>/facts</b> <i>followed by what really happened, and I'll use it in the firm reply.</i>" : "";
        await send(chat, `${labels[action]}:\n${esc(rec.draft)}${tip}`, { reply_markup: keyboard(key) });
      }
      return new Response("ok");
    }

    const msg = update.message;
    // A group that becomes a "supergroup" gets a new id: keep its /setgroup role.
    if (msg?.migrate_to_chat_id) {
      for (const k of GROUP_KINDS) if (channels[k] === String(msg.chat.id)) await setChannel(k, String(msg.migrate_to_chat_id));
      return new Response("ok");
    }
    if (msg && msg.photo && allowed.has(String(msg.chat.id))) {
      // A photo = a receipt to record as an expense (caption optional)
      const best = msg.photo[msg.photo.length - 1];
      await send(String(msg.chat.id), "📸 Reading the receipt…");
      await runExpense(req, { chat: String(msg.chat.id), fileId: best.file_id, text: msg.caption || "" });
      return new Response("ok");
    }
    if (!msg || !msg.text) return new Response("ok");
    const chat = String(msg.chat.id);
    const text = msg.text.trim().replace(/^(\/\w+)@\w+/, "$1");   // "/expense@MyBot" in groups -> "/expense"
    const fromOwner = owner && String(msg.from?.id) === String(owner);

    // ---- Groups: /setgroup payroll | expenses | assistant (typed by Leon inside the group) ----
    if (text.startsWith("/setgroup") || text.startsWith("/ungroup")) {
      if (!fromOwner) return new Response("ok");
      const kind = (text.split(/\s+/)[1] || "").toLowerCase();
      if (!GROUP_KINDS.includes(kind)) { await send(chat, `Which one? <b>/setgroup payroll</b>, <b>/setgroup expenses</b>, <b>/setgroup assistant</b> or <b>/setgroup email</b>`); return new Response("ok"); }
      if (text.startsWith("/ungroup")) { await setChannel(kind, null); await send(chat, `↩️ ${kind} messages go back to your private chat.`); return new Response("ok"); }
      if (chat === String(owner)) { await send(chat, "Type this inside the group, not in our private chat."); return new Response("ok"); }
      await setChannel(kind, chat);
      const what = { payroll: "therapist service reports, approvals and payments, /unpaid, /payouts, daily payroll", expenses: "expenses and receipts (/expense, photos), expense reports", assistant: "Google review replies, concierge partners and referrals, guest concierge", email: "lost-booking alerts (client didn't pay) and the weekly Google Ads report (Mondays) — ask anytime with /adsreport" }[kind];
      await send(chat, `✅ This group is now <b>Spa ${kind[0].toUpperCase() + kind.slice(1)}</b>.
I'll post here: ${what}.

Tip: make me an <b>admin</b> of this group so I can read normal messages too (needed for editing reports and typing expenses without a /command).`);
      return new Response("ok");
    }
    if (text.startsWith("/groups")) {
      if (!fromOwner) return new Response("ok");
      const lines = GROUP_KINDS.map((k) => `${channels[k] ? "✅" : "▫️"} <b>${k}</b>: ${channels[k] ? "group set" : "private chat (not set)"}`);
      await send(chat, `👥 <b>Where messages go</b>
${lines.join("\n")}

Set up: add me to a group, then type <b>/setgroup payroll</b> (or expenses / assistant / email) in it.
Undo: <b>/ungroup payroll</b>`);
      return new Response("ok");
    }

    if (text.startsWith("/start")) {
      if (!owner) {
        await s.set("chat", chat);
        await send(chat, `👋 Hi! I'm your <b>Art Spa Assistant</b>.\nThis chat is now connected. I'll send Google review replies here for your approval.\n\nCommands:\n/test – try it with your latest review\n/reply – paste any review to get a reply draft\n/status – current Google rating`);
      } else if (chat === String(owner)) {
        await send(chat, "✅ You're already connected. Send /test or /status.");
      } else {
        await send(chat, "This assistant is private.");
      }
      return new Response("ok");
    }
    if (!owner || !allowed.has(chat)) return new Response("ok");

    // ---- Team report editing ----
    const tmEdit = await pstore().get("tm-edit");
    if (tmEdit && !text.startsWith("/")) {
      const ps = pstore(); const sub = await ps.get("sub-" + tmEdit, { type: "json" });
      if (!sub) { await ps.delete("tm-edit"); return new Response("ok"); }
      if (/^done$/i.test(text)) { await ps.delete("tm-edit"); await refreshReport(sub); await postReport(chat, sub); return new Response("ok"); }
      const year = new Date().getFullYear();
      const toDate = (x) => { if (/^\d{4}-\d{2}-\d{2}$/.test(x)) return x; const m = x.match(/^(\d{1,2})[/.-](\d{1,2})$/); return m ? `${year}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null; };
      let m, ok = true;
      if ((m = text.match(/^salary\s+(\d+)$/i))) sub.salary = Number(m[1]);
      else if ((m = text.match(/^del(?:ete)?\s+(\d+)$/i))) ok = !!sub.items.splice(Number(m[1]) - 1, 1).length;
      else if ((m = text.match(/^add\s+(\S+)\s+(.+?)\s+(\d+)\s+(\d+)(?:\s+(\d+))?$/i)) && toDate(m[1])) sub.items.push({ date: toDate(m[1]), service: m[2], minutes: Number(m[3]), commission: Number(m[4]), tip: Number(m[5] || 0), note: "added by Leon" });
      else if ((m = text.match(/^(\d+)\s+tip\s+(\d+)$/i))) { const l = sub.items[Number(m[1]) - 1]; if (l) l.tip = Number(m[2]); else ok = false; }
      else if ((m = text.match(/^(\d+)\s+date\s+(\S+)$/i))) { const l = sub.items[Number(m[1]) - 1]; const dt = toDate(m[2]); if (l && dt) l.date = dt; else ok = false; }
      else if ((m = text.match(/^(\d+)\s+(\d+)$/))) { const l = sub.items[Number(m[1]) - 1]; if (l) l.commission = Number(m[2]); else ok = false; }
      else ok = false;
      if (!ok) { await send(chat, "I didn't get that. Examples: <b>2 600</b>, <b>2 tip 150</b>, <b>2 date 12/12</b>, <b>del 2</b>, <b>add 12/12 Deep Tissue 90 700 100</b>, <b>done</b>"); return new Response("ok"); }
      sub.edited = true; recalc(sub); await ps.setJSON("sub-" + tmEdit, sub);
      await send(chat, subText(sub) + "\n\n<i>Keep editing, or send</i> <b>done</b>");
      return new Response("ok");
    }

    // ---- Payroll ----
    const editing = await s.get("py-edit");
    if (editing && !text.startsWith("/")) {
      const ps = pstore(); const day = await ps.get("day-" + editing, { type: "json" });
      if (/^done$/i.test(text)) { await s.delete("py-edit"); await send(chat, dayText(editing, day.lines, day.tips), { reply_markup: dayKeyboard(editing) }); return new Response("ok"); }
      let m;
      if ((m = text.match(/^del(?:ete)?\s+(\d+)$/i))) day.lines.splice(Number(m[1]) - 1, 1);
      else if ((m = text.match(/^add\s+(\S+)\s+(\d+)\s*(.*)$/i))) day.lines.push({ time: "", service: m[3] || "Manual", mins: 0, therapist: m[1], amount: Number(m[2]), note: "added by Leon" });
      else if ((m = text.match(/^(\d+)\s+(\d+)$/))) { const l = day.lines[Number(m[1]) - 1]; if (l) { l.amount = Number(m[2]); l.note = "edited"; } }
      else if ((m = text.match(/^(\d+)\s+([A-Za-zÁÉÍÓÚáéíóúñÑ]+)$/))) { const l = day.lines[Number(m[1]) - 1]; if (l) { l.therapist = m[2]; l.note = "therapist changed — check amount"; } }
      else { await send(chat, "I didn't get that. Examples: <b>3 600</b>, <b>3 Rosi</b>, <b>del 3</b>, <b>add Rosi 500 Deep Tissue</b>, <b>done</b>"); return new Response("ok"); }
      await ps.setJSON("day-" + editing, day);
      await send(chat, dayText(editing, day.lines, day.tips) + "\n\n<i>Keep editing, or send</i> <b>done</b>");
      return new Response("ok");
    }
    if (text === "/payroll pause" || text === "/payroll resume") {
      await pstore().set("paused", text.endsWith("resume") ? "no" : "yes");
      await send(chat, text.endsWith("resume") ? "▶️ Commission reports are back on (every evening 8:30 PM)." : "⏸️ Commission reports paused. Send /payroll resume when you're ready.");
      return new Response("ok");
    }
    if (text.startsWith("/payroll")) {
      const date = (text.match(/\d{4}-\d{2}-\d{2}/) || [tulumDate()])[0];
      const ps = pstore(); const prev = (await ps.get("day-" + date, { type: "json" })) || {};
      try {
        const lines = await computeDay(date);
        const day = { date, lines, tips: prev.tips || [], status: "pending" };
        await ps.setJSON("day-" + date, day);
        await send(chat, dayText(date, lines, day.tips), { reply_markup: dayKeyboard(date) });
      } catch (e) { await send(chat, "⚠️ Couldn't read SimplyBook bookings: " + String(e.message).slice(0, 200)); }
      return new Response("ok");
    }
    if (text === "/sbcheck") { await send(chat, "🔬 Checking SimplyBook…"); await runBook(req, { step: "sbcheck", chat }); return new Response("ok"); }
    if (text.startsWith("/cancel") || text.startsWith("/move") || text.startsWith("/assign")) {
      const mode = text.startsWith("/cancel") ? "cancel" : "move";
      const rest = (text.startsWith("/assign") ? "change therapist: " : "") + text.replace(/^\/(cancel|move|assign)\s*/i, "");
      if (!rest || rest === "change therapist: ") { await send(chat, text.startsWith("/assign") ? "Which booking and which therapist? <b>/assign Vic Tore tomorrow 5pm to Rosi</b>" : mode === "cancel" ? "Which booking? <b>/cancel Vic Tore tomorrow 5pm</b> (name or WhatsApp number + date/time, or the booking code). I'll show it and ask before cancelling." : "Which booking and the new time? <b>/move Vic Tore tomorrow 5pm to Friday 3pm</b>. I'll check the new time is free and ask before moving."); return new Response("ok"); }
      await send(chat, "🔎 Looking it up in SimplyBook…");
      await runBook(req, { step: mode, text: rest, chat });
      return new Response("ok");
    }
    if (text.startsWith("/book")) {
      const rest = text.replace(/^\/book\s*/i, "");
      if (!rest) { await send(chat, "Tell me the booking in your own words:\n<b>/book Maria Lopez, maria@gmail.com, +1 305 433 3445, Reset Aroma 60, tomorrow 3pm</b>\nReturning guest? Just the name or WhatsApp number is enough:\n<b>/book +52 984 123 4567, Reset Aroma 60, viernes 11am, con Rebeca</b>\nNew guests need first + last name, email and WhatsApp number with country code. I\'ll check SimplyBook and ask you to confirm before booking."); return new Response("ok"); }
      await send(chat, "🔎 Checking SimplyBook…");
      await runBook(req, { step: "prepare", text: rest, chat });
      return new Response("ok");
    }
    if (text.startsWith("/adsreport")) {
      const base = process.env.URL || new URL(req.url).origin;
      await send(chat, "📈 Making the Google Ads report from your Gmail… (about a minute)");
      await fetch(base + "/.netlify/functions/ads-report-background", { method: "POST", body: JSON.stringify({ key: webhookSecret(), chat }) });
      return new Response("ok");
    }
    if (text.startsWith("/losttest")) {
      const r = await handleLost({ name: "Test Client", phone: "+529841007119", email: "", date: "test", time: "now" }, { test: true });
      await send(chat, `🧪 Test done (${r}). The sample client email went to the spa's own Gmail so you can see how it looks.`);
      return new Response("ok");
    }
    if (text.startsWith("/lostoff") || text.startsWith("/loston")) {
      const off = text.startsWith("/lostoff");
      await lbstore().set("off", off ? "1" : "0");
      await send(chat, off ? "⏸ Lost-booking rescue paused: no client emails, no alerts. Resume: /loston" : "▶️ Lost-booking rescue is on. I check every 2 minutes.");
      return new Response("ok");
    }
    if (text.startsWith("/lost")) {
      const ls = lbstore();
      const last = await ls.get("last-run", { type: "json" });
      const off = (await ls.get("off")) === "1";
      const { blobs } = await ls.list({ prefix: "c-" }); const all = [];
      for (const b of blobs) { const x = await ls.get(b.key, { type: "json" }); if (x) all.push(x); }
      const recent = all.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8).map((x) => `${x.status === "handled" ? "☑️" : "⚠️"} ${esc(x.name)} · ${esc(x.date)} ${esc(x.time)}${x.tries > 1 ? ` · tried ${x.tries}×` : ""}${x.mailed ? " · 📧" : ""}`);
      await send(chat, `🛟 <b>Lost-booking rescue</b> ${off ? "⏸ paused (/loston)" : "▶️ on"}
Last check: ${last ? esc(last.at.slice(0, 16).replace("T", " ")) + " UTC · " + esc(last.error || last.note || `${last.new || 0} new`) : "not yet"}

${recent.length ? recent.join("\n") : "No lost bookings caught yet."}

Test: /losttest · Pause: /lostoff`);
      return new Response("ok");
    }
    if (text.startsWith("/emailtest")) {
      const c = await mailCheck();
      const to = text.split(/\s+/)[1] || (c.user.includes("@") ? c.user : "");
      let out = `📧 <b>Email check</b>\nGMAIL_USER: ${esc(c.user)}\nGMAIL_APP_PASSWORD: ${c.passLen ? c.passLen + " characters" + (c.passLen === 16 ? " ✅" : " ⚠️ should be 16") : "❌ not set"}`;
      if (to) {
        const ok = await gmail(to, "Test · The Art Spa Tulum", "This is a test email from the Art Spa robot. If you see it, emails work. ✅");
        const after = await mailCheck();
        out += ok ? `\n\n✅ Test email sent to ${esc(to)}. Check the inbox (and spam).` : `\n\n❌ Sending failed:\n<code>${esc(after.last?.error || "unknown error")}</code>`;
      }
      if (c.last?.error && c.last.at) out += `\n\nLast problem before this test (${c.last.at.slice(0, 16).replace("T", " ")} UTC, to ${esc(c.last.to || "")}):\n<code>${esc(c.last.error)}</code>`;
      await send(chat, out);
      return new Response("ok");
    }
    if (text.startsWith("/partners")) {
      const cs = cpstore(); const { blobs } = await cs.list({ prefix: "p-" }); const all = [];
      for (const b of blobs) { const x = await cs.get(b.key, { type: "json" }); if (x) all.push(x); }
      const icon = { active: "🟢", pending: "⏳", declined: "✖️", off: "⛔" };
      const list = all.sort((a, b) => a.at.localeCompare(b.at)).map((x) => `${icon[x.status] || ""} <b>${esc(partnerLabel(x))}</b>${x.code ? ` · <code>${x.code}</code>` : ""} · ${x.referrals || 0} client(s)\n    📱 ${esc(x.whatsapp)} · ${esc(x.email)}`);
      await send(chat, list.length ? `🤝 <b>Concierge partners</b>\n\n${list.join("\n")}\n\nNew PIN: <b>/partnerpin AS-XXXX</b>\nSwitch off: <b>/partneroff AS-XXXX</b>\nRegistration page: theartspatulum.mx/conciergereg/` : "No concierge partners yet. Registration page: theartspatulum.mx/conciergereg/");
      return new Response("ok");
    }
    if (text.startsWith("/partnerpin") || text.startsWith("/partneroff") || text.startsWith("/partneron")) {
      const code = String(text.split(/\s+/)[1] || "").toUpperCase();
      const cs = cpstore(); const id = await cs.get("code-" + code); const p = id && (await cs.get("p-" + id, { type: "json" }));
      if (!p) { await send(chat, "Code not found. See /partners"); return new Response("ok"); }
      if (text.startsWith("/partneroff")) { p.status = "off"; await cs.setJSON("p-" + id, p); await send(chat, `⛔ ${esc(partnerLabel(p))} (${code}) switched off. Their code no longer works. Turn back on: /partneron ${code}`); return new Response("ok"); }
      if (text.startsWith("/partneron")) { p.status = "active"; await cs.setJSON("p-" + id, p); await send(chat, `🟢 ${esc(partnerLabel(p))} (${code}) is active again.`); return new Response("ok"); }
      const pin = newPin(); p.pin = partnerPinHash(code, pin); await cs.setJSON("p-" + id, p);
      const ok = await gmail(p.email, p.lang === "en" ? "Your new PIN · The Art Spa Tulum" : "Tu nuevo PIN · The Art Spa Tulum", `${p.lang === "en" ? "Hi" : "Hola"} ${p.name},\n\n${p.lang === "en" ? "Your new PIN" : "Tu nuevo PIN"}: ${pin}\n${p.lang === "en" ? "Code" : "Código"}: ${code}\n\nhttps://www.theartspatulum.mx/concierge/\n\nThe Art Spa Tulum`);
      await send(chat, `🔐 New PIN for ${esc(partnerLabel(p))} (${code}): <code>${pin}</code>\n${ok ? "📧 Emailed to them." : "⚠️ Email not sent, send it yourself."} The old PIN stops working.`);
      return new Response("ok");
    }
    if (text.startsWith("/unpaid")) {
      const ps = pstore(); const all = [];
      const { blobs } = await ps.list({ prefix: "sub-" });
      for (const b of blobs) { const x = await ps.get(b.key, { type: "json" }); if (x && !["paid", "cancelled"].includes(x.status)) all.push(x); }
      if (!all.length) { await send(chat, "🎉 Nothing unpaid: every report is paid or cancelled."); return new Response("ok"); }
      const by = {};
      for (const x of all) (by[x.name] ||= []).push(x);
      const names = Object.keys(by).sort();
      let grand = 0, out = [`🧾 <b>Unpaid reports</b> · ${new Date().toLocaleDateString("en-GB", { timeZone: "America/Cancun", weekday: "short", day: "numeric", month: "short" })}`];
      const kb = [];
      for (const n of names) {
        const subs = by[n].sort((a, b) => a.at.localeCompare(b.at));
        const items = subs.flatMap((x) => x.items);
        const c = subs.reduce((t, x) => t + x.commissions, 0), tp = subs.reduce((t, x) => t + x.tips, 0), sl = subs.reduce((t, x) => t + (x.salary || 0), 0), tot = c + tp + sl; grand += tot;
        const dates = items.map((i) => i.date).sort();
        const pend = subs.filter((x) => x.status !== "approved").length;
        out.push(`\n<b>${esc(n)}</b> · <b>${money(tot)}</b>\n${items.length} service(s)${dates.length ? `, ${dates[0].slice(5)} → ${dates[dates.length - 1].slice(5)}` : ""} · ${subs.length} report(s)${pend ? ` · ⏳ ${pend} not approved yet` : " · ✅ all approved"}\n${sl ? `Salary ${money(sl)} + ` : ""}Commissions ${money(c)} + tips ${money(tp)}`);
        kb.push([{ text: `💸 Paid: ${n} ${money(tot)}`, callback_data: `tmpa:${n}` }]);
      }
      out.push(`\n━━━━━━━━━━\n<b>Total to pay: ${money(grand)}</b>\n\nTap a name below when you've paid them. To see each report: <b>/payouts</b>`);
      await send(chat, out.join("\n"), { reply_markup: { inline_keyboard: kb } });
      return new Response("ok");
    }
    if (text.startsWith("/payouts")) {
      const ps = pstore(); const all = [];
      const { blobs } = await ps.list({ prefix: "sub-" });
      for (const b of blobs) { const x = await ps.get(b.key, { type: "json" }); if (x) all.push(x); }
      const showAll = /paid|all/i.test(text);
      const list = all.filter((x) => showAll || !["paid", "cancelled"].includes(x.status)).sort((a, b) => a.at.localeCompare(b.at)).slice(-25);
      if (!list.length) { await send(chat, showAll ? "No submissions yet." : "🎉 Nothing pending: every report is paid or cancelled.\nSee all: <b>/payouts all</b>"); return new Response("ok"); }
      const due = list.filter((x) => !["paid", "cancelled"].includes(x.status)).reduce((t, x) => t + x.total, 0);
      await send(chat, `🧾 <b>Therapist reports</b>${showAll ? " (all)" : " (to pay)"}\nStill to pay: <b>${money(due)}</b>`);
      for (const x of list) await postReport(chat, x, `${STATUS[x.status] || x.status} · <b>${esc(x.name)}</b> · ${money(x.total)}\n${x.items.length} service(s)${x.items.length ? `, ${x.items[0].date}${x.items.length > 1 ? " → " + x.items[x.items.length - 1].date : ""}` : ""} · submitted ${x.at.slice(0, 10)}${x.edited ? " · ✏️ edited" : ""}`);
      return new Response("ok");
    }
    if (text.startsWith("/pins") || text.startsWith("/team")) {
      const ps = pstore(); const have = [];
      for (const f of TEAM) {
        const em = await ps.get("email-" + f);
        have.push(`${(await ps.get("pin-" + f)) ? "🔐" : "❌"} ${f}${em ? " · 📧 " + esc(em) : " · no email"}`);
      }
      await send(chat, "Team (🔐 = has PIN):\n" + have.join("\n") + "\n\nSet PIN: <b>/pin Rosi 4821</b>\nSet email: <b>/email Rosi rosi@gmail.com</b>\nRemove email: <b>/email Rosi off</b>\nPage: theartspatulum.mx/team/");
      return new Response("ok");
    }
    if (text.startsWith("/email")) {
      const [, who, addr] = text.split(/\s+/);
      const name = TEAM.find((f) => f.toLowerCase() === String(who || "").toLowerCase());
      if (!name || !addr || !(/^off$/i.test(addr) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr))) { await send(chat, `Use: <b>/email Rosi rosi@gmail.com</b>\nNames: ${TEAM.join(", ")}`); return new Response("ok"); }
      if (/^off$/i.test(addr)) { await pstore().delete("email-" + name); await send(chat, `📧 Email removed for <b>${name}</b>.`); }
      else { await pstore().set("email-" + name, addr.toLowerCase()); await send(chat, `📧 Saved: <b>${name}</b> will get a copy of every report at ${esc(addr.toLowerCase())}`); }
      return new Response("ok");
    }
    if (text.startsWith("/pin")) {
      const [, who, pin] = text.split(/\s+/);
      const name = TEAM.find((f) => f.toLowerCase() === String(who || "").toLowerCase());
      if (!name || !/^\d{4,6}$/.test(pin || "")) { await send(chat, `Use: <b>/pin Name 4821</b> (4–6 digits)\nNames: ${TEAM.join(", ")}`); return new Response("ok"); }
      await pstore().set("pin-" + name, pinHash(name, pin)); await pstore().delete("pinfail-" + name);
      await tg("deleteMessage", { chat_id: chat, message_id: update.message.message_id });
      await send(chat, `🔐 PIN saved for <b>${name}</b> (I deleted your message so the PIN isn't left in the chat). Send it to ${name} privately, with the link: theartspatulum.mx/team/`);
      return new Response("ok");
    }
    if (text.startsWith("/tip")) {
      const m = text.match(/^\/tip\s+(\S+)\s+(\d+)(?:\s+(\d{4}-\d{2}-\d{2}))?/i);
      if (!m) { await send(chat, "Use: <b>/tip Rosi 300</b> (optionally add a date: /tip Rosi 300 2026-11-14)"); return new Response("ok"); }
      const date = m[3] || tulumDate(); const ps = pstore();
      const day = (await ps.get("day-" + date, { type: "json" })) || { date, lines: [], tips: [], status: "pending" };
      day.tips = [...(day.tips || []), { name: m[1], amount: Number(m[2]) }];
      await ps.setJSON("day-" + date, day);
      await send(chat, `💵 Tip saved: ${m[1]} ${money(Number(m[2]))} on ${date}.`);
      return new Response("ok");
    }
    if (text.startsWith("/expenses")) {
      const month = (text.match(/\d{4}-\d{2}/) || [etoday().slice(0, 7)])[0];
      const base = process.env.URL || new URL(req.url).origin;
      await send(chat, (await reportText(month)) + `\n\n🔒 <a href="${base}/.netlify/functions/expenses-page?key=${encodeURIComponent(webhookSecret())}&month=${month}">Open full report / download for Excel</a>`);
      return new Response("ok");
    }
    if (text.startsWith("/expense")) {
      const rest = text.replace(/^\/expense\s*/i, "");
      if (!rest) { await send(chat, "Tell me what you spent, in your own words:\n<b>/expense 1200 massage oils from Aceites Tulum</b>\n<b>/expense amazon towels 860</b>\nOr just send a <b>photo of the receipt</b>."); return new Response("ok"); }
      await send(chat, "🧾 Got it, saving…");
      await runExpense(req, { chat, text: rest });
      return new Response("ok");
    }
    if (text.startsWith("/fixed")) {
      const rest = text.replace(/^\/fixed\s*/i, "");
      let m;
      if ((m = rest.match(/^(?:del|delete|remove)\s+(.+)$/i))) await setFixed(m[1].trim(), null);
      else if ((m = rest.match(/^(.+?)\s+(\d+(?:\.\d+)?)$/))) await setFixed(m[1].trim(), m[2]);
      const f = await getFixed();
      const list = Object.entries(f).map(([k, v]) => `• ${k}: <b>${emoney(v.amount)}</b> (${v.category})`).join("\n") || "None yet.";
      const total = Object.values(f).reduce((a, b) => a + b.amount, 0);
      await send(chat, `📌 <b>Fixed monthly costs</b> (added to every month automatically)\n${list}\n\nTotal: <b>${emoney(total)}</b>\n\nAdd/change: <b>/fixed Rent 25000</b> · Remove: <b>/fixed del Rent</b>`);
      return new Response("ok");
    }
    if (text === "/owed") {
      const ps = pstore(); const last = (await ps.get("fl-paid-through")) || tulumDate(-3);
      const from = new Date(new Date(last + "T12:00:00").getTime() + 86400000).toISOString().slice(0, 10);
      const fl = await owed(from, tulumDate(), (n) => !isRebeca(n));
      const today = new Date(tulumDate() + "T12:00:00"); const back = (today.getDay() + 6) % 7;
      const monday = new Date(today.getTime() - back * 86400000).toISOString().slice(0, 10);
      const rb = Object.values(await owed(monday, tulumDate(), isRebeca)).reduce((a, b) => a + b, 0);
      const flTxt = Object.entries(fl).map(([k, v]) => `• ${k}: ${money(v)}`).join("\n") || "• nothing yet";
      await send(chat, `💳 <b>Owed now</b> (approved days only)\n\nFreelancers since ${from}:\n${flTxt}\n\nRebeca this week (from ${monday}): ${money(REBECA_WEEKLY_BASE)} base + ${money(rb)} = <b>${money(REBECA_WEEKLY_BASE + rb)}</b>`);
      return new Response("ok");
    }

    // ---- Concierge test mode: you chat as a guest ----
    if (text === "/guest" || text === "/guest on") {
      await s.set("guest-mode", "1"); await resetConversation("tg-test");
      await send(chat, "🧪 <b>Guest test mode is ON.</b>\nWrite to me as if you were a guest on WhatsApp, in any language. I'll answer like the concierge, with real free times from SimplyBook. Bookings are only simulated.\n\n/newguest – start over as a new guest\n/guest off – back to normal");
      return new Response("ok");
    }
    if (text === "/guest off") { await s.delete("guest-mode"); await send(chat, "Guest test mode is OFF."); return new Response("ok"); }
    if (text === "/newguest") { await resetConversation("tg-test"); await send(chat, "🆕 New guest. Say hi!"); return new Response("ok"); }
    if (!text.startsWith("/") && (await s.get("guest-mode")) && !(await s.get("awaiting-edit"))) {
      await tg("sendChatAction", { chat_id: chat, action: "typing" });
      await runConcierge(req, { conv: "tg-test", text, channel: "telegram", chat, test: true, guest: { name: "Test guest" } });
      return new Response("ok");
    }

    if (text.startsWith("/reply")) {
      // Paste any review: "/reply 5 Maria: Amazing massage..." (stars and name optional)
      let body = text.replace(/^\/reply\s*/, "");
      if (!body) { await send(chat, "Paste the review after /reply, for example:\n<code>/reply 5 Maria: The hot stone massage was amazing!</code>\n(stars and name are optional)"); return new Response("ok"); }
      let rating = 5, author = "Guest";
      const m = body.match(/^([1-5])\s*(?:stars?|estrellas?|⭐)?\s*/i);
      if (m) { rating = Number(m[1]); body = body.slice(m[0].length); }
      const n = body.match(/^([^:\n]{2,40}):\s*/);
      if (n) { author = n[1].trim(); body = body.slice(n[0].length); }
      await proposeReply(chat, { id: "manual-" + Date.now(), author, rating, text: body.trim(), lang: "auto", when: "pasted review" });
      return new Response("ok");
    }
    if ((text === "/status" || text === "/test") && !process.env.GOOGLE_PLACES_API_KEY) {
      await send(chat, "This command needs the Google Places key, which is optional. New reviews still arrive here automatically from your Gmail. To reply to any review now, use /reply.");
      return new Response("ok");
    }
    if (text === "/status") {
      const p = await fetchPlace();
      await send(chat, `⭐ Google rating: <b>${p.rating}</b> from <b>${p.count}</b> reviews.`);
    } else if (text === "/test") {
      const p = await fetchPlace();
      const latest = [...p.reviews].sort((a, b) => (b.time || "").localeCompare(a.time || ""))[0];
      if (!latest) await send(chat, "No reviews found.");
      else await proposeReply(chat, latest, { test: true });
    } else {
      const key = await s.get("awaiting-edit");
      if (key) {
        const rec = await s.get(key, { type: "json" });
        if (text.startsWith("/facts")) {
          rec.facts = text.replace("/facts", "").trim();
          rec.draft = await draftReply(rec, "Tone: FIRM. Facts from the owner: " + rec.facts);
          await s.setJSON(key, rec);
          await send(chat, `🛡️ <b>Firm reply using your facts:</b>\n${esc(rec.draft)}`, { reply_markup: keyboard(key) });
        } else if (text.startsWith("/change")) {
          rec.draft = await draftReply(rec, text.replace("/change", "").trim());
          await s.setJSON(key, rec);
          await send(chat, `✍️ <b>Updated reply:</b>\n${esc(rec.draft)}`, { reply_markup: keyboard(key) });
        } else {
          rec.draft = text; rec.state = "approved";
          await s.setJSON(key, rec); await s.delete("awaiting-edit");
          await finalCopy(chat, rec);
        }
      } else {
        await send(chat, "Commands: /book – make a booking · /reply – draft a review reply · /guest – test the WhatsApp concierge. New reviews appear here automatically.");
      }
    }
  } catch (e) {
    console.log("webhook error", e.message);
    if (owner) await send(owner, `⚠️ Something went wrong: ${esc(e.message).slice(0, 200)}`);
  }
  return new Response("ok");
};
