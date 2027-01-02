import type { Character, LevelUp, WorkshopStation } from '../types';
import { useUpdateCharacter, useUpsertWorkshopProgress } from './useApi';
import { dismissToast, toast } from './toast';

// The latest Undo per character and station. Any later change to that level
// makes the older one wrong, so it's closed.
const undoToasts = new Map<string, number>();

function closeUndo(key: string) {
  const id = undoToasts.get(key);
  if (id !== undefined) dismissToast(id);
  undoToasts.delete(key);
}

function offerUndo(key: string, title: string, { consumed }: LevelUp, undo: () => void) {
  const used = consumed.map(c => `${c.qty}× ${c.name}`).join(', ');
  undoToasts.set(key, toast(`${title}. Used ${used}`, {
    tone: 'success',
    duration: 12_000,
    action: { label: 'Undo', run: undo },
  }));
}

/**
 * Sets a workstation or Outpost level. Raising one uses up the character's
 * materials on the server; the toast says what went and can undo it.
 * Failed saves are reported by the query client's own error toast.
 */
export function useSetLevel() {
  const { mutateAsync: saveProgress } = useUpsertWorkshopProgress();
  const { mutateAsync: saveCharacter } = useUpdateCharacter();

  const setStationLevel = (character: Character, station: WorkshopStation, level: number) => {
    const key = `${character.id}:${station.id}`;
    const target = { character_id: character.id, station_id: station.id };
    closeUndo(key);
    saveProgress({ ...target, level }).then(({ level_up }) => {
      if (!level_up?.consumed.length) return;
      offerUndo(key, `${character.name}: ${station.name} is now level ${level}`, level_up, () => {
        saveProgress({ ...target, level: level_up.from, return_items: level_up.consumed }).catch(() => {});
      });
    }).catch(() => {});
  };

  const setOutpostLevel = (character: Character, level: number) => {
    const key = `${character.id}:outpost`;
    closeUndo(key);
    saveCharacter({ id: character.id, outpost_slots: level }).then(({ level_up }) => {
      if (!level_up?.consumed.length) return;
      offerUndo(key, `${character.name}: Outpost is now level ${level}`, level_up, () => {
        saveCharacter({ id: character.id, outpost_slots: level_up.from, return_items: level_up.consumed }).catch(() => {});
      });
    }).catch(() => {});
  };

  return { setStationLevel, setOutpostLevel };
}
