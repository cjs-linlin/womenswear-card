import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateTargetConfiguration, TargetConfigurationError } from '../cloud/cloudbase-pg-mobile-concurrency.mjs';

const base = {
  CARD_TEST_BASE_URL: 'https://card-test.example.invalid',
  CARD_TEST_ENV_ID: 'test-env-isolated-001',
  CARD_TEST_CONFIRM: 'test-env-isolated-001',
  CARD_TEST_EXPECTED_HOST: 'card-test.example.invalid',
  CARD_TEST_ADMIN_USERNAME: 'synthetic-test-admin',
  CARD_TEST_ADMIN_PASSWORD: 'Synthetic-test-password-2026!',
};

test('cloud concurrency target guard accepts only an explicitly confirmed isolated HTTPS target', () => {
  const target = validateTargetConfiguration(base);
  assert.equal(target.baseOrigin, 'https://card-test.example.invalid');
  assert.equal(target.adminOrigin, target.baseOrigin);
  const loopback = validateTargetConfiguration({
    ...base, CARD_TEST_BASE_URL: 'http://127.0.0.1:18080', CARD_TEST_EXPECTED_HOST: '127.0.0.1:18080',
    CARD_TEST_ADMIN_ORIGIN: 'https://production.invalid',
  });
  assert.equal(loopback.adminOrigin, 'https://production.invalid');
});

test('cloud concurrency target guard refuses production, unconfirmed, insecure and path-bearing targets', () => {
  const rejected = [
    { ...base, CARD_TEST_ENV_ID: 'ethnic-takin-d0ggi8k3n6caca438', CARD_TEST_CONFIRM: 'ethnic-takin-d0ggi8k3n6caca438' },
    { ...base, CARD_TEST_BASE_URL: 'https://card.zisen.work', CARD_TEST_EXPECTED_HOST: 'card.zisen.work' },
    { ...base, CARD_TEST_BASE_URL: 'https://card-serve-357656-11-1545163721.sh.run.tcloudbase.com',
      CARD_TEST_EXPECTED_HOST: 'card-serve-357656-11-1545163721.sh.run.tcloudbase.com' },
    { ...base, CARD_TEST_CONFIRM: 'other-env' },
    { ...base, CARD_TEST_EXPECTED_HOST: 'other.example.invalid' },
    { ...base, CARD_TEST_BASE_URL: 'http://card-test.example.invalid' },
    { ...base, CARD_TEST_BASE_URL: 'https://card-test.example.invalid/path' },
    { ...base, CARD_TEST_ADMIN_ORIGIN: 'https://card.zisen.work',
      CARD_TEST_BASE_URL: 'https://card-test.example.invalid' },
    { ...base, CARD_TEST_BASE_URL: undefined },
  ];
  for (const environment of rejected) {
    assert.throws(() => validateTargetConfiguration(environment), error =>
      error instanceof TargetConfigurationError && error.code === 'cloud_test_target_rejected');
  }
});
