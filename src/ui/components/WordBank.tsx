/** Choosing a language's word bank: how many built-in prompts to start with, and from which categories. */
import { useState } from 'preact/hooks';
import { BANK_CATEGORIES, WORD_BANK_SIZES, countFor, countsByCategory, roughCount, type WordBankLevel } from '../../content/wordBank';

export function WordBankPicker({
  level,
  categories,
  onChange,
}: {
  level: WordBankLevel;
  /** Empty = every category. */
  categories: string[];
  onChange: (level: WordBankLevel, categories: string[]) => void;
}) {
  const [open, setOpen] = useState(categories.length > 0);
  const counts = countsByCategory(level === 0 ? 4 : level);
  const all = BANK_CATEGORIES.map((c) => c.id);
  const chosen = categories.length ? categories : all;
  const toggle = (id: string) => {
    const next = chosen.includes(id) ? chosen.filter((c) => c !== id) : [...chosen, id];
    if (!next.length) return; // keep at least one (pick "None" for an empty word bank)
    // Every category ticked is stored as "all", so new categories are included later too.
    onChange(level, next.length === all.length ? [] : all.filter((c) => next.includes(c)));
  };

  return (
    <div class="stack-sm">
      <div class="bank-sizes" role="radiogroup" aria-label="Word bank size">
        {WORD_BANK_SIZES.map((s) => {
          const n = countFor(s.level, categories);
          return (
            <button
              type="button"
              key={s.level}
              role="radio"
              aria-checked={level === s.level}
              class={`bank-size ${level === s.level ? 'on' : ''}`}
              onClick={() => onChange(s.level, categories)}
              data-testid={`bank-size-${s.level}`}
            >
              <span class="bank-size-head">
                <strong>{s.title}</strong>
                <span class="bank-size-count">{s.level === 0 ? '0' : roughCount(n)}</span>
              </span>
              <span class="small muted">{s.description}</span>
            </button>
          );
        })}
      </div>
      {level > 0 && (
        <>
          <button type="button" class="link" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="bank-categories-toggle">
            {open ? 'Hide categories' : categories.length ? `${categories.length} of ${all.length} categories ▸` : 'All categories ▸ choose'}
          </button>
          {open && (
            <div class="stack-sm">
              <div class="row">
                <button type="button" class="btn btn-small" onClick={() => onChange(level, [])}>
                  All
                </button>
                <button type="button" class="btn btn-small" onClick={() => onChange(level, ['greet'])}>
                  Just greetings
                </button>
              </div>
              <div class="bank-cats">
                {BANK_CATEGORIES.map((c) => (
                  <label key={c.id} class={`check-row bank-cat ${counts.get(c.id) ? '' : 'muted'}`}>
                    <input type="checkbox" checked={chosen.includes(c.id)} onChange={() => toggle(c.id)} data-testid={`bank-cat-${c.id}`} />
                    <span class="grow">
                      {c.icon} {c.title}
                    </span>
                    <span class="small muted">{counts.get(c.id) ?? 0}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
