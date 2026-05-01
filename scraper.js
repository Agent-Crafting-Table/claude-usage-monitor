#!/usr/bin/env node
/**
 * scraper.js — Scrape real usage % from claude.ai/settings/usage.
 *
 * Requires a saved session from login.js (.claude-session/state.json).
 * Writes results to usage.json.
 *
 * Usage:
 *   node scraper.js            — write usage.json
 *   node scraper.js --json     — print JSON to stdout, don't write file
 *
 * Output fields:
 *   currentSessionPct   — 5-hour rolling window %
 *   weeklyAllModelsPct  — weekly all-models %
 *   weeklySonnetPct     — weekly Sonnet-only %
 *   sessionResetsIn     — minutes until current session resets
 *   scrapedAt           — ISO timestamp
 *
 * Exit 0 on success, 1 on error or session expired.
 * Prints "SESSION_EXPIRED" when session needs refresh (re-run login.js).
 */
'use strict';

const { chromium } = require('playwright-extra');
const stealth = require('puppeteer-extra-plugin-stealth');
chromium.use(stealth());
const path = require('path');
const fs   = require('fs');

const SESSION_FILE = path.join(__dirname, '.claude-session/state.json');
const OUTPUT_FILE  = path.join(__dirname, 'usage.json');
const USAGE_URL    = 'https://claude.ai/settings/usage';

const LAUNCH_OPTS = {
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-setuid-sandbox', '--disable-gpu'],
};

function pctOf(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const used  = obj.usage ?? obj.used ?? obj.value ?? null;
  const limit = obj.limit ?? obj.max ?? null;
  if (used == null || !limit) return null;
  return parseFloat(((used / limit) * 100).toFixed(1));
}

function minutesUntil(isoStr) {
  if (!isoStr) return null;
  return Math.round((new Date(isoStr) - Date.now()) / 60000);
}

(async () => {
  const jsonOnly = process.argv.includes('--json');

  if (!fs.existsSync(SESSION_FILE)) {
    console.error('No session found. Run: node login.js');
    process.exit(1);
  }

  const browser = await chromium.launch(LAUNCH_OPTS);
  const context = await browser.newContext({ storageState: SESSION_FILE });

  let usageApi = null;
  context.on('response', async (response) => {
    const url = response.url();
    if (/\/api\/organizations\/[^/]+\/usage$/.test(url) && response.status() === 200) {
      try {
        const body = await response.json().catch(() => null);
        if (body) usageApi = body;
      } catch {}
    }
  });

  const page = await context.newPage();

  try {
    await page.goto(USAGE_URL, { waitUntil: 'commit', timeout: 30000 });
    await page.waitForTimeout(5000);

    if (page.url().includes('/login') || page.url().includes('/verify')) {
      console.error('SESSION_EXPIRED');
      await browser.close();
      process.exit(1);
    }

    let currentSessionPct = null, weeklyAllModelsPct = null, weeklySonnetPct = null;
    let sessionResetsIn = null;

    if (usageApi) {
      currentSessionPct  = pctOf(usageApi.five_hour);
      weeklyAllModelsPct = pctOf(usageApi.seven_day);
      weeklySonnetPct    = pctOf(usageApi.seven_day_sonnet);
      if (usageApi.five_hour?.reset_at) sessionResetsIn = minutesUntil(usageApi.five_hour.reset_at);
    }

    // DOM fallback if API data is missing
    const domData = await page.evaluate(() => {
      const txt = document.body.innerText;
      const matches = [...txt.matchAll(/(\d{1,3}(?:\.\d+)?)\s*%\s*used/gi)].map(m => parseFloat(m[1]));
      const resetMatch = txt.match(/Resets in\s+(\d+)\s*hr\s*(\d+)\s*min/i);
      const resetMins = resetMatch ? parseInt(resetMatch[1]) * 60 + parseInt(resetMatch[2]) : null;
      return { matches, resetMins };
    });

    if (currentSessionPct  === null && domData.matches[0] != null) currentSessionPct  = domData.matches[0];
    if (weeklyAllModelsPct === null && domData.matches[1] != null) weeklyAllModelsPct = domData.matches[1];
    if (weeklySonnetPct    === null && domData.matches[2] != null) weeklySonnetPct    = domData.matches[2];
    if (sessionResetsIn    === null && domData.resetMins  != null) sessionResetsIn    = domData.resetMins;

    const result = {
      scrapedAt: new Date().toISOString(),
      currentSessionPct,
      weeklyAllModelsPct,
      weeklySonnetPct,
      sessionResetsIn,
    };

    if (jsonOnly) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      fs.writeFileSync(OUTPUT_FILE, JSON.stringify(result, null, 2));
      console.log(`[claude-usage] session=${currentSessionPct ?? '?'}%  week=${weeklyAllModelsPct ?? '?'}%  sonnet=${weeklySonnetPct ?? '?'}%  (${result.scrapedAt})`);
    }

  } catch (e) {
    console.error('Scrape error:', e.message);
    await browser.close();
    process.exit(1);
  }

  await browser.close();
})().catch(e => { console.error('Fatal:', e.message); process.exit(1); });
