'use strict';
// Preload do homolog: carrega o preload real do app e injeta a instrumentação
// no mundo principal ANTES dos scripts da página.
const fs = require('fs');
const path = require('path');
const { webFrame } = require('electron');

try {
  require(path.join(__dirname, '..', 'preload.js'));
} catch (e) {
  console.error('[homolog] preload real falhou:', e && e.message);
}

try {
  const src = fs.readFileSync(path.join(__dirname, 'init-script.js'), 'utf8');
  webFrame.executeJavaScript(src);
} catch (e) {
  console.error('[homolog] init script falhou:', e && e.message);
}
