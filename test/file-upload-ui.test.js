const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

const server = read('server.js');
const uploadCss = read('public/css/file-upload.css');
const uploadJs = read('public/js/file-upload.js');
const corepayHtml = read('corepay/index.html');

test('all server-served HTML pages receive the shared upload assets', () => {
    assert.match(server, /function injectFileUploadAssets\(html\)/);
    assert.match(server, /public\/css\/file-upload\.css\?v=\$\{FILE_UPLOAD_ASSET_VERSION\}/);
    assert.match(server, /public\/js\/file-upload\.js\?v=\$\{FILE_UPLOAD_ASSET_VERSION\}/);
    assert.match(server, /function injectSharedPageAssets\(html\)[\s\S]*injectFileUploadAssets\(injectSiteTitleScript\(html\)\)/);
    assert.match(server, /\.send\(injectSharedPageAssets\(html\)\)/);
});

test('upload controls match the dashed drop area and gradient button reference', () => {
    assert.match(uploadCss, /border:\s*2px dashed/);
    assert.match(uploadCss, /linear-gradient\(100deg,\s*#4387f5,\s*#9255f6\)/);
    assert.match(uploadJs, /No file chosen, yet!/);
    assert.match(uploadJs, /Choose a file/);
    assert.match(uploadJs, /app-file-upload-icon/);
});

test('COREPAY loads the shared upload control for its receipt field', () => {
    assert.match(corepayHtml, /file-upload\.css\?v=20261205-upload-control-1/);
    assert.match(corepayHtml, /file-upload\.js\?v=20261205-upload-control-1/);
    assert.match(corepayHtml, /id="receipt"[^>]*type="file"/);
});

test('file selection, accepted types, and dynamically added controls are preserved', () => {
    assert.match(uploadJs, /input\.addEventListener\('change'/);
    assert.match(uploadJs, /fileMatchesAccept\(file,\s*input\.accept\)/);
    assert.match(uploadJs, /input\.dispatchEvent\(new Event\('change',\s*\{\s*bubbles:\s*true\s*\}\)\)/);
    assert.match(uploadJs, /new MutationObserver/);
    assert.match(uploadJs, /input\.hidden \|\| input\.type !== 'file'/);
});
