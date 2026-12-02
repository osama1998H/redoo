// Unit tests for diagnostics normalization, redaction and merging.
// Run: node --test test/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import diag from '../content/diagnostics.js';

const { normalize, addIssue, countIssues, describeIssue, redactUrl, redactText, MAX_ISSUES_PER_STEP } = diag;
const ORIGIN = 'https://app.example.com';

test('redactUrl masks secret-looking query keys and keeps ordinary ones', () => {
  const out = redactUrl('https://app.example.com/api/orders?page=2&access_token=abc123&apiKey=zzz');
  assert.equal(out, 'https://app.example.com/api/orders?page=2&access_token=REDACTED&apiKey=REDACTED');
});

test('redactUrl masks long opaque values even under innocent keys', () => {
  const out = redactUrl('https://x.test/cb?state=ok&x=AbCdEfGhIjKlMnOpQrStUvWxYz012345');
  assert.match(out, /state=ok/);
  assert.match(out, /x=REDACTED/);
});

test('redactUrl strips userinfo and redacts hash params', () => {
  const out = redactUrl('https://bob:hunter2@x.test/#access_token=secret&type=bearer');
  assert.ok(!out.includes('bob') && !out.includes('hunter2'));
  assert.match(out, /#access_token=REDACTED&type=bearer$/);
});

test('redactUrl resolves relative URLs against a base', () => {
  assert.equal(redactUrl('/api/x?id=4', ORIGIN + '/orders'), 'https://app.example.com/api/x?id=4');
});

test('redactText masks JWTs and bearer tokens', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop';
  assert.equal(redactText(`token ${jwt} bad`), 'token [redacted-jwt] bad');
  assert.equal(redactText('Authorization: Bearer abcdefghijkl'), 'Authorization: Bearer [redacted]');
});

test('normalize rejects unknown kinds and bounds long messages', () => {
  assert.equal(normalize({ kind: 'nope' }), null);
  const i = normalize({ kind: 'console', message: 'x'.repeat(2000) });
  assert.equal(i.message.length, 500);
  assert.equal(i.count, 1);
});

test('normalize redacts request URLs', () => {
  const i = normalize({ kind: 'network', method: 'post', url: '/api/login?password=pw', status: 500 }, ORIGIN);
  assert.equal(i.method, 'POST');
  assert.equal(i.url, 'https://app.example.com/api/login?password=REDACTED');
});

test('addIssue merges duplicates and caps distinct issues per step', () => {
  const step = {};
  const a = normalize({ kind: 'console', message: 'boom' });
  assert.equal(addIssue(step, a), 'added');
  assert.equal(addIssue(step, normalize({ kind: 'console', message: 'boom' })), 'merged');
  assert.equal(step.issues.length, 1);
  assert.equal(step.issues[0].count, 2);
  for (let k = 0; k < MAX_ISSUES_PER_STEP + 5; k++) addIssue(step, normalize({ kind: 'console', message: `m${k}` }));
  assert.equal(step.issues.length, MAX_ISSUES_PER_STEP);
  assert.equal(step.issuesDropped, 6);
  assert.equal(countIssues([step, {}]), MAX_ISSUES_PER_STEP);
});

test('describeIssue renders each kind as one readable line', () => {
  assert.equal(
    describeIssue({ kind: 'network', method: 'POST', url: ORIGIN + '/api/orders/42', status: 500, statusText: 'Internal Server Error' }, ORIGIN),
    'Request POST /api/orders/42 returned 500 Internal Server Error'
  );
  assert.equal(
    describeIssue({ kind: 'network', method: 'GET', url: 'https://cdn.test/x.json', message: 'Failed to fetch', count: 3 }, ORIGIN),
    'Request GET https://cdn.test/x.json failed: Failed to fetch (×3)'
  );
  assert.equal(
    describeIssue({ kind: 'network', method: 'GET', url: ORIGIN + '/orders', status: 502, document: true }, ORIGIN),
    'Page load GET /orders returned 502'
  );
  assert.equal(
    describeIssue({ kind: 'exception', message: 'TypeError: x is undefined', source: ORIGIN + '/app.js:12:5' }, ORIGIN),
    'Uncaught TypeError: x is undefined at /app.js:12:5'
  );
  assert.equal(describeIssue({ kind: 'rejection', message: 'Error: nope' }), 'Unhandled promise rejection: Error: nope');
  assert.equal(describeIssue({ kind: 'resource', tag: 'img', url: ORIGIN + '/logo.png' }, ORIGIN), "Couldn't load <img> /logo.png");
  assert.equal(describeIssue({ kind: 'console', message: 'oops' }), 'console.error: oops');
});

test('redactUrl catches camelCase and prefixed secret keys', () => {
  const out = redactUrl('https://x.test/a?authToken=abc&accessToken=def&clientSecret=ghi&author=bob&page=2');
  assert.equal(out, 'https://x.test/a?authToken=REDACTED&accessToken=REDACTED&clientSecret=REDACTED&author=bob&page=2');
});

test('redactUrl redacts hash-router query strings', () => {
  assert.equal(redactUrl('https://x.test/#/reset?token=abc&step=2'), 'https://x.test/#/reset?token=REDACTED&step=2');
});

test('redactUrl keeps search terms, slugs and UUIDs', () => {
  const url = 'https://x.test/p?q=how-to-reset-my-password-2024&id=123e4567-e89b-12d3-a456-426614174000';
  assert.equal(redactUrl(url), url);
});

test('normalize collapses multi-line messages to one line', () => {
  assert.equal(normalize({ kind: 'console', message: 'Warning: x\n    in Foo\n    in Bar' }).message, 'Warning: x in Foo in Bar');
});
