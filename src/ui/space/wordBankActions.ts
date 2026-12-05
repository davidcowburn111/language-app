/** Hiding and restoring suggested words in a language's word bank (teachers and maintainers). */
import { api } from '../../api';
import { PROMPT_BY_ID } from '../../content/prompts';
import { errorText, showToast } from '../../state';
import type { SpaceData } from './model';

/**
 * Hide or restore suggested words; returns the updated data (or null if it failed, after a toast).
 * With update, the "hidden" message offers Undo, which restores them into whatever the data is by then.
 */
export async function setHidden(data: SpaceData, promptIds: string[], hide: boolean, update?: (fn: (d: SpaceData) => SpaceData) => void): Promise<SpaceData | null> {
  try {
    const skipped = await api.skipPrompts(data.space.id, promptIds, hide);
    const one = promptIds.length === 1 ? PROMPT_BY_ID.get(promptIds[0]!)?.text : null;
    const what = one ? `“${one}”` : `${promptIds.length} suggested words`;
    const undo =
      hide && update
        ? {
            label: 'Undo',
            run: () =>
              void api
                .skipPrompts(data.space.id, promptIds, false)
                .then((list) => update((d) => ({ ...d, space: { ...d.space, skipped_prompts: list } })))
                .then(() => showToast(`${what} back in the word bank ✓`))
                .catch((e) => showToast(errorText(e))),
          }
        : undefined;
    showToast(hide ? `${what} hidden${undo ? '' : '. Bring it back any time in Settings → Word bank'}.` : `${what} back in the word bank ✓`, 4500, undo);
    return { ...data, space: { ...data.space, skipped_prompts: skipped } };
  } catch (e) {
    showToast(errorText(e));
    return null;
  }
}
