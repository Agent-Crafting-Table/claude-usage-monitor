# claude-usage-monitor

Scrape **real** usage percentages from `claude.ai/settings/usage` — no more guessing from token costs.

Gives you three numbers:
- **Current Session** — 5-hour rolling window %
- **Weekly All Models** — 7-day total across all models %
- **Weekly Sonnet** — 7-day Sonnet-only %

Uses Playwright with stealth mode to bypass Cloudflare and intercept the internal usage API.

---

## Setup

```bash
npm install
npx playwright install chromium
```

---

## Login (one-time, then refresh when session expires)

Authentication is via magic link (email code). It's a two-step process:

**Step 1** — send the email:
```bash
CLAUDE_EMAIL=you@example.com node login.js
```

Check your inbox for a 6-digit code from Anthropic. You have ~15 minutes.

**Step 2** — enter the code:
```bash
CLAUDE_EMAIL=you@example.com node login.js --code 123456
```

Session is saved to `.claude-session/state.json`. Re-run both steps when the scraper reports `SESSION_EXPIRED`.

---

## Scrape usage

```bash
node scraper.js
```

Writes `usage.json`:
```json
{
  "scrapedAt": "2026-05-01T14:35:52.571Z",
  "currentSessionPct": 26,
  "weeklyAllModelsPct": 21,
  "weeklySonnetPct": 22,
  "sessionResetsIn": 144
}
```

Or print to stdout without writing a file:
```bash
node scraper.js --json
```

---

## Automate with cron

```cron
*/30 * * * * cd /path/to/claude-usage-monitor && node scraper.js >> /var/log/claude-usage.log 2>&1
```

---

## How it works

1. **Login** opens a headless Chromium browser (stealth mode) and submits your email to `claude.ai/login`. The two-phase design avoids stdin/readline so it works in automated environments.
2. **Scraper** loads the saved session and navigates to `/settings/usage`. It intercepts the internal `/api/organizations/{org}/usage` API response to extract the raw usage objects, then falls back to DOM text parsing if the API response is missing.
3. The API returns `five_hour` (current session), `seven_day` (weekly all-models), and `seven_day_sonnet` (weekly Sonnet) objects, each with `usage` and `limit` fields.

---

## Docker

If running in Docker, make sure Chromium system dependencies are installed:

```dockerfile
RUN npx playwright install-deps chromium
RUN npx playwright install chromium
```

---

## Notes

- The session cookie lasts several weeks but does expire. The scraper exits with code 1 and prints `SESSION_EXPIRED` when it detects a redirect to the login page.
- This interacts with an undocumented internal API — it may break if Anthropic changes their frontend.
- `.claude-session/` and `usage.json` are gitignored so your session is never committed.
