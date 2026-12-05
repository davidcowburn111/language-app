// End-to-end check of the app in an emulated Android phone (Pixel 7), using the in-browser test
// backend (no real accounts or server) and a fake microphone.
// Usage: npm run build:e2e && npm run e2e
// Uses the Playwright that ships with the dev environment (not a project dependency).
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
let pw;
try {
  pw = require('playwright');
} catch {
  pw = require('/opt/node-tools/node_modules/playwright');
}
const { chromium, devices } = pw;

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'test-results');
const PORT = 4174;
const BASE = `http://localhost:${PORT}/language-app/`;
const PASSWORD = 'test-pass-123';
fs.mkdirSync(OUT, { recursive: true });

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? '✔' : '✘'} ${msg}`);
  if (!cond) failures++;
};

function startServer() {
  if (!fs.existsSync(path.join(ROOT, 'dist-e2e', 'index.html'))) throw new Error('Run `npm run build:e2e` first.');
  const proc = spawn('npx', ['vite', 'preview', '--outDir', 'dist-e2e', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'pipe', detached: true });
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('preview server did not start')), 20000);
    const check = async () => {
      try {
        if ((await fetch(BASE)).ok) {
          clearTimeout(t);
          return resolve(proc);
        }
      } catch {}
      setTimeout(check, 300);
    };
    check();
  });
}
const stopServer = (proc) => {
  try {
    process.kill(-proc.pid, 'SIGTERM');
  } catch {}
};

const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) });
const tid = (page, id) => page.getByTestId(id);

async function open(page, hash) {
  await page.goto(`${BASE}#${hash}`);
  await page.waitForTimeout(150);
}

async function signUp(page, name, email) {
  await page.getByRole('tab', { name: 'Create account' }).click();
  await page.fill('input[name=name]', name);
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).last().click();
}

async function signIn(page, email) {
  await open(page, '/');
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).last().click();
  await page.getByRole('heading', { name: 'My languages' }).waitFor();
}

async function signOut(page) {
  await open(page, '/settings');
  await tid(page, 'sign-out').click();
  await page.getByRole('tab', { name: 'Create account' }).waitFor();
}

