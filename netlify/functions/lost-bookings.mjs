// Every 2 minutes: look for SimplyBook "booking got cancelled" emails (client didn't pay in time),
// email the client our WhatsApp and alert Leon on Telegram with a one-tap WhatsApp button.
import { checkLostBookings } from "../lib/lostbookings.mjs";

export default async () => {
  await checkLostBookings();
  return new Response("ok");
};

export const config = { schedule: "*/2 * * * *" };
