/**
 * Outreach sender — sends one-at-a-time via Resend, spaced out like triggered
 * (transactional-style) traffic instead of a bulk blast.
 *
 * Usage:
 *   node send.js
 *
 * Files it uses:
 *   recipients.txt   - one email per line
 *   sent_log.json    - tracks who's been sent to (auto-created/updated)
 *   variations.js    - matched {subject, opener, cta} variants + fixed body
 */

const { Resend } = require("resend");
const fs = require("fs");
const path = require("path");

const resend = new Resend(process.env.RESEND_API_KEY);

const RECIPIENTS_FILE = path.join(__dirname, "recipients.txt");
const LOG_FILE = path.join(__dirname, "sent_log.json");
const FROM_ADDRESS = process.env.FROM_ADDRESS || "yourname@yourdomain.com"; // real name+address, not noreply@
const FROM_NAME = process.env.FROM_NAME || "Your Name";
const UNSUBSCRIBE_BASE_URL = process.env.UNSUBSCRIBE_BASE_URL || "https://yourdomain.com/unsubscribe";

// Daily cap safety — Resend free tier is 100/day. Leave headroom.
const DAILY_CAP = parseInt(process.env.DAILY_CAP || "80", 10);

// Spread window: sends are spaced randomly between these bounds (minutes)
const MIN_DELAY_MIN = parseFloat(process.env.MIN_DELAY_MIN || "4");
const MAX_DELAY_MIN = parseFloat(process.env.MAX_DELAY_MIN || "12");

const { variants } = require("./variations");

function loadRecipients() {
  if (!fs.existsSync(RECIPIENTS_FILE)) {
    throw new Error(`Missing ${RECIPIENTS_FILE} — create it with one email per line`);
  }
  return fs
    .readFileSync(RECIPIENTS_FILE, "utf-8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && l.includes("@"));
}

function loadLog() {
  if (!fs.existsSync(LOG_FILE)) return {};
  try {
    return JSON.parse(fs.readFileSync(LOG_FILE, "utf-8"));
  } catch {
    return {};
  }
}

function saveLog(log) {
  fs.writeFileSync(LOG_FILE, JSON.stringify(log, null, 2));
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function sentToday(log) {
  const today = new Date().toISOString().slice(0, 10);
  return Object.values(log).filter((entry) => entry.date === today && entry.status === "sent").length;
}

// Strips HTML tags for the plain-text fallback, and unescapes basic entities
// so you never have to hand-maintain a separate plain-text copy.
function stripHtml(html) {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .trim();
}

function buildEmail(recipientEmail) {
  // Pick ONE whole variant — subject, opener, body, cta, AND signOff all
  // stay matched exactly as written, never mixed across variants.
  const variant = pick(variants);
  const { subject, opener, body, cta, signOff } = variant;
  const unsubUrl = `${UNSUBSCRIBE_BASE_URL}?email=${encodeURIComponent(recipientEmail)}`;

  // opener/body/signOff can contain inline HTML (e.g. <b>bold</b>) — that's
  // fine, it renders in the HTML version and gets stripped below for text.
  const paragraph = (t) => t.split("\n\n").map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`).join("\n");

  const html = `
    <div style="font-family: Arial, sans-serif; font-size: 15px; line-height: 1.5; color: #222;">
      ${paragraph(opener)}
      ${paragraph(body)}
      <p>${cta}</p>
      ${paragraph(signOff)}
      <p style="margin-top: 24px; font-size: 12px; color: #888;">
        If you'd rather not hear from us again, <a href="${unsubUrl}">unsubscribe here</a>.
      </p>
    </div>
  `;

  const text = [stripHtml(opener), stripHtml(body), cta, stripHtml(signOff), `Unsubscribe: ${unsubUrl}`].join(
    "\n\n"
  );

  return { subject, html, text };
}

async function sendOne(recipientEmail) {
  const { subject, html, text } = buildEmail(recipientEmail);

  const result = await resend.emails.send({
    from: `${FROM_NAME} <${FROM_ADDRESS}>`,
    to: recipientEmail,
    subject,
    html,
    text,
    headers: {
      // Presence of this header is itself a trust/compliance signal to filters
      "List-Unsubscribe": `<${UNSUBSCRIBE_BASE_URL}?email=${encodeURIComponent(recipientEmail)}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  });

  return { subject, result };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomDelayMs() {
  const minutes = MIN_DELAY_MIN + Math.random() * (MAX_DELAY_MIN - MIN_DELAY_MIN);
  return Math.round(minutes * 60 * 1000);
}

async function main() {
  if (!process.env.RESEND_API_KEY) {
    console.error("Missing RESEND_API_KEY env var. Set it before running.");
    process.exit(1);
  }

  const recipients = loadRecipients();
  const log = loadLog();
  const today = new Date().toISOString().slice(0, 10);

  const alreadySentEver = new Set(
    Object.entries(log)
      .filter(([, v]) => v.status === "sent")
      .map(([email]) => email)
  );

  const pending = recipients.filter((r) => !alreadySentEver.has(r));

  console.log(`Total recipients: ${recipients.length}`);
  console.log(`Already sent (all time): ${alreadySentEver.size}`);
  console.log(`Pending: ${pending.length}`);

  let sentTodayCount = sentToday(log);
  console.log(`Sent today so far: ${sentTodayCount} / ${DAILY_CAP} cap`);

  for (const email of pending) {
    if (sentTodayCount >= DAILY_CAP) {
      console.log(`Hit daily cap (${DAILY_CAP}). Stopping — resume tomorrow by re-running this script.`);
      break;
    }

    try {
      const { subject, result } = await sendOne(email);

      if (result.error) {
        console.error(`FAILED  ${email} — ${result.error.message || result.error}`);
        log[email] = { status: "failed", date: today, subject, error: String(result.error.message || result.error) };
      } else {
        console.log(`SENT    ${email} — "${subject}" (id: ${result.data?.id})`);
        log[email] = { status: "sent", date: today, subject, resendId: result.data?.id };
        sentTodayCount++;
      }
    } catch (err) {
      console.error(`ERROR   ${email} — ${err.message}`);
      log[email] = { status: "failed", date: today, error: err.message };
    }

    saveLog(log);

    // Don't sleep after the very last send
    if (email !== pending[pending.length - 1] && sentTodayCount < DAILY_CAP) {
      const delay = randomDelayMs();
      console.log(`  ...waiting ${(delay / 60000).toFixed(1)} min before next send`);
      await sleep(delay);
    }
  }

  console.log("Done for this run.");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
