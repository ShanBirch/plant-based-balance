const fs = require('node:fs');
const path = require('node:path');
const src = path.dirname(require.resolve('pdfjs-dist/package.json'));
const dest = path.resolve(__dirname, '../vendor/balance-pdf-6.5.438');
fs.mkdirSync(dest, { recursive:true });
for (const file of ['pdf.min.mjs','pdf.worker.min.mjs','pdf.renderer.min.mjs']) fs.copyFileSync(path.join(src,'legacy','build',file),path.join(dest,file));
for (const folder of ['cmaps','standard_fonts','wasm','iccs']) fs.cpSync(path.join(src,folder),path.join(dest,folder),{recursive:true});
fs.copyFileSync(path.join(src,'LICENSE'),path.join(dest,'LICENSE'));
