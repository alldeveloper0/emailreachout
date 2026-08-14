# Outreach Sender

Sends outreach emails one at a time, spaced out with random delays, to look
like triggered/transactional traffic instead of a bulk blast. Rotates
subject/opener/CTA per send so no two emails are identical. Tracks state so
re-running the script never double-sends, and stops automatically at your
daily cap.

## Setup

1. Install dependencies:
   ```
   npm install
   ```

2. Set environment variables (put these in a `.env` you source, or export
   directly on your VPS — don't hardcode the API key in the script):
   ```
   export RESEND_API_KEY="re_xxxxxxxx"
   export FROM_ADDRESS="yourname@yourdomain.com"
   export FROM_NAME="Your Name"
   export UNSUBSCRIBE_BASE_URL="https://yourdomain.com/unsubscribe"
   export DAILY_CAP=80
   export MIN_DELAY_MIN=4
   export MAX_DELAY_MIN=12
   ```

3. Edit `recipients.txt` — one email per line.

4. Edit `variations.js` — put your actual subject lines, openers, CTAs, and
   the fixed context/body paragraph (the actual pitch).

## Running

```
node send.js
```

- Sends until it either runs out of pending recipients or hits `DAILY_CAP`
  for the day, then stops.
- Re-run it daily (cron, or manually) — it resumes from where it left off
  using `sent_log.json`, and won't re-send to anyone already marked "sent".
- If a send fails, it's logged as "failed" (not "sent") so it'll be retried
  on the next run.

## Running it daily via cron

```
crontab -e
```
Add a line to kick it off once a day (it'll pace itself internally via the
delay logic, so you don't need multiple cron entries):
```
0 9 * * * cd /path/to/outreach-sender && /usr/bin/node send.js >> send.log 2>&1
```

## Notes

- `sent_log.json` is your source of truth for who's been emailed and when —
  don't delete it unless you want to reset and re-send to everyone.
- The `List-Unsubscribe` header is required for compliance and also acts as
  a positive trust signal to spam filters — don't remove it.
- `bodyContext` in `variations.js` should be your actual honest pitch —
  the randomization is for pattern-avoidance, not to disguise content.
