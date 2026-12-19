const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.EFESTUDY_QA_PLAYWRIGHT);
const qrcode = require(process.env.EFESTUDY_QA_QRCODE);
const html = (lesson, account = false) => `<!doctype html><meta name="viewport" content="width=device-width">${account ? '<meta name="efestudy-note-accounts" content="enabled">' : ''}
<link rel="stylesheet" href="annotations.css"><main class="${lesson ? 'deck' : 'hub-main'}" data-course-id="example-course" ${lesson ? `data-page-kind="slides" data-lesson-id="different-legacy-id:${lesson}:slides"` : ''}><h1>Example</h1></main><script src="annotations.js"></script>`;
(async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'efestudy-notes-ui-'));
  const scripts = await fs.readFile('templates/assets/annotations.js');
  const css = await fs.readFile('templates/assets/annotations.css');
  const decoder = await fs.readFile(process.env.EFESTUDY_QA_JSQR);
  const pairingCode = 'efestudy-notes-v1:' + 'A'.repeat(43);
  let session = false;
  let revision = { version: 0, notes: [] };
  let fail = false;
  const calls = [];
  const observed = 'a'.repeat(32);
  const server = http.createServer(async (req, res) => {
    const json = (body, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.url === '/annotations.js') return res.end(scripts);
    if (req.url === '/annotations.css') {
      res.writeHead(200, { 'Content-Type': 'text/css' });
      return res.end(css);
    }
    if (req.url === '/api/course-notes/qr-decoder.js') {
      calls.push([req.method, req.url]);
      res.writeHead(200, { 'Content-Type': 'application/javascript' });
      return res.end(decoder);
    }
    if (!req.url.startsWith('/api/')) return res.end(html(req.url.slice(1, 3), !req.url.includes('public')));
    const body = [];
    for await (const chunk of req) body.push(chunk);
    calls.push([req.method, req.url, req.headers['x-efestudy-account']]);
    if (req.url.endsWith('/session')) {
      if (req.method === 'POST') {
        assert.match(JSON.parse(Buffer.concat(body)).code, /^efestudy-notes-v1:[a-zA-Z0-9_-]{43}$/);
        session = true;
      }
      if (req.method === 'DELETE') session = false;
      return json(session ? { paired: true, account: observed } : { paired: false });
    }
    assert.equal(req.url, '/api/course-notes/notes?course=example-course');
    assert.equal(req.headers['x-efestudy-account'], observed);
    if (!session) return json({}, 401);
    if (req.method === 'PUT') {
      if (fail) return json({ error: 'revision' }, 409);
      const next = JSON.parse(Buffer.concat(body));
      assert.equal(next.version, revision.version);
      revision = { ...next, version: next.version + 1 };
    }
    return json(revision);
  });
  const start = () => new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ channel: 'chrome' });
  const context = await browser.newContext({ viewport: { width: 820, height: 1180 } });
  try {
    await start();
    const base = `http://127.0.0.1:${server.address().port}`;
    const a = await context.newPage(); a.setDefaultTimeout(8000);
    const errors = [];
    a.on('pageerror', e => errors.push(e.message));
    const panel = a.locator('#annot-course-notes');
    const btn = (label) => panel.getByRole('button', { name: label, exact: true });
    const text = (value) => panel.getByText(value, { exact: true });
    const input = panel.locator('#annot-course-note-text');
    const add = async (value) => {
      await btn('New note').click();
      await input.fill(value);
      await btn('Save').click();
      await btn(value).waitFor();
    };
    await a.goto(base + '/public.html');
    await a.getByRole('button', { name: 'Course notes', exact: true }).click();
    assert.equal(await btn('Account').count(), 0);
    await add('Device shows <em>plain text</em>');
    await add('Device note two');
    assert.equal(await panel.locator('em').count(), 0);
    assert.deepEqual(calls, []);
    const b = await context.newPage(); b.setDefaultTimeout(8000);
    await b.goto(base + '/L2.html');
    await b.getByRole('button', { name: 'Course notes', exact: true }).click();
    await b.getByRole('button', { name: 'Device note two' }).click();
    await b.getByRole('textbox', { name: 'Note', exact: true }).fill('Cross-tab update');
    await b.getByRole('button', { name: 'Save', exact: true }).click();
    await btn('Cross-tab update').waitFor();
    await btn('Cross-tab update').click();
    a.once('dialog', (dialog) => dialog.accept());
    await btn('Delete').click();
    await b.getByText('Note saved.', { exact: true }).waitFor({ state: 'hidden' });
    await b.getByRole('button', { name: 'Cross-tab update' }).waitFor({ state: 'hidden' });
    console.log('PASS HTTP Device: plain-text create/update/delete, same-course sharing, cross-tab reload and zero API requests without the opt-in');

    await a.goto(base + '/L1.html');
    await a.getByRole('button', { name: 'Course notes', exact: true }).click();
    await btn('Account').click();
    await panel.getByLabel('Pairing code').fill(pairingCode);
    await btn('Pair').click();
    await text('No account notes yet.').waitFor();
    assert.equal(await panel.locator('input[type=password]').inputValue(), '');
    await add('Account note');
    const local = await a.evaluate(() => JSON.stringify(localStorage));
    assert(!local.includes('Account note') && !local.includes('efestudy-notes-v1:'));
    await btn('Device').click();
    await btn('Device shows <em>plain text</em>').waitFor();
    assert.equal(await btn('Account note').count(), 0);
    await btn('Account').click();
    await btn('Account note').click();
    fail = true;
    await input.fill('Account draft');
    await btn('Save').click();
    await text('Notes changed elsewhere. Copy any draft text before reloading.').waitFor();
    assert.equal(await input.inputValue(), 'Account draft');
    assert(await btn('Save').isDisabled());
    a.once('dialog', dialog => dialog.accept());
    await btn('Reload notes').click();
    await btn('Account note').click();
    fail = false;
    session = false;
    await input.fill('Expired session draft');
    await btn('Save').click();
    await text('The account session changed. Reload notes to continue.').waitFor();
    assert.equal(await input.inputValue(), '');
    await btn('Account note').waitFor({ state: 'hidden' });
    a.once('dialog', dialog => dialog.accept());
    await btn('Sign out').click();
    await text('Signed out of account notes.').waitFor();
    assert.equal(await input.inputValue(), '');
    assert(calls.some(([method, url]) => method === 'DELETE' && url.endsWith('/session')));
    assert.equal(errors.length, 0, errors.join('\n'));
    console.log('PASS HTTP Account: pairing, scoped writes, cleared code, no local account storage, 409 draft retention, 401 draft clearing and logout reset');

    assert(!calls.some(([, url]) => url.endsWith('/qr-decoder.js')));
    const png = await qrcode.toBuffer(pairingCode, { width: 1700, type: 'png' });
    await panel.getByLabel('Choose pairing QR image').setInputFiles({
      name: 'synthetic-qr.png', mimeType: 'image/png', buffer: png
    });
    await btn('Account note').waitFor();
    assert(calls.some(([, url]) => url.endsWith('/qr-decoder.js')));
    assert.equal(await panel.getByLabel('Choose pairing QR image').inputValue(), '');
    await b.bringToFront();
    await b.getByRole('button', { name: 'Account', exact: true }).click();
    await b.getByRole('button', { name: 'Account note', exact: true }).click();
    const bInput = b.locator('#annot-course-note-text');
    await bInput.fill('Cross-tab private draft');
    await a.bringToFront();
    await btn('Sign out').click();
    await b.getByText('Pair this browser to open your account notes.', { exact: true }).waitFor();
    assert.equal(await bInput.inputValue(), '');
    assert.equal(await b.getByRole('button', { name: 'Account note', exact: true }).count(), 0);
    console.log('PASS HTTP QR/privacy: lazy decoder read a real 1700px PNG, cleared file input, and account logout removed old text and notes in another tab');

    const denied = await context.newPage();
    await denied.addInitScript(() => Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Denied', 'SecurityError'); }
    }));
    await denied.goto(base + '/public.html');
    await denied.getByRole('button', { name: 'Course notes', exact: true }).click();
    await denied.getByText('Could not open device notes in this browser.', { exact: true }).waitFor();
    assert.equal(await denied.getByRole('button', { name: 'New note', exact: true }).count(), 0);
    console.log('PASS HTTP denied storage: displayed an explicit failure and disabled editing');

    await fs.writeFile(path.join(temp, 'annotations.js'), scripts);
    await fs.writeFile(path.join(temp, 'annotations.css'), css);
    await fs.writeFile(path.join(temp, 'index.html'), html(null, true));
    await fs.writeFile(path.join(temp, 'lesson.html'), html('L1', true));
    await a.goto(pathToFileURL(path.join(temp, 'lesson.html')).href);
    assert.equal(await a.getByRole('link', { name: 'Course notes' }).getAttribute('href'), 'index.html#course-sticky-notes');
    await a.getByRole('link', { name: 'Course notes' }).click();
    await add('Offline canonical note');
    await a.goto(pathToFileURL(path.join(temp, 'lesson.html')).href);
    await a.getByRole('link', { name: 'Course notes' }).click();
    await btn('Offline canonical note').waitFor();
    assert.equal(await btn('Account').count(), 0);
    for (const size of [{ width: 820, height: 1180 }, { width: 390, height: 844 }]) {
      await a.setViewportSize(size);
      const box = await panel.boundingBox();
      assert(box.x >= 0 && box.x + box.width <= size.width);
      assert(box.y >= 0 && box.y + box.height <= size.height);
    }
    assert.deepEqual(errors, []);
    console.log('PASS file URL: canonical index opens from lesson, note persists after round trip, Account disabled, panel fits 820x1180 and 390x844');
  } finally {
    await context.close();
    await browser.close();
    server.close();
    await fs.rm(temp, { recursive: false }).catch(async () => {
      for (const name of ['annotations.js', 'annotations.css', 'index.html', 'lesson.html']) {
        await fs.unlink(path.join(temp, name)).catch(() => {});
      }
      await fs.rmdir(temp);
    });
  }
})().catch(err => { console.error(err); process.exitCode = 1; });



