// Unit tests for the store-only ZIP writer. Pure, runs under Node.
// Run: node --test test/zip.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import zip from '../content/zip.js';

const { buildZip, crc32 } = zip;

test('crc32 matches the known value for "hello"', () => {
  const bytes = new TextEncoder().encode('hello');
  assert.equal(crc32(bytes), 0x3610a686);
});

test('buildZip produces an archive unzip can verify and read', () => {
  const files = [
    { name: 'recording.md', bytes: new TextEncoder().encode('# Hello\n') },
    { name: 'images/step-01.jpg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]) },
  ];
  const archive = buildZip(files);
  const dir = mkdtempSync(join(tmpdir(), 'redoo-zip-'));
  const zipPath = join(dir, 'out.zip');
  writeFileSync(zipPath, Buffer.from(archive));

  const integrity = execFileSync('unzip', ['-t', zipPath], { encoding: 'utf8' });
  assert.match(integrity, /No errors detected/);

  const listing = execFileSync('unzip', ['-l', zipPath], { encoding: 'utf8' });
  assert.match(listing, /recording\.md/);
  assert.match(listing, /images\/step-01\.jpg/);

  const md = execFileSync('unzip', ['-p', zipPath, 'recording.md'], { encoding: 'utf8' });
  assert.equal(md, '# Hello\n');
});
