import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { installWx } from './scene-harness.mjs';
const require = createRequire(import.meta.url);
const favorites = require('../../src/miniprogram/lib/favorites.js');
const products = [{ id: 'one', sku: ' C123 ' }, { id: 'two', sku: 'C123' }, { id: 'empty', sku: ' ' }];
test('favorites store only effective IDs and isolate card plus publication revision', t => {
  const { storage } = installWx(t, () => ({}));
  assert.deepEqual(favorites.toggleFavorite('card-a', 'rev-1', 'one', products), ['one']);
  assert.deepEqual(favorites.toggleFavorite('card-a', 'rev-1', 'missing', products), ['one']);
  assert.deepEqual(favorites.readFavorites('card-a', 'rev-2', products), []);
  assert.deepEqual(favorites.readFavorites('card-b', 'rev-1', products), []);
  assert.deepEqual([...storage.values()], [['one']]);
  assert.deepEqual(favorites.reconcileFavorites('card-a', 'rev-1', products.slice(1)), []);
  favorites.toggleFavorite('card-a', 'rev-1', 'two', products);
  assert.deepEqual(favorites.clearFavorites('card-a', 'rev-1'), []);
  assert.deepEqual(favorites.readFavorites('card-a', 'rev-1', products), []);
});
test('copyable SKU selection obeys showCode, trims blanks and deduplicates', () => {
  assert.deepEqual(favorites.favoriteSkus(products, true), ['C123']);
  assert.deepEqual(favorites.favoriteSkus(products, false), []);
  assert.deepEqual(favorites.favoriteSkus([{ id: 'a' }, { id: 'b', sku: null }], true), []);
});
