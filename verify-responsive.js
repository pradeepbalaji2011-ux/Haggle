// Start Haggle first. Set SITE, CHROMIUM_PATH and SCREENSHOTS to override defaults.
import { chromium } from 'playwright';
import { existsSync, mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const base = process.env.SITE || 'http://localhost:3000';
const out = process.env.SCREENSHOTS;
if (out) mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
});
const widths = [320, 360, 375, 390, 412, 430, 640, 768, 1024];
const routes = [
  ['home', '/', '#heroCard'],
  ['deals', '/deals', '.deals-page .product-card'],
  ['search', '/#/search/laptop', '.quick-compare-btn'],
  ['product', '/product/amz-B0H1BMBX9R', '.pdp-price-line'],
  ['store', '/platform/flipkart', '#platformSearchForm'],
  ['grocery', '/grocery', '.groc-cat-card'],
  ['buses', '/buses', '.bt-route'],
  ['dairy', '/#/grocery?category=dairy-bread-eggs', '.groc-item-row'],
  ['milk', '/grocery/item/dir-amul-taaza-toned-milk', '.gpdp-price-box'],
  ['wishlist', '/wishlist', 'main h1'],
  ['alerts', '/alerts', 'main h1'],
  ['profile', '/#/profile', '#authHeading'],
  ['contact', '/contact', 'main h1'],
  ['extension', '/extension', 'main h1'],
  ['reset', '/forgot-password.html', '.fp-title'],
  ['privacy', '/privacy.html', 'h1'],
  ['terms', '/terms.html', 'h1']
];
let passed = 0;
const failures = [];
async function testRoute([name, route, ready]) {
  const page = await browser.newPage({
    viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true,
    serviceWorkers: 'block', reducedMotion: 'reduce'
  });
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => failures.push(name + ' ' + e.message));
  // Exercise the real fallback layout without waiting for third-party photos or sign-in.
  await page.route('**/*', r => {
    const url = new URL(r.request().url());
    return url.origin === new URL(base).origin && url.pathname !== '/api/img' ? r.continue() : r.abort();
  });
  const snap = async label => {
    if (out) await page.screenshot({ path: out + '/' + label + '.png', animations: 'disabled' });
  };
  try {
    await page.goto(base + route, { waitUntil: 'domcontentloaded' });
    await page.locator(ready).first().waitFor();
    if (name === 'home') await page.locator('#heroSlideImg').evaluate(img => img.decode());
    for (const width of widths) {
      await page.setViewportSize({ width, height: width === 320 ? 640 : 812 });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const issues = await page.evaluate(() => {
        const errors = [];
        const $ = selector => document.querySelector(selector);
        if (document.documentElement.scrollWidth > innerWidth + 1) errors.push('page overflow');
        const tabs = $('#mobileTabs');
        if (tabs) {
          const phone = innerWidth <= 768;
          if (Boolean(tabs.offsetWidth) !== phone) errors.push('incorrect navigation');
          if (phone && (!tabs.querySelector('.chat-fab') || tabs.getBoundingClientRect().bottom > innerHeight + 1)) errors.push('missing dock');
          if (phone && $('.topbar').offsetHeight > 120) errors.push('oversized header');
          if (phone && $('#headerSearchInput').offsetWidth && $('#grocSearchInput')?.offsetWidth) errors.push('duplicate searches');
        }
        for (const el of document.querySelectorAll('a,button,select,input,textarea,h1,.card-price,.groc-store-price,.hg-ed-prod-price')) {
          const box = el.getBoundingClientRect();
          if (!box.width || box.right < -1000 || (box.x >= -1 && box.right <= innerWidth + 1)) continue;
          let parent = el.parentElement;
          while (parent && parent !== document.body && !['auto','scroll'].includes(getComputedStyle(parent).overflowX)) parent = parent.parentElement;
          if (!parent || parent === document.body) errors.push(el.id || el.className || el.tagName);
        }
        return [...new Set(errors)];
      });
      if (issues.length) failures.push([name, width, ...issues].join(' '));
      else passed++;
      if (out && [320,390,768].includes(width)) await snap(name + width);
    }

    await page.setViewportSize({ width: 320, height: 640 });
    const tap = selector => page.locator(selector).first().tap();
    if (name === 'home') {
      await tap('#menuToggle');
      await tap('.mobile-stores summary');
      assert(await page.locator('#mobileStoreLinks a').first().isVisible());
      await page.keyboard.press('Escape');
      assert(!(await page.locator('#mobileNav').isVisible()));
      await tap('#themeToggleBtn');
      await snap('dark');
      await tap('#mobileTabs .chat-fab');
      await page.locator('.chat-panel.open').waitFor();
      await snap('chat');
      await tap('#chatCloseBtn');
      await tap('#mobileTabs [data-tab=grocery]');
      await page.locator('#grocSearchInput').waitFor();
      assert.equal(await page.locator('#mobileTabs [aria-current]').getAttribute('data-tab'), 'grocery');
      await snap('darkGrocery');
    }
    if (name === 'product') {
      // No chat request leaves the browser in this interaction test.
      await page.route('**/api/chat', r => r.abort());
      await tap('#v4AskAiBtn');
      await page.locator('.chat-panel.open .chat-msg.user').waitFor();
      assert.match(await page.locator('.chat-msg.user').first().textContent(), /NARZO/i);
      await snap('productQuestion');
      await tap('#chatCloseBtn');
    }
    if (name === 'grocery') {
      await tap('#grocPinBtn');
      await page.locator('.groc-pin-preset').first().waitFor();
      await snap('location');
      await tap('.groc-pin-preset[data-pin="560001"]');
      await page.locator('#grocPinLabel').filter({ hasText: '560001' }).waitFor();
      await tap('#grocBasketBtn');
      await snap('basket');
      await tap('.groc-modal-close');
    }
    if (name === 'search') {
      for (const i of [0,1]) await page.locator('.quick-compare-btn').nth(i).tap();
      const tray = await page.locator('#compareTray').boundingBox();
      const dock = await page.locator('#mobileTabs').boundingBox();
      assert(tray.y + tray.height <= dock.y, 'compare tray overlaps navigation');
      await snap('tray');
      await tap('#openCompareNowBtn');
      await page.locator('.compare-modal').waitFor();
      await snap('compare');
      await tap('#closeCompareModalBtn');
      await page.locator('.quick-compare-btn').nth(2).tap();
      await tap('#openCompareNowBtn');
      assert.equal(await page.locator('.compare-col').count(), 3);
      await page.locator('.compare-col').last().scrollIntoViewIfNeeded();
      await snap('compareThree');
      await page.keyboard.press('Escape');
      await tap('#clearCompareTrayBtn');
    }
    console.log(name, 'checked');
  } catch (error) {
    failures.push(name + ' ' + error.message.slice(0, 400));
    await snap(name + 'Error');
  } finally { await page.close(); }
}
try {
  for (let i = 0; i < routes.length; i += 3) await Promise.all(routes.slice(i,i+3).map(testRoute));
} finally { await browser.close(); }
console.log(passed + '/' + widths.length * routes.length + ' layouts passed');
if (failures.length) { console.error(failures.join('\n')); process.exitCode = 1; }
