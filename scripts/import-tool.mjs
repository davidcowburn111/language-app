#!/usr/bin/env node
// Helper for importing words from books with Claude Code (see .claude/skills/import-book/SKILL.md).
// Uses the app's own code, so the rules match the Import screen exactly.
//
//   node scripts/import-tool.mjs prompt --name Konkani --variant "Goan" --explain English
//       Print the extraction instructions (the same text the app's "Copy the instructions" gives).
//   node scripts/import-tool.mjs check imports/book-part1.json [more parts…] [--pdf book.pdf]
//       Read import files like the app does and report what would be imported. With --pdf (a PDF
//       with a text layer), also check that each quote really appears on its page.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { runnerImport } from 'vite';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = async (file) => (await runnerImport(path.join(root, file), { root, logLevel: 'silent', configFile: false })).module;

function flags(args) {
  const out = { files: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) out[a.slice(2)] = args[++i] ?? '';
    else out.files.push(a);
  }
  return out;
}

const norm = (s) => s.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, '');

function pdfPages(pdf) {
  try {
    const text = execFileSync('pdftotext', ['-layout', pdf, '-'], { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
    return text.split('\f').map(norm);
  } catch (e) {
    console.warn(`Couldn’t read the PDF’s text (${e.code === 'ENOENT' ? 'pdftotext is not installed: it comes with poppler-utils' : e.message}). Skipping the quote check.`);
    return null;
  }
}

async function check(opts) {
  if (!opts.files.length) throw new Error('Name at least one import file.');
  const { parseImport, analyseImport, ImportError } = await load('src/domain/importFile.ts');
  const texts = opts.files.map((f) => readFileSync(f, 'utf8'));
  const raw = texts.length === 1 ? texts[0] : texts.map((t) => '```json\n' + t.trim() + '\n```').join('\n');
  let parsed;
  try {
    parsed = parseImport(raw);
  } catch (e) {
    if (e instanceof ImportError) {
      console.error(`✘ ${e.message}`);
      process.exit(1);
    }
    throw e;
  }
  const analysed = analyseImport(parsed.items, []);
  const count = (s) => analysed.filter((a) => a.status === s).length;
  const src = parsed.source;
  console.log(`Source: ${src.title ? `“${src.title}”` : '(no title: add source.title so words are credited)'}${src.author ? `, ${src.author}` : ''}${src.year ? `, ${src.year}` : ''}`);
  console.log(`Language: ${parsed.language || '(not given)'}${parsed.variant ? ` (${parsed.variant})` : ''}`);
  console.log(`Read ${parsed.items.length} entries:`);
  console.log(`  ${count('prompt')} fill built-in prompts, ${count('new')} new words`);
  console.log(`  ${count('repeat')} repeated in the files, ${count('guess')} guessed from context (left out)`);
  const byEvidence = { glossed: 0, aligned: 0, inferred: 0 };
  for (const it of parsed.items) byEvidence[it.evidence]++;
  console.log(`  evidence: ${byEvidence.glossed} glossed, ${byEvidence.aligned} aligned, ${byEvidence.inferred} inferred`);
  const noPage = parsed.items.filter((it) => !it.page).length;
  if (noPage) console.log(`  ${noPage} without a page number`);
  if (parsed.problems.length) {
    console.log(`✘ ${parsed.problems.length} entries can’t be used:`);
    for (const p of parsed.problems.slice(0, 30)) console.log(`    #${p.n} ${p.label}: ${p.message}`);
  }

  let unverified = 0;
  if (opts.pdf) {
    const pages = pdfPages(opts.pdf);
    if (pages) {
      const offset = Number(opts['page-offset'] ?? 0);
      const missing = [];
      for (const it of parsed.items) {
        if (!it.quote || !it.page) continue;
        const n = Number.parseInt(it.page, 10);
        const q = norm(it.quote);
        if (!q) continue;
        // Printed page numbers can differ from PDF pages: look nearby, then anywhere.
        const near = Number.isFinite(n) ? pages.slice(Math.max(0, n + offset - 3), n + offset + 2) : [];
        if (near.some((p) => p.includes(q))) continue;
        missing.push(`${it.text || it.romanization} (p. ${it.page}${pages.some((p) => p.includes(q)) ? ', found on another page' : ''}): “${it.quote}”`);
      }
      unverified = missing.length;
      console.log(missing.length ? `✘ ${missing.length} quotes weren’t found on their page:` : '✔ every quote was found on its page');
      for (const m of missing.slice(0, 30)) console.log(`    ${m}`);
    }
  }
  if (parsed.problems.length || unverified) process.exitCode = 1;
  console.log(parsed.problems.length || unverified ? '\nFix or remove those entries, then check again.' : '\n✔ Ready to import: in the app, open Teach → Import words from a book → Choose file.');
}

const [cmd, ...rest] = process.argv.slice(2);
const opts = flags(rest);
if (cmd === 'prompt') {
  const { claudeImportPrompt } = await load('src/content/importPrompt.ts');
  console.log(claudeImportPrompt({ name: opts.name || 'the language', variant: opts.variant || '', explain_in: opts.explain || 'English' }));
} else if (cmd === 'check') {
  await check(opts);
} else {
  console.log('Usage:\n  node scripts/import-tool.mjs prompt --name <language> [--variant <dialect>] [--explain English]\n  node scripts/import-tool.mjs check <file.json> [more…] [--pdf book.pdf] [--page-offset N]');
  process.exit(cmd ? 1 : 0);
}
