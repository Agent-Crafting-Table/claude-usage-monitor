#!/usr/bin/env node
/**
 * login.js — Two-phase magic-link login to claude.ai.
 *
 * Usage:
 *   Phase 1 — send email:
 *     node login.js
 *   Phase 2 — enter the 6-digit code from your email:
 *     node login.js --code 123456
 *
 * Set your email via env var or edit EMAIL below:
 *   CLAUDE_EMAIL=you@example.com node login.js
 *
 * Session saved to .claude-session/state.json
 * Run the scraper after a successful login.
 * Re-run phase 1 when the scraper reports "SESSION_EXPIRED".
 */
'use strict';

const { chromium } = require('playwright-extra');
const stealth = require('puppeteer-extra-plugin-stealth');
chromium.use(stealth());

const path = require('path');
const fs   = require('fs');

const SESSION_DIR  = path.join(__dirname, '.claude-session');
const SESSION_FILE = path.join(SESSION_DIR, 'state.json');
const EMAIL        = process.env.CLAUDE_EMAIL || 'you@example.com';

const LAUNCH_OPTS = {
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-setuid-sandbox', '--disable-gpu'],
};

const codeArg = (() => {
  const i = process.argv.indexOf('--code');
  return i !== -1 ? process.argv[i + 1] : null;
})();

fs.mkdirSync(SESSION_DIR, { recursive: true });

(async () => {
  if (codeArg) {
    await phase2(codeArg);
  } else {
    await phase1();
  }
})().catch(e => { console.error('Error:', e.message); process.exit(1); });

// ── Phase 1: submit email ─────────────────────────────────────────────────────

async function phase1() {
  if (EMAIL === 'you@example.com') {
    console.error('Set your email: CLAUDE_EMAIL=you@example.com node login.js');
    process.exit(1);
  }
  console.log('Phase 1: submitting email to claude.ai…');
  const browser = await chromium.launch(LAUNCH_OPTS);
  const context = await browser.newContext();
  const page    = await context.newPage();

  await page.goto('https://claude.ai/login', { waitUntil: 'commit', timeout: 30000 });
  await page.waitForTimeout(2000);

  const emailInput = page.locator('#email, input[type="email"]').first();
  await emailInput.waitFor({ state: 'visible', timeout: 10000 });
  await emailInput.fill(EMAIL);

  await page.locator('button[type="submit"]').first().click();
  console.log('Submitted — waiting for code form…');

  await page.locator('input[autocomplete="one-time-code"]').waitFor({ state: 'visible', timeout: 20000 });
  console.log('Code form ready.');
  await browser.close();

  console.log(`\n📧 Check ${EMAIL} for a 6-digit code from Anthropic.`);
  console.log('Then run:\n  node login.js --code <6-digit-code>');
}

// ── Phase 2: enter code ───────────────────────────────────────────────────────

async function phase2(code) {
  console.log(`Phase 2: entering code ${code}…`);

  const browser = await chromium.launch(LAUNCH_OPTS);
  const context = await browser.newContext();
  const page    = await context.newPage();

  await page.goto('https://claude.ai/login', { waitUntil: 'commit', timeout: 30000 });
  await page.waitForTimeout(2000);

  const emailInput = page.locator('#email, input[type="email"]').first();
  await emailInput.waitFor({ state: 'visible', timeout: 10000 });
  await emailInput.fill(EMAIL);
  await page.locator('button[type="submit"]').first().click();

  const codeInput = page.locator('input[autocomplete="one-time-code"]').first();
  await codeInput.waitFor({ state: 'visible', timeout: 20000 });
  await codeInput.fill(code);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForTimeout(5000);

  const finalUrl = page.url();
  if (finalUrl.includes('/login') || finalUrl.includes('/verify')) {
    console.error('❌ Login failed — code may be expired (~15 min window). Re-run phase 1.');
    await browser.close();
    process.exit(1);
  }

  await context.storageState({ path: SESSION_FILE });
  console.log(`\n✅ Session saved to ${SESSION_FILE}`);
  console.log('Run the scraper: node scraper.js');
  await browser.close();
}
