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
    await page.evaluate('sessionStorage.clear(); localStorage.clear();');
    await page.navigate(url);
    await wait('!!document.querySelector(".vp-hero")');
    await wait('document.querySelectorAll(".vh-tab").length === 3');
    const homeText = await page.evaluate('document.querySelector("#vh-main")?.innerText || ""');
    for (const expected of ['LIN STUDIO', '女装作品集', '记录剪裁、面料与日常穿着的女装作品。', '风格方向', '极简剪裁', '作品分类', '外套', '衬衫', '连衣裙', '精选主打', '挺括白衬衫', '作品说明', '独立女装 · 极简日常']) {
      if (!homeText.includes(expected)) throw new Error(`home missing content: ${expected}`);
    }
    const tabs = await page.evaluate('[...document.querySelectorAll(".vh-tab")].map(button => button.textContent.trim())');
    if (tabs.join('/') !== '首页/款式/联系') throw new Error('unexpected tabs: ' + tabs.join('/'));
    results.push({ width, label: 'home', ...(await layout('home')) });
    await shot(`home-${width}`);

    await click('[data-vh-tab="products"]');
    await wait('document.querySelectorAll(".vp-product").length === 6');
    const productsText = await page.evaluate('document.querySelector("#vh-main")?.innerText || ""');
    for (const expected of ['挺括白衬衫', '直线廓形外套', '轻盈长裙', '短款西装', '柔和针织衫', '垂感衬衫裙']) {
      if (!productsText.includes(expected)) throw new Error(`products missing content: ${expected}`);
    }
    results.push({ width, label: 'products', ...(await layout('products')) });
    await shot(`products-${width}`);
    await page.evaluate(`([...document.querySelectorAll('.vp-product')].find(button => button.innerText.includes('挺括白衬衫')))?.click()`);
    await wait('!!document.querySelector(".vp-detail")');
    const detailText = await page.evaluate('document.querySelector(".vp-detail")?.innerText || ""');
    for (const expected of ['挺括白衬衫', '衬衫', '高支棉质面料', '面料：高支棉质', '剪裁：直身廓形']) {
      if (!detailText.includes(expected)) throw new Error(`detail missing content: ${expected}`);
    }
    await layout('detail');
    await click('[data-vh-favorite]');
    await wait('document.querySelector("[data-vh-favorite]")?.getAttribute("aria-pressed") === "true"');
    results.push({ width, label: 'detail-favorite', ok: true });
    await shot(`detail-${width}`);
    await click('[data-vp-back]');
    await wait('document.querySelectorAll(".vp-product").length === 6');

    await click('[data-vh-tab="contact"]');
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
      name: document.querySelector('.vp-contact-card h2')?.textContent,
      subtitle: document.querySelector('.vp-contact-card header small')?.textContent,
      phone: document.querySelector('.vp-contact-phone')?.textContent,
      wechat: [...document.querySelectorAll('.vp-contact-info p')].map(p => p.textContent).join(' | '),
      qr: document.querySelector('.vp-qr')?.complete && document.querySelector('.vp-qr')?.naturalWidth > 0,
      favorites: document.querySelector('.vh-favorites')?.innerText || '',
    }))()`);
    if (contact.name !== '林然' || contact.subtitle !== '主理人 · 独立女装设计' || contact.phone !== '138 0013 8000' || !contact.wechat.includes('lin_studio') || !contact.favorites.includes('挺括白衬衫')) throw new Error('contact content mismatch: ' + JSON.stringify(contact));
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
