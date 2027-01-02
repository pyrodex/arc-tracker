import { useMemo } from 'react';
import { House } from 'lucide-react';
import type { WorkshopRequirement, WorkshopStation } from '../types';
import {
  useCharacterActivity,
  useOutpost,
  useUpsertArcPartTracking,
  useUpsertWorkshopMaterialTracking,
} from '../hooks/useApi';
import { useActiveCharacter } from '../hooks/useActiveCharacter';
import { useSetLevel } from '../hooks/useSetLevel';
import { useWorkshopRequirements } from '../hooks/useWorkshopRequirements';
import CharacterSwitcher from '../components/CharacterSwitcher';
import LastUpdated from '../components/LastUpdated';
import WorkshopStationCard from '../components/WorkshopStationCard';
import { outpostSlots } from '../lib/stash';

export default function Outpost() {
  const { characters, activeCharId, activeChar } = useActiveCharacter();
  const { data: outpost, isLoading } = useOutpost();
  const activity = useCharacterActivity(activeCharId);
  const { setOutpostLevel } = useSetLevel();
  const upsertMaterial = useUpsertWorkshopMaterialTracking();
  const upsertArcPart = useUpsertArcPartTracking();
  const getRequirementData = useWorkshopRequirements(activeCharId);

  // The Outpost upgrades like a workshop station, so it reuses that card.
  const station = useMemo<WorkshopStation | null>(
    () => outpost ? { id: 0, name: 'Outpost', slug: 'outpost', sort_order: 0, levels: outpost.levels } : null,
    [outpost],
  );

  const setCount = (req: WorkshopRequirement, count: number) => {
    if (!activeCharId) return;
    if (req.item_type === 'arc_part') {
      upsertArcPart.mutate({ character_id: activeCharId, part_id: req.item_id, count });
    } else {
      upsertMaterial.mutate({ character_id: activeCharId, material_id: req.item_id, count });
    }
  };

  if (characters.length === 0) {
    return (
      <div className="p-8 text-center">
        <p className="text-arc-muted mb-3">No characters yet. Create a character first.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col md:h-full">
      {/* Header */}
      <div className="px-4 sm:px-6 pt-4 sm:pt-6 pb-4 border-b border-arc-border bg-arc-panel/50 shrink-0">
        <div className="flex items-start sm:items-center justify-between mb-4 gap-3 flex-wrap">
          <div>
            <h1 className="text-2xl font-bold text-arc-text">Outpost</h1>
            <p className="text-xs text-arc-dim mt-0.5">
              Outpost level &amp; upgrade materials per character. Building a level uses up its materials; counts are shared with the Workshop.
            </p>
          </div>
          {activeChar && (
            <p className="text-xs text-arc-dim">
              editing <span className="font-semibold" style={{ color: activeChar.color }}>{activeChar.name}</span>
            </p>
          )}
        </div>

        {/* Character (shared across pages) */}
        <div className="flex items-center gap-2 flex-wrap">
          <CharacterSwitcher />
          <LastUpdated value={activity?.outpost ?? null} label="Level updated" className="ml-auto" />
        </div>
      </div>

      <div className="md:flex-1 md:overflow-auto p-4 sm:p-6">
        {isLoading ? (
          <div className="text-center py-16">
            <div className="inline-block w-6 h-6 border-2 border-arc-accent/30 border-t-arc-accent rounded-full animate-spin mb-3" />
            <p className="text-arc-muted text-sm">Loading Outpost data…</p>
          </div>
        ) : station && activeChar ? (
          <div className="max-w-4xl mx-auto">
            <WorkshopStationCard
              station={station}
              icon={House}
              currentLevel={outpostSlots(activeChar)}
              getRequirementData={getRequirementData}
              onSetLevel={(_, level) => setOutpostLevel(activeChar, level)}
              onSetCount={setCount}
            />
          </div>
        ) : (
          <p className="text-center py-16 text-arc-dim">Outpost data could not be loaded.</p>
        )}
      </div>
    </div>
  );
}
