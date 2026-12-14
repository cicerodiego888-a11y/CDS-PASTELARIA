const { app, BrowserWindow } = require('electron');
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-features', 'UseSkiaRenderer');
app.commandLine.appendSwitch('disable-http-cache');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 400, height: 300 });
  await win.loadURL('http://127.0.0.1:3999/tmp-cdsinho-harness.html');
  await new Promise(r => setTimeout(r, 1500));
  const res = await win.webContents.executeJavaScript(`(async function(){
    const out = {};
    try {
      const r = await fetch('/assets/cdsinho/model/cdsinho.glb');
      out.fetchStatus = r.status; out.fetchLen = r.headers.get('content-length');
      const b = await r.arrayBuffer(); out.fetchBytes = b.byteLength;
    } catch(e) { out.fetchErro = String(e); }
    try {
      out.xhr = await new Promise((resolve) => {
        const x = new XMLHttpRequest();
        x.open('GET', '/assets/cdsinho/model/cdsinho.glb', true);
        x.responseType = 'arraybuffer';
        x.onload = () => resolve({ status: x.status, bytes: x.response ? x.response.byteLength : -1 });
        x.onerror = (e) => resolve({ erro: 'onerror', type: e.type });
        x.onabort = () => resolve({ erro: 'onabort' });
        x.ontimeout = () => resolve({ erro: 'ontimeout' });
        x.send(null);
      });
    } catch(e) { out.xhrErro = String(e); }
    return out;
  })()`);
  console.log('XHRTEST', JSON.stringify(res));
  app.exit(0);
});
