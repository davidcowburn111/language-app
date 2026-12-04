/** Hiding and restoring prompts in a space's word bank (teachers and maintainers). */
import { api } from '../../api';
import { PROMPT_BY_ID } from '../../content/prompts';
import { errorText, showToast } from '../../state';
import type { SpaceData } from './model';

/** Hide or restore prompts; returns the updated space data (or null if it failed, after a toast). */
export async function setHidden(data: SpaceData, promptIds: string[], hide: boolean): Promise<SpaceData | null> {
  try {
    const skipped = await api.skipPrompts(data.space.id, promptIds, hide);
    const one = promptIds.length === 1 ? PROMPT_BY_ID.get(promptIds[0]!)?.text : null;
    showToast(
      hide
        ? `${one ? `“${one}”` : `${promptIds.length} prompts`} hidden. Bring ${one ? 'it' : 'them'} back any time in Settings → Word bank.`
        : `${one ? `“${one}”` : `${promptIds.length} prompts`} back in the word bank ✓`,
      4500,
    );
    return { ...data, space: { ...data.space, skipped_prompts: skipped } };
  } catch (e) {
    showToast(errorText(e));
    return null;
  }
}
