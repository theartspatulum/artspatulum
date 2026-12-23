// Mondays 14:00 Tulum: start the weekly Google Ads report (the work runs in the background function).
import { webhookSecret } from "../lib/telegram.mjs";

export default async (req) => {
  const base = process.env.URL || "https://www.theartspatulum.mx";
  await fetch(base + "/.netlify/functions/ads-report-background", { method: "POST", body: JSON.stringify({ key: webhookSecret() }) });
  return new Response("ok");
};

export const config = { schedule: "0 19 * * 1" };
