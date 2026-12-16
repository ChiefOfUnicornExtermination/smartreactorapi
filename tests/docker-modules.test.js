const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

function copiedSources() {
  const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  return [...dockerfile.matchAll(/^COPY\s+(?!--)(\S+)\s+\S+/gim)].map((m) =>
    path.resolve(root, m[1])
  );
}

function isCopied(file, sources) {
  return sources.some((src) => file === src || file.startsWith(src + path.sep));
}

test('every local module required from server.js is copied by the Dockerfile', () => {
  const sources = copiedSources();
  const seen = new Set();
  const queue = [path.join(root, 'server.js')];
  const missing = [];

  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (!isCopied(file, sources)) missing.push(path.relative(root, file));
    const code = fs.readFileSync(file, 'utf8');
    for (const m of code.matchAll(/require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) {
      const resolved = require.resolve(path.resolve(path.dirname(file), m[1]));
      queue.push(resolved);
    }
  }

  assert.deepStrictEqual(missing, [], `Not copied by Dockerfile: ${missing.join(', ')}`);
});
