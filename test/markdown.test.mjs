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

const withShot = (id) => ({
  ...FIXTURE,
  steps: [...FIXTURE.steps.slice(0, 3), { ...FIXTURE.steps[3], shot: { id } }],
});

test('default output is unchanged — no image lines', () => {
  const md = fromExport(FIXTURE);
  assert.doesNotMatch(md, /!\[/);
});

test('embed mode renders an inline data-URL image for a click step with a shot', () => {
  const md = fromExport(withShot('abc'), {
    images: 'embed',
    imageMap: { abc: 'data:image/jpeg;base64,XXXX' },
  });
  assert.match(md, /^ {3}!\[Step 4 screenshot\]\(data:image\/jpeg;base64,XXXX\)$/m);
});

test('files mode references images/step-NN.jpg', () => {
  const md = fromExport(withShot('abc'), {
    images: 'files',
    imageMap: { abc: 'data:image/jpeg;base64,XXXX' },
  });
  assert.match(md, /^ {3}!\[Step 4 screenshot\]\(images\/step-04\.jpg\)$/m);
});

test('a shot missing from imageMap (e.g. removed) produces no image line', () => {
  const md = fromExport(withShot('abc'), { images: 'files', imageMap: {} });
  assert.doesNotMatch(md, /images\/step-/);
});

test('issues render as Error lines under their step, with a summary up top', () => {
  const data = structuredClone(FIXTURE);
  data.steps[3].issues = [
    { kind: 'network', method: 'DELETE', url: 'https://app.example.com/api/orders/42', status: 500, count: 1 },
    { kind: 'exception', message: 'TypeError: row is undefined', source: 'https://app.example.com/app.js:9:3', count: 2 },
  ];
  data.steps[3].issuesDropped = 4;
  const md = fromExport(data);
  assert.match(md, /^\*\*Errors captured:\*\* 2, right after step 4$/m);
  assert.match(md, /^   - \*\*Error:\*\* Request DELETE \/api\/orders\/42 returned 500$/m);
  assert.match(md, /^   - \*\*Error:\*\* Uncaught TypeError: row is undefined at \/app\.js:9:3 \(×2\)$/m);
  assert.match(md, /^   - \*\*Error:\*\* …and 4 more$/m);
});

test('no error summary when nothing went wrong', () => {
  assert.doesNotMatch(fromExport(FIXTURE), /Errors captured/);
});

test('lost-access and back navigations read naturally', () => {
  assert.equal(describeStep({ action: 'navigation', trigger: 'lost', url: null }), 'Left for another site (not recorded there)');
  assert.equal(
    describeStep({ action: 'navigation', trigger: 'back', url: 'https://app.example.com/a' }, 'https://app.example.com'),
    'Go back to /a'
  );
});
