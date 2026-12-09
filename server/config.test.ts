import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTrustProxyHops } from './config.ts';

test('defaults to no trusted proxies and parses configured hop counts', () => {
  assert.equal(parseTrustProxyHops(undefined), 0);
  assert.equal(parseTrustProxyHops('  '), 0);
  assert.equal(parseTrustProxyHops('0'), 0);
  assert.equal(parseTrustProxyHops('2'), 2);
});

test('rejects invalid trusted proxy hop counts', () => {
  for (const value of ['-1', '1.5', '01', 'true', '9007199254740992']) {
    assert.throws(() => parseTrustProxyHops(value), /TRUST_PROXY_HOPS/);
  }
});
