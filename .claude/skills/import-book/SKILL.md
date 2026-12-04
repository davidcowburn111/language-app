---
name: import-book
description: Turn a book, textbook, dictionary, phrasebook, scripture or word list (PDF, scans or photos) into a language-app import file of words, phrases and sentences, keeping only what the source itself states. Use when someone wants to import a book or PDF into language-app, or asks for an import file.
---

# Import a book into language-app

The app imports a JSON file in the `language-app-import` format (`src/domain/importFile.ts`). People review it in the app (Teach → Import words from a book → Choose file), and every chosen word arrives as a draft that still needs a real speaker's recording. Your job is to write that file from the source, faithfully.

## 1. Ask what it's for

Get, if not already given:
- the space's **language** name and **dialect/variant** exactly as in the app, and the language meanings are written in (usually English)
- the **source file(s)** (PDF, images) and which pages to cover, if not all
- the **title, author and year** of the source

## 2. Get the rules

Print the instructions the app itself gives Claude, and follow them exactly (evidence levels, text as printed, no invented romanization, page and quote for every item, allowed categories):

```bash
node scripts/import-tool.mjs prompt --name "<language>" --variant "<dialect>" --explain English
```

## 3. Read the source

- Check what the PDF is: `pdfinfo book.pdf` (page count), and `pdftotext -f 1 -l 3 -layout book.pdf -` to see whether it has a text layer.
- **Text layer:** read pages with `pdftotext -f N -l M -layout`. Still look at page images for scripts that extract badly (Devanagari, Arabic, Ge'ez and others often come out garbled): `pdftoppm -f N -l N -r 150 -png book.pdf /tmp/page`, then read the PNG.
- **Scans or photos:** read the page images directly, 10–20 pages at a time.
- Find the pronunciation key and abbreviations list first (usually in the front matter); they tell you how to read the entries.

## 4. Write the file in parts

- Write to `imports/<short-name>-part<N>.json` (the folder is git-ignored: never commit import files, they contain text from the source). Start a new part every ~500 entries or ~50 pages, each a complete file with the same `source`.
- Only what the page states. A meaning you worked out, a segmentation the book doesn't show, or a romanization the book doesn't print is `inferred` or left out. When unsure, leave it out.
- `text` is copied exactly, including old spellings and diacritics. Never "correct" it.
- For scripture or other parallel texts, verse/line pairs are `aligned` phrases or sentences; prefer short, useful lines over long passages, and keep quotes to 15 words or fewer.

## 5. Check before handing over

```bash
node scripts/import-tool.mjs check imports/<short-name>-part*.json --pdf book.pdf
```

`--pdf` (text-layer PDFs only) checks each quote appears on its page; add `--page-offset N` if printed page numbers differ from PDF pages. Fix every reported problem (or drop the entry) and check again until it says ready. It exits non-zero while problems remain.

## 6. Hand over

Tell the person where the files are, how many entries each has (and how many were left out as guesses), and how to import: in the app, open the language → Teach → Import words from a book → Choose file (several parts can be chosen at once). Remind them the words arrive as drafts to record, and that open projects need a source they have the right to share (public domain, openly licensed, their own, or with permission).
