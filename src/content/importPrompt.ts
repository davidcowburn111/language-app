/**
 * The instructions someone pastes into Claude (claude.ai, the Claude app, or Claude Code) together with
 * scans or a PDF of a source, so Claude writes an import file for domain/importFile.ts.
 */
import { CATEGORIES } from './prompts';
import { IMPORT_FORMAT, IMPORT_VERSION } from '../domain/importFile';

export interface PromptSpace {
  name: string;
  variant: string;
  explain_in: string;
}

export function claudeImportPrompt(space: PromptSpace): string {
  const lang = space.variant ? `${space.name} (${space.variant})` : space.name;
  const explain = space.explain_in || 'English';
  const example = {
    format: IMPORT_FORMAT,
    version: IMPORT_VERSION,
    language: space.name,
    variant: space.variant,
    source: { title: '…', author: '…', year: '…', kind: 'dictionary', pronunciation_key: '…or empty' },
    entries: [
      { text: '…as printed…', romanization: '', meaning: '…', kind: 'word', category: 'food', notes: '', example: '', page: '12', quote: '…', evidence: 'glossed' },
    ],
  };
  return `I’m collecting words in ${lang} for a language-learning app. I’ve attached a source: scans, photos or a PDF of a book, textbook, dictionary, phrasebook, scripture or similar. Please pull out the words, phrases and sentences it teaches, as a file the app can import.

Rules:
1. Only what the source itself states. Give each item an "evidence" level:
   - "glossed": a dictionary entry, vocabulary list, glossary or translation line gives the meaning directly.
   - "aligned": a side-by-side or line-by-line translation pairs it with its meaning (for example verse by verse). Use this for phrases and sentences.
   - "inferred": anything you worked out yourself from context or grammar, or aren’t sure the source states. The app leaves these out, so when in doubt, mark it inferred.
2. "text": exactly as printed, in the source’s own script and spelling. Don’t modernise, correct or standardise it. If the source only uses Latin letters, put that in "text".
3. "romanization": only if the source prints one, or a pronunciation respelling. Never make one up. If the source explains how its spelling sounds (a pronunciation key), summarise that once in source.pronunciation_key.
4. "meaning": in ${explain}, short, like a dictionary gloss. Separate different senses with "; ". Put grammar (noun, plural, polite form…) and usage in "notes", and an example sentence with its translation in "example".
5. "page": the page number as printed (or the PDF page if none is printed). "quote": the exact words on that page that show the item, at most 15 words.
6. "kind": word, phrase or sentence. "category": one of ${CATEGORIES.map((c) => c.id).join(', ')}.
7. Skip anything you can’t read clearly, and anything that isn’t in ${space.name} itself. It’s better to miss an item than to guess.
8. Long sources: go through in order. If everything won’t fit in one reply, stop after a complete item, close the JSON properly, and tell me the last page you finished. When I say “continue”, send the next part as a new complete file with the same "source".

Reply with one JSON code block and nothing inside it except the JSON (or a downloadable .json file, if you can make files). Use exactly this shape:
${JSON.stringify(example, null, 2)}`;
}
