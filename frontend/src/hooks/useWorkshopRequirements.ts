import { useCallback, useMemo } from 'react';
import type { WorkshopCharacterCount, WorkshopRequirement } from '../types';
import {
  useWorkshopMaterialsTrackingMap,
  useWorkshopMaterialsReport,
  useArcPartsTrackingMap,
  useArcPartsReport,
} from './useApi';

export interface RequirementData {
  /** This character's count plus the other characters' extras. */
  availableCount: number;
  /** Characters holding extras: ones with no unbuilt level that needs the item. */
  extras: WorkshopCharacterCount[];
  /** Held by the given character. */
  activeCount: number;
}

/** Who holds a requirement: a workshop material or an ARC part, which live in different tables. */
function useHoldings() {
  const { data: materialsReport = [] } = useWorkshopMaterialsReport();
  const { data: arcPartsReport = [] } = useArcPartsReport();

  const materialReportById = useMemo(
    () => Object.fromEntries(materialsReport.map(r => [r.material_id, r])),
    [materialsReport],
  );
  const arcPartReportById = useMemo(
    () => Object.fromEntries(arcPartsReport.map(r => [r.part_id, r])),
    [arcPartsReport],
  );

  return useCallback((req: WorkshopRequirement): WorkshopCharacterCount[] =>
    (req.item_type === 'arc_part' ? arcPartReportById : materialReportById)[req.item_id]?.character_breakdown ?? [],
  [arcPartReportById, materialReportById]);
}

function requirementData(breakdown: WorkshopCharacterCount[], characterId: number | null, activeCount: number): RequirementData {
  const extras = breakdown.filter(cb => !cb.needed);
  return {
    availableCount: extras
      .filter(cb => cb.character_id !== characterId)
      .reduce((sum, cb) => sum + cb.count, activeCount),
    extras,
    activeCount,
  };
}

/**
 * Counts behind each workshop requirement for one character, plus the extras
 * characters hold. A character's items only become extras once every
 * workstation and Outpost level of theirs that needs them is built.
 */
export function useWorkshopRequirements(characterId: number | null) {
  const { trackingMap: materialTrackingMap } = useWorkshopMaterialsTrackingMap(characterId);
  const { trackingMap: arcPartTrackingMap } = useArcPartsTrackingMap(characterId);
  const holdings = useHoldings();

  return useCallback((req: WorkshopRequirement): RequirementData => {
    const trackingMap = req.item_type === 'arc_part' ? arcPartTrackingMap : materialTrackingMap;
    return requirementData(holdings(req), characterId, trackingMap[req.item_id]?.count ?? 0);
  }, [characterId, holdings, arcPartTrackingMap, materialTrackingMap]);
}

/** The same counts for any character, for views that cover all of them. */
export function useAllWorkshopRequirements() {
  const holdings = useHoldings();

  return useCallback((characterId: number) => (req: WorkshopRequirement): RequirementData => {
    const breakdown = holdings(req);
    const held = breakdown.find(cb => cb.character_id === characterId)?.count ?? 0;
    return requirementData(breakdown, characterId, held);
  }, [holdings]);
}
