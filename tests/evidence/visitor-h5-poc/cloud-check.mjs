// SPIKE ONLY: isolated headless check against the temporary public HTTPS service.
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { launchHeadlessBrowser } from '../plain-card-20261128/visual-headless-helper.mjs';

const url = 'https://visitor-h5-poc-357656-11-1545163721.sh.run.tcloudbase.com/c/4U8L2mBtvUci';
const out = fileURLToPath(new URL('./visual-cloud/', import.meta.url));
await mkdir(out, { recursive: true });
const browser = await launchHeadlessBrowser({ width: 390, height: 844 });
try {
  const page = await browser.newPage();
  const click = selector => page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.click()`);
  const shot = async name => page.screenshot(join(out, name + '.png'));
  await page.navigate(url);
  await page.waitFor('!!document.querySelector(".vp-hero")', 15000);
  const origin = await page.evaluate('location.origin');
  if (origin !== 'https://visitor-h5-poc-357656-11-1545163721.sh.run.tcloudbase.com') throw new Error('unexpected origin: ' + origin);
  const homeText = await page.evaluate('document.querySelector("#vh-main")?.innerText || ""');
  for (const expected of ['LIN STUDIO', '女装作品集', '风格方向', '作品分类', '精选主打', '作品说明']) {
    if (!homeText.includes(expected)) throw new Error('cloud home missing: ' + expected);
  }
  await shot('home-390');
  await click('[data-vh-tab="products"]');
  await page.waitFor('document.querySelectorAll(".vp-product").length === 6', 15000);
  await page.evaluate('sessionStorage.clear()');
  await click('[data-vh-tab="contact"]');
  await page.waitFor('!!document.querySelector(".vh-lock-copy")', 10000);
  await click('[data-vh-unlock]');
  await page.waitFor('!!document.querySelector(".vh-questionnaire")', 10000);
  await click('.vh-questionnaire [data-vh-purpose="了解资料"]');
  await page.evaluate(`(() => { const form = document.querySelector('.vh-questionnaire'); form.elements.message.value = '公网 HTTPS 浏览器检查'; })()`);
  await click('.vh-questionnaire [type=submit]');
  await page.waitFor('!!document.querySelector(".vp-contact-card:not(.vh-locked-card)")', 15000);
  const phone = await page.evaluate('document.querySelector(".vp-contact-phone")?.textContent');
  const contactName = await page.evaluate('document.querySelector(".vp-contact-card h2")?.textContent');
  const contactTitle = await page.evaluate('document.querySelector(".vp-contact-card header small")?.textContent');
  if (contactName !== '林然' || contactTitle !== '主理人 · 独立女装设计') throw new Error('cloud contact mismatch: ' + JSON.stringify({ contactName, contactTitle }));
  await shot('contact-unlocked-390');
  await click('[data-vh-poster]');
  await page.waitFor('!!document.querySelector(".vh-poster-image")', 15000);
  await page.waitFor('(() => { const img = document.querySelector(".vh-poster-image"); return img && img.complete && img.naturalWidth > 0; })()', 15000);
  const poster = await page.evaluate(`(() => {
    const img = document.querySelector('.vh-poster-image');
    return { width: img.naturalWidth, height: img.naturalHeight, dataPng: img.src.startsWith('data:image/png;base64,'), bytes: img.src.length };
  })()`);
  await shot('poster-390');
  if (phone !== '138 0013 8000' || poster.width !== 750 || poster.height !== 1200 || !poster.dataPng) throw new Error('cloud browser check failed: ' + JSON.stringify({ phone, poster }));
  if (page.exceptions.length) throw new Error('JS exceptions: ' + page.exceptions.join(' | '));
  const result = { ok: true, url, origin, phone, poster, expectedQrUrl: origin + '/c/4U8L2mBtvUci', exceptions: page.exceptions.length };
  await writeFile(join(out, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  await browser.close();
}