async function createSpace(page, kind, name, variant, bankSize = null, beforeSubmit = null) {
  await open(page, '/');
  await tid(page, 'create-space').click();
  await tid(page, `kind-${kind}`).click();
  await page.fill('input[name=name]', name);
  await page.fill('input[name=variant]', variant);
  if (bankSize !== null) {
    await tid(page, 'more-options').click();
    await tid(page, `bank-size-${bankSize}`).click();
  }
  if (beforeSubmit) await beforeSubmit();
  await tid(page, 'create-submit').click();
  await page.waitForURL(/#\/s\/[0-9a-f-]+$/);
  return page.url().split('#/s/')[1];
}

/** Wait (up to 5 s) for a selector to match n elements; returns the final count. */
async function countOf(page, selector, n) {
  const loc = page.locator(selector);
  const end = Date.now() + 5000;
  while (Date.now() < end && (await loc.count()) !== n) await page.waitForTimeout(100);
  return loc.count();
}
const visible = (loc) =>
  loc
    .first()
    .waitFor({ timeout: 5000 })
    .then(() => true)
    .catch(() => false);

async function record(page, ms = 1200) {
  await tid(page, 'rec-start').click();
  await page.waitForTimeout(ms);
  await tid(page, 'rec-stop').click();
  await page.getByText('New recording').waitFor();
}


// ---------------- a fake Anthropic API (the real one is never called in tests)
const TEST_KEY = 'sk-ant-api03-test-key-for-e2e-0123456789abcdef';
const anthropic = { calls: [], retrieves: 0, batchRequests: null };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
const entry = (text, meaning, page, extra = {}) => ({ text, romanization: '', meaning, kind: 'word', category: 'other', notes: '', example: '', page: String(page), quote: `${text} ${meaning}`, evidence: 'glossed', ...extra });
const usage = (input, output) => ({ input_tokens: input, output_tokens: output, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
const message = (text, stop = 'end_turn') => ({ id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text, citations: null }], stop_reason: stop, stop_sequence: null, usage: usage(9000, 1200) });
function sse(text, stop) {
  const events = [
    ['message_start', { type: 'message_start', message: { ...message('', null), content: [], usage: usage(9000, 1) } }],
    ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '', citations: null } }],
    ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    ['message_delta', { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1200 } }],
    ['message_stop', { type: 'message_stop' }],
  ];
  return events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');
}
/** What the fake Claude "reads" on each page of the test PDF. */
function readPages(from, to, batch) {
  const all = batch
    ? [entry('चंद्र', 'moon', 1), entry('सूर्य', 'sun', 2)]
    : [entry('घर', 'house', 1), entry('मासळी', 'fish', 2), entry('आमचें घर', 'our house', 3, { kind: 'phrase', evidence: 'aligned' }), entry('बोका', 'perhaps a cat', 3, { evidence: 'inferred' })];
  return JSON.stringify({ pronunciation_key: 'x is said like sh', entries: all.filter((e) => +e.page >= from && +e.page <= to) });
}
const batchInfo = (ended) => ({
  id: 'msgbatch_test', type: 'message_batch', processing_status: ended ? 'ended' : 'in_progress',
  request_counts: { processing: ended ? 0 : 1, succeeded: ended ? 1 : 0, errored: 0, canceled: 0, expired: 0 },
  created_at: '2026-12-04T00:00:00Z', expires_at: '2026-12-05T00:00:00Z', ended_at: ended ? '2026-12-04T01:00:00Z' : null, archived_at: null, cancel_initiated_at: null,
  results_url: ended ? 'https://api.anthropic.com/v1/messages/batches/msgbatch_test/results' : null,
});
async function fakeAnthropic(route) {
  const req = route.request();
  const url = new URL(req.url());
  const h = req.headers();
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...CORS, 'access-control-allow-headers': h['access-control-request-headers'] ?? '*' } });
  // The SDK sends the key as "Authorization: Bearer …" (older versions used x-api-key).
  const key = h['x-api-key'] ?? (h.authorization ?? '').replace(/^Bearer /, '');
  const body = req.postData() ? JSON.parse(req.postData()) : null;
  anthropic.calls.push({ method: req.method(), path: url.pathname, key, browser: h['anthropic-dangerous-direct-browser-access'], body });
  const json = (status, data) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(data) });
  if (key !== TEST_KEY) return json(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
  if (url.pathname === '/v1/models') return json(200, { data: [{ type: 'model', id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-01-01T00:00:00Z' }], has_more: false, first_id: 'claude-opus-5-5', last_id: 'claude-opus-5-5' });
  if (url.pathname === '/v1/messages') {
    const m = /PDF pages? (\d+)(?:–(\d+))? of/.exec(body.messages[0].content.at(-1).text);
    const from = +m[1];
    const to = +(m[2] ?? m[1]);
    // The whole 3-page file is "too much for one reply": the app should split it and try again.
    const text = to - from >= 2 ? '{"pronunciation_key":"","entries":[{"text":"घ' : readPages(from, to, false);
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'text/event-stream' }, body: sse(text, to - from >= 2 ? 'max_tokens' : 'end_turn') });
  }
  if (url.pathname === '/v1/messages/batches' && req.method() === 'POST') {
    anthropic.batchRequests = body.requests;
    return json(200, batchInfo(false));
  }
  if (url.pathname === '/v1/messages/batches/msgbatch_test') return json(200, batchInfo(++anthropic.retrieves > 1));
  if (url.pathname === '/v1/messages/batches/msgbatch_test/results') {
    const lines = anthropic.batchRequests.map((r) => {
      const [, a, b] = /^p(\d+)-(\d+)$/.exec(r.custom_id);
      return JSON.stringify({ custom_id: r.custom_id, result: { type: 'succeeded', message: message(readPages(+a, +b, true)) } });
    });
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/binary' }, body: lines.join('\n') + '\n' });
  }
  return json(404, { type: 'error', error: { type: 'not_found_error', message: url.pathname } });
}

async function makePdf(context, pages) {
  const p = await context.newPage();
  await p.setContent(pages.map((t, i) => `<p style="font-size:30px">${t}</p>${i < pages.length - 1 ? '<div style="page-break-after:always"></div>' : ''}`).join(''));
  const pdf = await p.pdf({ format: 'A5' });
  await p.close();
  return pdf;
}

(async () => {
  const server = await startServer();
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ ...devices['Pixel 7'], permissions: ['microphone'] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // (The fake Claude API answering 401 to a wrong key is expected.)
  page.on('console', (m) => m.type() === 'error' && !(m.location().url ?? '').includes('api.anthropic.com') && errors.push(m.text()));
  page.on('dialog', (d) => void d.accept());
  await context.route('https://api.anthropic.com/**', fakeAnthropic);
  // The Claude key must never be sent anywhere except Anthropic's API.
  const keyLeaks = [];
  page.on('request', (r) => {
    if (new URL(r.url()).hostname === 'api.anthropic.com') return;
    if (JSON.stringify(r.headers()).includes(TEST_KEY) || (r.postData() ?? '').includes(TEST_KEY) || r.url().includes(TEST_KEY)) keyLeaks.push(r.url());
  });

  try {
    // ------------------------------------------------------------ private circle
    console.log('\nPrivate circle: a teacher and a student who know each other');
    await open(page, '/');
    await tid(page, 'install-apk').waitFor();
    ok((await tid(page, 'install-apk').getAttribute('href')).endsWith('/language-app/language-app.apk'), 'welcome page offers the Android app from the website');
    await shot(page, '00-welcome');
    await signUp(page, 'Asha', 'asha@example.com');
    await page.getByRole('heading', { name: 'My languages' }).waitFor();
    ok(true, 'teacher creates an account');

    const circle = await createSpace(page, 'private', 'Konkani', 'Malvani, the way Aaji says it');
    ok(await visible(page.getByText('Our shared goal')), 'teacher creates a private circle');

    await tid(page, 'set-goal').click();
    ok(await tid(page, 'template-family-chat').getAttribute('aria-pressed') === 'true', 'goal editor suggests “Greet and chat with family”');
    await page.fill('[data-testid=goal-why]', 'Talk with Aaji when we visit for Diwali');
    await shot(page, '02-goal-editor');
    await tid(page, 'goal-save').click();
    await page.waitForURL(/\/goal$/);
    ok(await page.getByText('Talk with Aaji when we visit for Diwali').isVisible(), 'shared goal is set');

    await tid(page, 'tab-teach').click();
    await tid(page, 'record-next').click();
    const firstPrompt = await tid(page, 'prompt-text').innerText();
    await record(page);
    await page.fill('[data-testid=entry-text]', 'नमस्कार');
    await page.fill('[data-testid=entry-roman]', 'namaskār');
    await shot(page, '03-record-entry');
    await tid(page, 'save-next').click();
    await page.waitForFunction((p) => document.querySelector('[data-testid=prompt-text]')?.textContent !== p, firstPrompt);
    ok((await page.inputValue('[data-testid=entry-text]')) === '', 'Save & next moves to a fresh prompt');
    await page.fill('[data-testid=entry-text]', 'देव बरें करूं');
    await tid(page, 'save-next').click();
    await page.waitForTimeout(300);
    await record(page);
    await page.fill('[data-testid=entry-text]', 'कसो आसा?');
    await tid(page, 'save-next').click();
    await page.waitForTimeout(300);
    await tid(page, 'tab-library').click();
    ok((await countOf(page, '[data-testid=entry-row]', 3)) === 3, 'three entries in the circle’s library');
    ok((await countOf(page, '.entry-row .play-btn', 2)) === 2, 'two of them have recordings');

    console.log('\nWord bank: hide a prompt with no equivalent, bring it back, change the size');
    await tid(page, 'tab-teach').click();
    const before = (await page.locator('.next-prompt .prompt-text').innerText()).trim();
    await tid(page, 'no-equivalent').click();
    await page.waitForFunction((t) => document.querySelector('.next-prompt .prompt-text')?.textContent?.trim() !== t, before);
    ok(true, `“No equivalent” skips a prompt (${before})`);
    const rows = await page.locator('[data-testid=prompt-row] > div > div:first-child').allInnerTexts();
    ok(rows.length > 0 && rows.every((t) => t.trim() !== before), 'the hidden prompt leaves the queue');
    await open(page, `/s/${circle}/settings`);
    await tid(page, 'hidden-toggle').click();
    await tid(page, 'restore-prompt').click();
    ok(await visible(page.getByText('back in the word bank')), 'hidden prompts can be brought back');
    await tid(page, 'bank-size-4').click();
    await tid(page, 'bank-save').click();
    ok(await visible(page.getByText('Word bank: comprehensive')), 'teacher switches to the comprehensive word bank');
    await shot(page, '04a-word-bank-settings');
    await tid(page, 'bank-size-2').click();
    await tid(page, 'bank-save').click();
    await page.getByText('Word bank: everyday').waitFor();

    await tid(page, 'tab-members').click();
    await tid(page, 'invite-student').click();
    const code = (await tid(page, 'invite-code').innerText()).trim();
    ok(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code), `invite code shown with a QR code (${code})`);
    await shot(page, '04-invite');
    await signOut(page);

    console.log('\nThe student joins with the code');
    await open(page, `/join/${code.replace('-', '')}`);
    await page.getByText('Sign in or create an account to join').waitFor();
    ok((await tid(page, 'install-card').innerText()).includes(code), 'invite page offers the app, with the code to enter');
    await shot(page, '04b-invite-link');
    await signUp(page, 'Priya', 'priya@example.com');
    await tid(page, 'invite-info').waitFor();
    ok((await tid(page, 'invite-info').innerText()).includes('Asha'), 'invite says who invited them');
    await tid(page, 'join-submit').click();
    await page.waitForURL(new RegExp(`#/s/${circle}$`));
    await tid(page, 'start-today').waitFor();
    ok(!(await tid(page, 'tab-teach').count()), 'student has no Teach tab');
    await shot(page, '05-student-home');
    await tid(page, 'start-today').click();
    let learned = 0;
    for (let i = 0; i < 20; i++) {
      if (await tid(page, 'session-done').isVisible()) break;
      if (await tid(page, 'learn-card').isVisible()) {
        if (learned === 0) await shot(page, '06-learn-card');
        learned++;
        await tid(page, 'got-it').click();
      } else if (await tid(page, 'recall-card').isVisible()) {
        if (await tid(page, 'show-answer').isVisible()) await tid(page, 'show-answer').click();
        await tid(page, 'grade-good').click();
      }
      await page.waitForTimeout(120);
    }
    ok(await tid(page, 'session-done').isVisible(), `student finishes today’s practice (${learned} new words)`);
    ok(learned > 0, 'today’s plan introduced the recorded words');
    await shot(page, '07-session-done');

    console.log('\nHands-free audio lesson');
    await page.evaluate(() => localStorage.setItem('langapp.lessonPace', '25'));
    await open(page, `/s/${circle}`);
    await tid(page, 'open-lesson').click();
    await tid(page, 'start-lesson').waitFor();
    ok((await tid(page, 'lesson-preview').innerText()).includes('to practise'), 'lesson setup shows what the lesson covers');
    await shot(page, '07b-lesson-setup');
    await tid(page, 'start-lesson').click();
    await tid(page, 'lesson-running').waitFor();
    await page.waitForFunction(() => /Remember|Listening|Your turn|Listen/.test(document.querySelector('[data-testid=lesson-phase]')?.textContent ?? ''), null, { timeout: 15000 });
    ok(true, 'lesson plays hands-free (prompt, pause to answer, recording)');
    await shot(page, '07c-lesson-running');
    await tid(page, 'lesson-pause').click();
    ok(await visible(tid(page, 'lesson-resume')), 'lesson can be paused');
    await tid(page, 'lesson-resume').click();
    await tid(page, 'lesson-missed').click();
    ok(await visible(page.getByText('It’ll come back soon')), '“I missed that one” brings the phrase back later');
    await tid(page, 'lesson-done').waitFor({ timeout: 60000 });
    ok((await tid(page, 'lesson-done').innerText()).includes('to go over again'), 'lesson ends with a summary and saves progress');
    await shot(page, '07d-lesson-done');
    await signOut(page);

    console.log('\nA different teacher with a same-name language gets a separate space');
    await signUp(page, 'Ravi', 'ravi@example.com');
    await page.getByRole('heading', { name: 'My languages' }).waitFor();
    const other = await createSpace(page, 'private', 'Konkani', 'Goan, Saxtti', 0, () => shot(page, '09a-create-word-bank'));
    ok(other !== circle, 'second “Konkani” is a different space');
    await tid(page, 'tab-teach').click();
    ok(await visible(tid(page, 'bank-empty')), 'a language can start with no built-in words (word bank: none)');
    await tid(page, 'tab-library').click();
    ok(await visible(page.getByText('The library is empty')), 'it does not share Asha’s words');

    console.log('\nImporting words from a book (file written by Claude)');
    await tid(page, 'tab-teach').click();
    await tid(page, 'open-import').click();
    await tid(page, 'import-steps').waitFor();
    await tid(page, 'import-copy').click();
    await shot(page, '09b-import-start');
    const bookFile = (entries) =>
      JSON.stringify({ format: 'language-app-import', version: 1, language: 'Konkani', variant: 'Goan', source: { title: 'A Goan Primer', author: 'J. Example', year: '1911', kind: 'textbook', pronunciation_key: 'x is said like sh' }, entries });
    const part1 = bookFile([
      { text: 'नमस्कार', romanization: 'namaskar', meaning: 'Hello', kind: 'word', category: 'greet', page: '3', quote: 'नमस्कार, hello', evidence: 'glossed' },
      { text: 'उदक', romanization: 'udok', meaning: 'water', kind: 'word', category: 'food', page: '7', evidence: 'glossed' },
      { text: 'म्हजो गांव', meaning: 'my home village', kind: 'phrase', category: 'places', page: '9', evidence: 'aligned' },
      { text: 'उदक', romanization: 'udok', meaning: 'Water', page: '12', evidence: 'glossed' },
      { text: 'मार्जार', meaning: 'perhaps a cat', evidence: 'inferred' },
      { text: '', meaning: 'nothing in the language' },
    ]);
    await page.fill('[data-testid=import-paste]', 'Here is the file:\n```json\n' + part1 + '\n```\nI finished at page 12.');
    await tid(page, 'import-check').click();
    await tid(page, 'import-group-prompt').waitFor();
    ok((await countOf(page, '[data-testid=import-group-prompt] [data-testid=import-row]', 2)) === 2, 'words matching built-in prompts are found (hello, water)');
    ok((await countOf(page, '[data-testid=import-group-new] [data-testid=import-row]', 1)) === 1, 'other words come in as new words');
    ok((await visible(tid(page, 'import-left-guess'))) && (await visible(tid(page, 'import-left-repeat'))) && (await visible(tid(page, 'import-problems'))), 'guesses, repeats and unusable entries are left out');
    await shot(page, '09c-import-review');
    await tid(page, 'import-go').click();
    await tid(page, 'import-done').waitFor();
    ok((await tid(page, 'import-done').innerText()).includes('3 words imported as drafts'), 'the chosen words are imported as drafts');
    await tid(page, 'import-record').click();
    await tid(page, 'voice-banner').waitFor();
    ok((await tid(page, 'voice-banner').innerText()).includes('3 left'), 'recording imported words one after another');
    ok((await page.inputValue('textarea[name=notes]')).includes('From “A Goan Primer” (J. Example, 1911), p. 3.'), 'imported words credit the book and page');
    await record(page);
    await tid(page, 'save-next').click();
    await page.getByText('Needs your voice: 2 left').waitFor();
    ok(true, 'after saving, the next word that needs a voice opens');
    await tid(page, 'tab-teach').click();
    ok((await tid(page, 'voice-count').innerText()) === '2', 'Teach shows what still needs a voice');
    await tid(page, 'voice-publish-all').click();
    await tid(page, 'voice-card').waitFor({ state: 'detached' });
    ok(true, 'written drafts can be published without a recording');
    await tid(page, 'tab-library').click();
    ok((await countOf(page, '[data-testid=entry-row]', 3)) === 3, 'the book’s words are in the library');
    await open(page, `/s/${other}/import`);
    const part2 = bookFile([{ text: 'घर', romanization: 'ghor', meaning: 'house', page: '14' }]);
    await tid(page, 'import-file').setInputFiles([
      { name: 'part1.json', mimeType: 'application/json', buffer: Buffer.from(part1) },
      { name: 'part2.json', mimeType: 'application/json', buffer: Buffer.from(part2) },
    ]);
    await tid(page, 'import-left-have').waitFor();
    ok((await tid(page, 'import-left-have').innerText()).includes('3'), 'importing again skips words already in the library');
    ok((await tid(page, 'import-go').innerText()).includes('Import 1 as drafts'), 'several parts can be imported together');

    console.log('\nConnect Claude: the app reads a PDF with the person’s own API key (fake API)');
    await open(page, `/s/${other}/teach`);
    await open(page, `/s/${other}/import`);
    ok(await visible(tid(page, 'claude-reader-off')), 'without a key, the import screen points to Connect Claude');
    await open(page, '/settings');
    await page.fill('[data-testid=claude-key]', 'sk-ant-api03-wrong-key-0000000000000000000000');
    await tid(page, 'claude-key-save').click();
    ok(await visible(page.getByText('didn’t accept your API key')), 'a wrong key is rejected when connecting');
    await page.fill('[data-testid=claude-key]', TEST_KEY);
    await tid(page, 'claude-key-save').click();
    await tid(page, 'claude-connected').waitFor();
    ok((await tid(page, 'claude-connected').innerText()).includes('sk-ant-…cdef'), 'the key is checked, saved on the device and shown masked');
    await tid(page, 'connect-claude').screenshot({ path: path.join(OUT, '09d-connect-claude.png') });
    const pdf = await makePdf(context, ['घर house', 'मासळी fish', 'आमचें घर our house']);
    await open(page, `/s/${other}/import`);
    await tid(page, 'claude-file').setInputFiles({ name: 'goan-reader.pdf', mimeType: 'application/pdf', buffer: pdf });
    await tid(page, 'claude-file-info').waitFor();
    ok((await tid(page, 'claude-file-info').innerText()).includes('3 pages'), 'the PDF’s pages are counted');
    ok((await tid(page, 'claude-read').innerText()).includes('about'), 'a cost estimate is shown before anything is sent');
    await page.fill('[data-testid=claude-title]', 'A Goan Reader');
    await tid(page, 'claude-reader').screenshot({ path: path.join(OUT, '09e-claude-estimate.png') });
    await tid(page, 'claude-read').click();
    await tid(page, 'claude-read-result').waitFor({ timeout: 15000 });
    const reads = anthropic.calls.filter((c) => c.path === '/v1/messages');
    ok(reads.map((c) => /PDF pages? ([\d–]+)/.exec(c.body.messages[0].content.at(-1).text)[1]).join(',') === '1–3,1–2,3', 'pages too long for one reply are split and read again');
    const req = reads[0].body;
    ok(
      req.model === 'claude-opus-5-5' && req.stream === true && req.system[0].cache_control?.type === 'ephemeral' && req.output_config?.format?.type === 'json_schema' && req.messages[0].content[0].type === 'document',
      'requests send the pages as a PDF, with cached instructions and an enforced reply shape',
    );
    ok(Buffer.from(reads[1].body.messages[0].content[0].source.data, 'base64').subarray(0, 4).toString() === '%PDF', 'each group of pages is sent as its own PDF');
    ok(reads.every((c) => c.key === TEST_KEY && c.browser === 'true'), 'the key goes straight from the device to Anthropic');
    ok((await countOf(page, '[data-testid=import-row]', 3)) === 3, 'what Claude read goes to the same review (3 words; the guess is left out)');
    ok(await visible(tid(page, 'import-left-guess')), 'Claude’s guesses are left out');
    ok(await visible(tid(page, 'claude-save-copy')), 'a copy of the file can be saved to import again for free');
    await shot(page, '09f-claude-review');
    await tid(page, 'import-go').click();
    await tid(page, 'import-done').waitFor();
    ok((await tid(page, 'import-done').innerText()).includes('3 words imported'), 'Claude’s words are imported as drafts');

    await open(page, `/s/${other}/teach`);
    await open(page, `/s/${other}/import`);
    await tid(page, 'claude-file').setInputFiles({ name: 'goan-reader.pdf', mimeType: 'application/pdf', buffer: pdf });
    await page.fill('[data-testid=claude-title]', 'A Goan Reader, part 2');
    await tid(page, 'claude-batch').click();
    await tid(page, 'pending-batches').waitFor();
    ok(anthropic.batchRequests?.length === 1 && anthropic.batchRequests[0].custom_id === 'p1-3' && !('stream' in anthropic.batchRequests[0].params), 'half-price batch is sent');
    await page.getByText('Still reading').waitFor();
    ok(true, 'the import screen shows the batch is still being read');
    await tid(page, 'batch-check').click();
    await tid(page, 'claude-read-result').waitFor();
    ok((await countOf(page, '[data-testid=import-row]', 2)) === 2, 'once the batch is done, its words go to the review');
    await tid(page, 'import-go').click();
    await tid(page, 'import-done').waitFor();
    await open(page, `/s/${other}/teach`);
    await open(page, `/s/${other}/import`);
    await tid(page, 'import-steps').waitFor();
    ok((await tid(page, 'pending-batches').count()) === 0, 'an imported batch is cleared');
    ok(keyLeaks.length === 0, `the key was never sent anywhere else${keyLeaks.length ? `: ${keyLeaks[0]}` : ''}`);
    await open(page, `/s/${circle}`);
    ok(await visible(page.getByText('This space isn’t available')), 'Ravi cannot open Asha’s circle');
    await signOut(page);

    await signIn(page, 'asha@example.com');
    await open(page, '/settings');
    await tid(page, 'check-updates').click();
    ok(await visible(page.getByText('You’re on the latest version')), 'Settings → Check for updates works');
    await shot(page, '08a-settings-updates');
    await open(page, `/s/${circle}/goal`);
    await page.getByRole('heading', { name: 'Your student' }).waitFor();
    ok(await page.locator('.student-goal').getByText('Priya').isVisible(), 'teacher sees the student’s progress toward the goal');
    await shot(page, '08-teacher-goal');

    // ------------------------------------------------------------ asking a native speaker
    console.log('\nAsking a native speaker: a one-time link, no account needed');
    await open(page, `/s/${circle}/teach`);
    ok(await visible(tid(page, 'ask-card')), 'Teach offers to ask a native speaker');
    await open(page, `/s/${circle}/ask/new?source=type`);
    await page.fill('[data-testid=ask-typed]', 'Good night\nThe monsoon has come');
    await tid(page, 'ask-typed-add').click();
    await tid(page, 'ask-source-more').click();
    await page.locator('[data-testid=ask-item] input').first().check();
    const moreVoiceFor = (await page.locator('[data-testid=ask-item]').first().innerText()).split(' · ')[0].trim();
    await tid(page, 'ask-source-bank').click();
    await page.locator('[data-testid=ask-item] input').first().check();
    ok((await tid(page, 'ask-count').innerText()).startsWith('4 words'), 'teacher chooses typed words, a recorded word and a word-bank prompt');
    await shot(page, '11a-ask-words');
    await tid(page, 'ask-next').click();
    await page.fill('[data-testid=ask-label]', 'Aaji');
    ok((await page.inputValue('[data-testid=ask-message]')).startsWith('Hello Aaji!'), 'the message greets the speaker by name');
    await tid(page, 'ask-create').click();
    await tid(page, 'link-share').waitFor();
    const linkUrl = await page.inputValue('[data-testid=link-url]');
    const token = linkUrl.split('#/r/')[1];
    ok(!!token && token.length >= 20, 'a private link is made to send');
    await tid(page, 'link-copy').click();
    ok(await visible(page.getByText('Link copied')), 'the link can be copied');
    await shot(page, '11b-ask-share');
    await open(page, `/s/${circle}/ask`);
    ok((await tid(page, 'link-row').innerText()).includes('Not opened yet'), 'the teacher’s list shows the link isn’t opened yet');
    await signOut(page);

    // The speaker: no account, just the link.
    await open(page, `/r/${token}`);
    ok((await tid(page, 'speaker-hello').innerText()).includes('Hello Aaji!'), 'the speaker is greeted by name, without signing in');
    await shot(page, '12-speaker-welcome');
    await tid(page, 'speaker-start').click();
    ok(await visible(page.getByText('Please add your name')), 'the speaker is asked for their name');
    await page.fill('[data-testid=speaker-name]', 'Shanta Naik');
    await page.fill('[data-testid=speaker-place]', 'Malvan');
    await tid(page, 'speaker-start').click();
    ok(await visible(page.getByText('Please tick the box')), 'and to agree to how their answers are used');
    await tid(page, 'speaker-consent').check();
    await tid(page, 'speaker-start').click();
    ok((await tid(page, 'speaker-prompt').innerText()) === 'Good night', 'one word at a time, starting with the first');
    const speak = async () => {
      await tid(page, 'rec-start').click();
      await page.waitForTimeout(1200);
      await tid(page, 'rec-stop').click();
      await page.getByText('✓ Recorded').waitFor();
    };
    await speak();
    ok(await visible(page.getByText('Saved ✓')), 'a recording saves by itself');
    await shot(page, '13-speaker-word');
    await tid(page, 'speaker-next').click();
    await page.fill('[data-testid=speaker-text]', 'पावस आयलो');
    await tid(page, 'speaker-next').click();
    ok((await tid(page, 'speaker-prompt').innerText()) === moreVoiceFor, 'the third word is the one that already has a recording');
    await speak();
    await tid(page, 'speaker-next').click();
    await tid(page, 'speaker-skip-unknown').click();
    await tid(page, 'speaker-summary').waitFor();
    ok((await tid(page, 'speaker-summary').innerText()).startsWith('3 answered · 1 skipped'), 'skipping the last word goes to the check page');
    await open(page, '/');
    await open(page, `/r/${token}`);
    await tid(page, 'speaker-summary').waitFor();
    ok(true, 'coming back to the link carries on where they stopped');
    await shot(page, '14-speaker-check');
    await tid(page, 'speaker-submit').click();
    await tid(page, 'speaker-thanks').waitFor();
    ok(true, 'the speaker submits and is thanked');
    await open(page, '/');
    await open(page, `/r/${token}`);
    ok(await visible(tid(page, 'speaker-submitted')), 'after submitting, the link stops taking answers');

    // The teacher adds what they sent.
    await signIn(page, 'asha@example.com');
    await open(page, `/s/${circle}/teach`);
    ok(await visible(tid(page, 'ask-news')), 'the teacher is told the speaker sent their answers');
    ok((await tid(page, 'tab-teach').innerText()).includes('(1)'), 'the Teach tab shows it too');
    await tid(page, 'ask-review').click();
    await tid(page, 'link-speaker').waitFor();
    ok((await tid(page, 'link-speaker').innerText()).includes('Shanta Naik'), 'the teacher sees who answered, and where they’re from');
    ok((await countOf(page, '[data-testid=answer-card]', 4)) === 4, 'all four answers are listed, including the skipped one');
    await shot(page, '15-teacher-review');
    await tid(page, 'answer-add-all').click();
    ok(await visible(page.getByText('Added 3')), 'Add all adds the three answers');
    ok((await countOf(page, '.answer-card .badge-good', 3)) === 3, 'each is marked as added');
    await open(page, `/s/${circle}/library`);
    await page.fill('input[type=search]', 'Good night');
    ok((await countOf(page, '.entry-row .play-btn', 1)) === 1, 'a typed word became a new word with the speaker’s recording');
    await page.fill('input[type=search]', 'monsoon');
    ok(await visible(page.getByText('पावस आयलो')), 'a written answer became a new word');
    ok(await visible(page.getByText('Voice: Shanta Naik (Malvan)')), 'new words credit the speaker');
    await page.fill('input[type=search]', moreVoiceFor);
    await tid(page, 'voices-toggle').first().click();
    ok((await tid(page, 'voice-row').first().innerText()).includes('Shanta Naik'), 'a word that had a recording keeps hers as another voice');
    await shot(page, '16-library-voices');
    await open(page, `/s/${circle}/teach`);
    ok(await visible(tid(page, 'ask-card')), 'once reviewed, the notice goes away');
    await signOut(page);

    // ------------------------------------------------------------ open project
    console.log('\nOpen project: contributions are reviewed first');
    await signUp(page, 'Mara', 'mara@example.com');
    await page.getByRole('heading', { name: 'My languages' }).waitFor();
    const project = await createSpace(page, 'open', 'Konkani', 'Community dictionary');
    await signOut(page);

    await signUp(page, 'Sam', 'sam@example.com');
    await page.getByRole('heading', { name: 'My languages' }).waitFor();
    await open(page, '/explore');
    await page.fill('input[type=search]', 'Konkani');
    await page.getByText('Community dictionary').first().click();
    await tid(page, 'join-open').click();
    await tid(page, 'tab-teach').waitFor();
    await tid(page, 'tab-teach').click();
    await tid(page, 'record-next').click();
    await page.fill('[data-testid=entry-text]', 'हय');
    await tid(page, 'save-entry').click();
    await page.getByText('Sent for review').waitFor();
    ok(true, 'contributor’s addition is sent for review');
    await tid(page, 'tab-library').click();
    ok(await visible(page.getByText('waiting for review')), 'contributor sees it as waiting for review');
    await open(page, `/s/${project}/import`);
    await page.fill('[data-testid=import-paste]', JSON.stringify({ format: 'language-app-import', version: 1, source: { title: 'Old hymn book' }, entries: [{ text: 'देव', meaning: 'God' }] }));
    await tid(page, 'import-check').click();
    await tid(page, 'import-rights').waitFor();
    ok(await tid(page, 'import-go').isDisabled(), 'open projects: importing needs a rights confirmation');
    await tid(page, 'import-rights').check();
    ok(await tid(page, 'import-go').isEnabled(), 'once confirmed, the import can go ahead');
    await signOut(page);

    await open(page, `/s/${project}/library`);
    ok(await visible(page.getByText('The library is empty')), 'signed-out visitors don’t see unreviewed additions');

    await signIn(page, 'asha@example.com');
    await open(page, `/s/${circle}/settings`);
    await tid(page, 'go-contribute').click();
    await page.getByText('Community dictionary').click();
    await page.getByRole('button', { name: 'Select all' }).click();
    await tid(page, 'contribute-consent').check();
    await tid(page, 'contribute-submit').click();
    await tid(page, 'contribute-done').waitFor();
    ok((await tid(page, 'contribute-done').innerText()).includes('will review'), 'teacher shares 5 circle words (2 from the speaker); they wait for review');
    await signOut(page);

    await signIn(page, 'mara@example.com');
    await open(page, `/s/${project}/review`);
    await shot(page, '09-review-queue');
    const pending = await countOf(page, '[data-testid=review-card]', 6);
    ok(pending === 6, `maintainer sees 6 additions to review (${pending})`);
    for (let i = 0; i < pending; i++) {
      await tid(page, 'approve').first().click();
      await page.waitForTimeout(150);
    }
    ok(await visible(page.getByText('Nothing waiting')), 'maintainer approves them');
    await signOut(page);

    await open(page, `/s/${project}/library`);
    ok((await countOf(page, '[data-testid=entry-row]', 6)) === 6, 'signed-out visitors now see the 6 approved words');
    ok((await countOf(page, '.entry-row .play-btn', 3)) === 3, 'copied recordings came along, the speaker’s included');
    ok(await visible(tid(page, 'join-open')), 'visitors are invited to join');
    await shot(page, '10-open-library');
    await open(page, `/s/${circle}`);
    ok(await visible(page.getByText('This space isn’t available')), 'the private circle stays private');

    ok(errors.length === 0, `no errors in the page${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`);
  } catch (e) {
    failures++;
    console.error('✘', e.message);
    if (anthropic.calls.length) console.error('fake API calls:', anthropic.calls.map((c) => `${c.method} ${c.path} key=${String(c.key).slice(-6)}`).join(' | '));
    await shot(page, 'failure').catch(() => undefined);
    if (errors.length) console.error('page errors:', errors.slice(0, 5));
  } finally {
    await browser.close();
    stopServer(server);
  }
  console.log(failures ? `\n${failures} check(s) failed` : '\nAll end-to-end checks passed');
  process.exit(failures ? 1 : 0);
})();
