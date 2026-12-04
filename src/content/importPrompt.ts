/**
 * The instructions Claude follows when reading a source for domain/importFile.ts: pasted into Claude by
 * hand ("Use your Claude plan"), used by the Claude Code skill, and sent by the app itself when someone
 * connects their own API key.
 */
import { CATEGORIES } from './prompts';
import { IMPORT_FORMAT, IMPORT_VERSION } from '../domain/importFile';

export interface PromptSpace {
  name: string;
  variant: string;
  explain_in: string;
}

const langName = (space: PromptSpace) => (space.variant ? `${space.name} (${space.variant})` : space.name);

/** The rules for what to take from a source and how to write it down. */
export function importRules(space: PromptSpace): string {
  const explain = space.explain_in || 'English';
  return `1. Only what the source itself states. Give each item an "evidence" level:
   - "glossed": a dictionary entry, vocabulary list, glossary or translation line gives the meaning directly.
   - "aligned": a side-by-side or line-by-line translation pairs it with its meaning (for example verse by verse). Use this for phrases and sentences.
   - "inferred": anything you worked out yourself from context or grammar, or aren’t sure the source states. The app leaves these out, so when in doubt, mark it inferred.
2. "text": exactly as printed, in the source’s own script and spelling. Don’t modernise, correct or standardise it. If the source only uses Latin letters, put that in "text".
3. "romanization": only if the source prints one, or a pronunciation respelling. Never make one up. If the source explains how its spelling sounds (a pronunciation key), summarise that once in source.pronunciation_key.
4. "meaning": in ${explain}, short, like a dictionary gloss. Separate different senses with "; ". Put grammar (noun, plural, polite form…) and usage in "notes", and an example sentence with its translation in "example".
5. "page": the page number as printed (or the PDF page if none is printed). "quote": the exact words on that page that show the item, at most 15 words.
6. "kind": word, phrase or sentence. "category": one of ${CATEGORIES.map((c) => c.id).join(', ')}.
7. Skip anything you can’t read clearly, and anything that isn’t in ${space.name} itself. It’s better to miss an item than to guess.`;
}

/** For pasting into Claude with the source attached. */
export function claudeImportPrompt(space: PromptSpace): string {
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
  return `I’m collecting words in ${langName(space)} for a language-learning app. I’ve attached a source: scans, photos or a PDF of a book, textbook, dictionary, phrasebook, scripture or similar. Please pull out the words, phrases and sentences it teaches, as a file the app can import.

Rules:
${importRules(space)}
8. Long sources: go through in order. If everything won’t fit in one reply, stop after a complete item, close the JSON properly, and tell me the last page you finished. When I say “continue”, send the next part as a new complete file with the same "source".

Reply with one JSON code block and nothing inside it except the JSON (or a downloadable .json file, if you can make files). Use exactly this shape:
${JSON.stringify(example, null, 2)}`;
}

/** System prompt when the app sends pages to Claude itself (the reply format is enforced separately). */
export function readerSystemPrompt(space: PromptSpace): string {
  return `You help people record ${langName(space)}, a language with few learning materials, for a language-learning app. You’ll be given some pages of a source (a book, textbook, dictionary, phrasebook, scripture or similar) and you list the ${space.name} words, phrases and sentences those pages teach.

Rules:
${importRules(space)}
8. You only see some pages of the source at a time. List everything on these pages; don’t repeat items from the pronunciation key or front matter unless these pages teach them. If these pages explain how the spelling sounds, put a short summary in "pronunciation_key", otherwise leave it empty.
9. If the pages have no ${space.name} vocabulary (a title page, an index, a blank page), return an empty "entries" list.`;
}
