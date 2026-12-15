// SPIKE ONLY: isolated headless Chromium check for /c/:slug (320/390/430).
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { launchHeadlessBrowser } from '../plain-card-20261128/visual-headless-helper.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const out = join(root, 'tests/evidence/visitor-h5-poc/visual');
await mkdir(out, { recursive: true });
const access = JSON.parse(await readFile(join(root, '.tmp/visitor-h5-poc/access.json'), 'utf8'));
const url = access.local;
const results = [], screenshots = [];
const browser = await launchHeadlessBrowser({ width: 390, height: 844 });
try {
  for (const width of [320, 390, 430]) {
    const page = await browser.newPage();
    const click = selector => page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.click()`);
    const wait = (expression, timeout = 10000) => page.waitFor(expression, timeout);
    const shot = async name => { await page.screenshot(join(out, name + '.png')); screenshots.push(name); };
    const layout = async label => {
      const value = await page.evaluate(() => ({
        width: innerWidth, doc: document.documentElement.scrollWidth,
        scroll: document.querySelector('#vh-main')?.scrollWidth, client: document.querySelector('#vh-main')?.clientWidth,
        tabs: document.querySelectorAll('.vh-tab').length,
      }));
      if (value.doc > value.width + 1) throw new Error(`horizontal overflow (${label}): ${JSON.stringify(value)}`);
      if (value.scroll > value.client + 1) throw new Error(`main overflow (${label}): ${JSON.stringify(value)}`);
      return value;
    };
    await page.setViewport(width, 844);
    await page.navigate(url);
    await wait('!!document.querySelector(".vp-hero")');
    await page.evaluate('sessionStorage.clear()');
    await wait('document.querySelectorAll(".vh-tab").length === 3');
    results.push({ width, label: 'home', ...(await layout('home')) });
    await shot(`home-${width}`);

    await click('[data-vh-tab="products"]');
    await wait('document.querySelectorAll(".vp-product").length === 4');
    results.push({ width, label: 'products', ...(await layout('products')) });
    await shot(`products-${width}`);
    await click('.vp-product');
    await wait('!!document.querySelector(".vp-detail")');
    await layout('detail');
    await click('[data-vp-back]');
    await wait('document.querySelectorAll(".vp-product").length === 4');

    await click('[data-vh-tab="home"]');
    await wait('!!document.querySelector(".vp-hero")');
    await click('[data-vp-contact]');
    await wait('!!document.querySelector(".vh-lock-copy")');
    results.push({ width, label: 'contact-locked', ...(await layout('contact-locked')) });
    await shot(`contact-locked-${width}`);

    await click('[data-vh-unlock]');
    await wait('!!document.querySelector(".vh-questionnaire")');
    await layout('questionnaire');
    await shot(`questionnaire-${width}`);
    await click('.vh-questionnaire [type=submit]');
    await wait('!!document.querySelector(".vh-questionnaire .form-error")');
    const validation = await page.evaluate('document.querySelector(".vh-questionnaire .form-error")?.textContent');
    await click('.vh-questionnaire [data-vh-purpose="了解资料"]');
    await page.evaluate(`(() => { const form = document.querySelector('.vh-questionnaire'); form.elements.message.value = '想了解起订量与交期'; form.elements.contact.value = '微信 visitor-test'; })()`);
    await click('.vh-questionnaire [type=submit]');
    await wait('!!document.querySelector(".vp-contact-card:not(.vh-locked-card)")');
    const contact = await page.evaluate(`(() => ({
      phone: document.querySelector('.vp-contact-phone')?.textContent,
      wechat: [...document.querySelectorAll('.vp-contact-info p')].map(p => p.textContent).join(' | '),
      qr: document.querySelector('.vp-qr')?.complete && document.querySelector('.vp-qr')?.naturalWidth > 0,
    }))()`);
    results.push({ width, label: 'contact-unlocked', validation, ...contact });
    await shot(`contact-unlocked-${width}`);

    if (width === 390) {
      await page.navigate(url);
      await wait('!!document.querySelector(".vp-hero")');
      await click('[data-vh-tab="contact"]');
      await wait('!!document.querySelector(".vp-contact-card:not(.vh-locked-card)")');
      results.push({ width, label: 'contact-persisted-after-reload', ok: true });
    }

    await click('[data-vh-poster]');
    await wait('!!document.querySelector(".vh-poster-image")', 15000);
    await page.waitFor('(() => { const img = document.querySelector(".vh-poster-image"); return img && img.complete && img.naturalWidth > 0; })()', 15000);
    const poster = await page.evaluate(`(async () => {
      const img = document.querySelector('.vh-poster-image');
      const canvas = document.createElement('canvas'); canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d'); ctx.drawImage(img, 0, 0);
      const left = ctx.getImageData(48, 930, 440, 240).data;
      let darkLeft = 0, nonWhite = 0;
      for (let i = 0; i < left.length; i += 4) { const v = left[i] + left[i+1] + left[i+2]; if (v < 200) darkLeft++; if (v < 720) nonWhite++; }
      const qr = ctx.getImageData(512, 942, 190, 190).data;
      let darkQr = 0;
      for (let i = 0; i < qr.length; i += 4) if (qr[i] + qr[i+1] + qr[i+2] < 200) darkQr++;
      return { width: img.naturalWidth, height: img.naturalHeight, dataPng: img.src.startsWith('data:image/png;base64,'), darkLeft, nonWhite, darkQr };
    })()`);
    if (poster.width !== 750 || poster.height !== 1200 || !poster.dataPng || poster.darkLeft < 500 || poster.darkQr < 3000) throw new Error('poster check failed: ' + JSON.stringify(poster));
    results.push({ width, label: 'poster', ...poster });
    await shot(`poster-${width}`);
    if (page.exceptions.length) throw new Error(`JS exceptions at ${width}: ` + page.exceptions.join(' | '));
    await page.close();
  }
  await writeFile(join(root, 'tests/evidence/visitor-h5-poc/browser-results.json'), JSON.stringify({ url, screenshots, results }, null, 2));
  console.log(JSON.stringify({ ok: true, screenshots: screenshots.length, checks: results.length, poster: results.find(r => r.label === 'poster') }, null, 2));
} finally {
  await browser.close();
}
