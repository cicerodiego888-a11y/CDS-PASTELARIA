'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const server = fs.readFileSync(path.join(ROOT, 'backend/server.js'), 'utf8');
const electronCommon = fs.readFileSync(path.join(ROOT, 'electron-common.js'), 'utf8');
const packageJson = require(path.join(ROOT, 'package.json'));

test('B1: cache HTTP no boot não desativa cache globalmente', () => {
  assert.doesNotMatch(electronCommon, /disable-http-cache/);
  assert.match(server, /Cache-Control.*no-cache/s);
  assert.match(server, /public, max-age=86400/);
  assert.match(server, /private, max-age=3600/);
});

test('B2: routers já possuem lazy loading seguro preservado', () => {
  assert.match(server, /createLazyRouter\('miip'/);
  assert.match(server, /createLazyRouter\('auditoria'/);
  assert.match(server, /createLazyRouter\('backup'/);
  assert.doesNotMatch(server, /createLazyRouter\([^)]*fiscal/);
});

test('B3: compressão HTTP exclui SSE, downloads e binários', () => {
  assert.ok(String(packageJson.dependencies.compression).includes('1.8.'));
  assert.match(server, /app\.use\(compression/);
  assert.match(server, /threshold:\s*1024/);
  assert.match(server, /text\/event-stream/);
  assert.match(server, /application\/octet-stream/);
  assert.match(server, /\/api\/tef\/eventos/);
  assert.match(server, /\/api\/impressao/);
});
