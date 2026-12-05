// Render the actual agreement component to a backend-free visual preview.
// Run from any directory: node frontend/scripts/build-agreement-preview.cjs
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
process.env.NODE_PATH = path.join(root, 'node_modules');
require('node:module').Module._initPaths();
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'vikka-agreement-'));
try {
  for (const relative of ['lib/rental-agreement.ts', 'components/RentalAgreementPanel.tsx']) {
    const output = ts.transpileModule(fs.readFileSync(path.join(root, 'src', relative), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 } }).outputText;
    const dest = path.join(temporary, relative.replace(/\.tsx?$/, '.js'));
    fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, output);
  }
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { RentalAgreementPanel } = require(path.join(temporary, 'components/RentalAgreementPanel.js'));
  const { RENTAL_AGREEMENT_VERSION, RENTAL_AGREEMENT_CLAUSES } = require(path.join(temporary, 'lib/rental-agreement.js'));
  const markup = renderToStaticMarkup(React.createElement(RentalAgreementPanel, { agreement: { version: RENTAL_AGREEMENT_VERSION, clauses: RENTAL_AGREEMENT_CLAUSES, item: 'Camera rental — example', pickup_date: '2026-12-10', return_date: '2026-12-12', guarantee: 'Temporary custody of NIC until item return (where permitted)', daily_price: 500, total: 1000 }, compact: true, checked: false, onChange: () => {} }));
  const sourceCss = fs.readFileSync(path.join(root, 'src/index.css'), 'utf8');
  const css = sourceCss.slice(sourceCss.indexOf('/* Versioned rental consent:'));
  const html = `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Vikka — Rental agreement preview</title><style>
  :root{--ink:#183b33;--muted:#657d75;--primary:#166858}*{box-sizing:border-box}body{margin:0;background:#eef4f1;color:var(--ink);font-family:Arial,sans-serif;line-height:1.6}main{width:min(100% - 32px,640px);margin:32px auto}.brand{font-size:22px;font-weight:800}.preview-note{font-size:13px;color:var(--muted)}.badge{font-size:12px;background:white;padding:4px 9px;border-radius:20px}.step-label{color:var(--primary);font-weight:700}button{width:100%;padding:16px;border:0;border-radius:12px;background:var(--primary);color:white;font-size:16px;font-weight:bold}button:disabled{opacity:.45}a{color:var(--primary)}${css}</style></head><body><main><div class="brand">Vikka.lk</div><p class="preview-note">DESIGN PREVIEW · Example item and dates. This page does not create a request, store consent or collect any identity information.</p><h1>Review your rental</h1><p><strong>Camera rental — example</strong><br>Pickup: 10 Dec 2026 · Return: 12 Dec 2026<br>Total: Rs. 1,000<br>Guarantee: Temporary custody of NIC until item return (where permitted)</p>${markup}<button id="preview-send" disabled>Send request — preview only</button><p id="preview-status" role="status"></p><p><a href="/">Back to the live marketplace</a></p></main><script>const checkbox=document.querySelector('input[type=checkbox]');const button=document.getElementById('preview-send');checkbox.addEventListener('change',()=>{button.disabled=!checkbox.checked});button.addEventListener('click',()=>{document.getElementById('preview-status').textContent='Visual preview only. Nothing was submitted. Use an approved listing in the marketplace to make a real request.'});</script></body></html>`;
  fs.mkdirSync(path.join(root, 'public'), { recursive: true }); fs.writeFileSync(path.join(root, 'public/agreement-preview.html'), html);
  const terms = renderToStaticMarkup(React.createElement('article', null,
    React.createElement('h1', null, 'Rental Agreement'),
    React.createElement('p', null, `Version: ${RENTAL_AGREEMENT_VERSION}. Applies to the item, pickup and return dates, price and guarantee displayed in your rental request. This agreement is separate from the Privacy Policy.`),
    React.createElement('ol', null, RENTAL_AGREEMENT_CLAUSES.map((clause, index) => React.createElement('li', { key: index }, clause))),
    React.createElement('p', null, 'Both customer and owner must explicitly accept. Your selected guarantee, rental details, agreement version, terms and acceptance timestamps are saved with the request. Never upload ID numbers or ID photos. Identity-document custody is only an option where permitted by law and the issuing institution; Vikka has not verified that permission.'),
    React.createElement('p', null, 'Close this tab to return to your rental request.'),
    React.createElement('a', { href: '/' }, 'Back to marketplace')));
  fs.writeFileSync(path.join(root, 'public/rental-agreement.html'), `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Rental Agreement — Vikka</title><style>body{margin:0;background:#f6faf8;color:#183b33;font:16px/1.75 system-ui,sans-serif}main{max-width:760px;margin:40px auto;padding:0 24px}li{margin-bottom:18px}a{color:#166858}</style></head><body><main>${terms}</main></body></html>`);

} finally { fs.rmSync(temporary, { recursive: true, force: true }); }
