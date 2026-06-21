// Unit tests for the Markdown export renderer. Pure function, runs under Node.
// Run: node --test test/markdown.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import markdown from '../content/markdown.js';

const { fromExport, describeStep } = markdown;

const FIXTURE = {
  tool: 'redoo-recorder',
  version: 1,
  app: { origin: 'https://app.example.com', title: 'Orders', viewport: { w: 1440, h: 900 } },
  recordedAt: '2026-06-11T20:15:00.000Z',
  startUrl: 'https://app.example.com/orders',
  finalNote: "Bug: delete button doesn't remove the row\nClicking Delete flashes but the row stays.",
  instructions: 'Reproduce this bug…',
  steps: [
    { step: 1, action: 'navigation', url: 'https://app.example.com/orders', trigger: 'start' },
    { step: 2, action: 'input', selector: 'input[name="pwd"]', value: '***', element: { tag: 'input', text: '' } },
    { step: 3, action: 'keypress', key: 'Enter', selector: 'input[name="pwd"]' },
    {
      step: 4,
      action: 'click',
      selector: '[data-testid="delete-42"]',
      fallbackSelectors: ['#orders > tr:nth-of-type(2) button'],
      element: { tag: 'button', text: 'Delete' },
      comment: "this button doesn't remove the row",
    },
  ],
};

test('title is the first line of finalNote; rest becomes the intro', () => {
  const md = fromExport(FIXTURE);
  assert.match(md, /^# Bug: delete button doesn't remove the row$/m);
  assert.match(md, /^Clicking Delete flashes but the row stays\.$/m);
});

test('metadata line shows host, viewport and date', () => {
  const md = fromExport(FIXTURE);
  assert.match(md, /^\*\*App:\*\* app\.example\.com · 1440×900 · 2026-06-11$/m);
});

test('navigation renders relative path', () => {
  const md = fromExport(FIXTURE);
  assert.match(md, /^1\. \*\*Go to\*\* \/orders$/m);
});

test('input value is rendered (passwords already masked upstream)', () => {
  const md = fromExport(FIXTURE);
  assert.match(md, /^2\. \*\*Type\*\* "\*\*\*" into `input\[name="pwd"\]`$/m);
});

test('keypress has no selector', () => {
  const md = fromExport(FIXTURE);
  assert.match(md, /^3\. \*\*Press Enter\*\*$/m);
});

test('click shows label, selector, fallback sub-line and comment', () => {
  const md = fromExport(FIXTURE);
  assert.match(md, /^4\. \*\*Click\*\* "Delete" — `\[data-testid="delete-42"\]`$/m);
  assert.match(md, /^ {3}- fallback: `#orders > tr:nth-of-type\(2\) button`$/m);
  assert.match(md, /^ {3}> 💬 this button doesn't remove the row$/m);
});

test('falls back to a generic title when finalNote is empty', () => {
  const md = fromExport({ ...FIXTURE, finalNote: '' });
  assert.match(md, /^# Click-path recording on app\.example\.com$/m);
});

test('derives host and relative path from startUrl when app.origin is absent', () => {
  const md = fromExport({
    ...FIXTURE,
    app: { title: 'Orders', viewport: { w: 1440, h: 900 } },
  });
  assert.match(md, /^\*\*App:\*\* app\.example\.com · 1440×900 · 2026-06-11$/m);
  assert.match(md, /^1\. \*\*Go to\*\* \/orders$/m);
});

test('describeStep gives a plain label per action type', () => {
  assert.equal(describeStep(FIXTURE.steps[0], 'https://app.example.com'), 'Go to /orders');
  assert.equal(describeStep(FIXTURE.steps[1]), 'Type "***" into input[name="pwd"]');
  assert.equal(describeStep(FIXTURE.steps[2]), 'Press Enter');
  assert.equal(describeStep(FIXTURE.steps[3], 'https://app.example.com'), 'Click "Delete"');
});
