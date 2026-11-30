import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openLocalMerchantStore } from '../../../../src/server/local-merchant-store.mjs';

const directory = await mkdtemp(join(tmpdir(), 'step5b-malformed-legacy-'));
const observations = [];
try {
  for (const [label, malformed] of [['array', '[]'], ['object-without-content', '{}'], ['string', '"invalid-snapshot"']]) {
    const filename = join(directory, label + '.sqlite');
    let store = openLocalMerchantStore(filename);
    const merchant = store.createMerchant('合成迁移数据');
    const template = store.saveTemplate(merchant.id, null, { name: '合成模板' });
    const card = store.publishCard(merchant.id, template.id);
    store.close(); store = null;
    const db = new DatabaseSync(filename);
    try {
      db.prepare('UPDATE card_publications SET snapshot = ? WHERE id = ?').run(malformed, card.revision);
      const before = db.prepare('SELECT snapshot FROM card_publications WHERE id = ?').get(card.revision).snapshot;
      let startupError = '', readError = '';
      try { store = openLocalMerchantStore(filename); } catch (error) { startupError = error.message; }
      if (store) {
        try { store.readPublishedCard(card.card, null); } catch (error) { readError = error.message; }
      }
      const after = db.prepare('SELECT snapshot FROM card_publications WHERE id = ?').get(card.revision).snapshot;
      observations.push({ label, startupAccepted: Boolean(store), snapshotChanged: before !== after,
        startupError, publicReadError: readError });
    } finally {
      store?.close(); db.close();
      for (const suffix of ['', '-wal', '-shm', '-journal']) await rm(filename + suffix, { force: true });
    }
  }
  const outputName = process.argv[2] || 'malformed-legacy-results.json';
  if (!/^[a-z0-9-]+\.json$/.test(outputName)) throw new Error('Expected a simple JSON evidence filename');
  await writeFile(new URL('./' + outputName, import.meta.url), JSON.stringify({ observations }, null, 2) + '\n');
  console.log(JSON.stringify({ observations }, null, 2));
} finally { await rmdir(directory); }
