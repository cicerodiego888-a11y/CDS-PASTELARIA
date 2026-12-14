'use strict';
// Backup controlado do banco oficial (VACUUM INTO = snapshot consistente com WAL).
const sqlite3 = require('sqlite3').verbose();
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SRC = 'C:/ProgramData/MercantilFiscal/dados/mercadao.db';
const DIR = 'C:/ProgramData/MercantilFiscal/dados/backups';
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const DEST = path.join(DIR, `backup_pre_s07_kds_${stamp}.db`);

const db = new sqlite3.Database(SRC);
db.exec(`VACUUM INTO '${DEST.replace(/\\/g, '/')}'`, (e) => {
  if (e) { console.log('VACUUM ERR', e.message); db.close(); process.exit(1); }
  console.log('BACKUP:', DEST);
  const b = new sqlite3.Database(DEST, sqlite3.OPEN_READONLY);
  b.get('PRAGMA integrity_check', (e2, r) => {
    console.log('integrity_check:', e2 ? e2.message : JSON.stringify(r));
    b.get('SELECT COUNT(*) AS n FROM pedidos', (e3, r3) => {
      b.get('SELECT COUNT(*) AS n FROM sqlite_master', (e4, r4) => {
        b.close(); db.close();
        const h = crypto.createHash('sha256').update(fs.readFileSync(DEST)).digest('hex');
        const sz = fs.statSync(DEST).size;
        console.log('SHA256:', h);
        console.log('SIZE:', sz);
        fs.writeFileSync(`${DEST}.sha256`, `${h}  ${path.basename(DEST)}\n`);
        console.log('pedidos no backup:', e3 ? e3.message : r3.n);
        console.log('objetos no backup:', e4 ? e4.message : r4.n);
        if (e2 || e3 || e4 || !r || String(r.integrity_check) !== 'ok') process.exit(1);
      });
    });
  });
});
