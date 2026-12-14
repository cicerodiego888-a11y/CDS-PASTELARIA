const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const DIR = path.join(__dirname, 'shots');
const files = fs.readdirSync(DIR).filter(f => /^0\d-.*\.png$/.test(f)).sort();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 100, height: 100 });
  try {
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<html><body></body></html>'));
  } catch (e) { console.log('LOADERR', e.message); }
  const results = {};
  for (const f of files) {
    try {
      const b64 = fs.readFileSync(path.join(DIR, f)).toString('base64');
      const r = await win.webContents.executeJavaScript(`(async function(){
        try {
          const img = new Image();
          img.src = 'data:image/png;base64,${b64}';
          await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('img load fail')); });
          const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
          const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
          const d = ctx.getImageData(0, 0, c.width, c.height).data;
          let opaque = 0, hash = 0; const colors = new Set();
          for (let i = 0; i < d.length; i += 4) {
            if (d[i+3] > 10) { opaque++; colors.add((d[i]>>4)+','+(d[i+1]>>4)+','+(d[i+2]>>4)); }
            hash = (hash * 31 + d[i] + d[i+1]*3 + d[i+2]*7 + d[i+3]*11) >>> 0;
          }
          return JSON.stringify({ w: img.width, h: img.height, opaquePx: opaque,
            pct: +(100*opaque/(img.width*img.height)).toFixed(1),
            coresDistintas: colors.size, hash });
        } catch (e) { return JSON.stringify({ erro: String(e) }); }
      })()`);
      const obj = JSON.parse(r);
      results[f] = obj;
      console.log('ANALYZE', f, r);
    } catch (e) { console.log('ANALYZE', f, 'EXC', String(e)); }
  }
  fs.writeFileSync(path.join(DIR, 'analise-frames.json'), JSON.stringify(results, null, 1));
  app.exit(0);
});
