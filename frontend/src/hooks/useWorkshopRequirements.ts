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

/**
 * Counts behind each workshop requirement for one character, plus the extras
 * characters hold. A character's items only become extras once every
 * workstation and Outpost level of theirs that needs them is built. Requirements can be workshop materials or ARC parts
 * (e.g. Bully Fragmenter), which live in different tables.
 */
export function useWorkshopRequirements(characterId: number | null) {
  const { trackingMap: materialTrackingMap } = useWorkshopMaterialsTrackingMap(characterId);
  const { trackingMap: arcPartTrackingMap } = useArcPartsTrackingMap(characterId);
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

  return useCallback((req: WorkshopRequirement): RequirementData => {
    const isArcPart = req.item_type === 'arc_part';
    const breakdown: WorkshopCharacterCount[] =
      (isArcPart ? arcPartReportById : materialReportById)[req.item_id]?.character_breakdown ?? [];
    const activeCount = (isArcPart ? arcPartTrackingMap : materialTrackingMap)[req.item_id]?.count ?? 0;
    const extras = breakdown.filter(cb => !cb.needed);
    return {
      availableCount: extras
        .filter(cb => cb.character_id !== characterId)
        .reduce((sum, cb) => sum + cb.count, activeCount),
      extras,
      activeCount,
    };
  }, [characterId, arcPartReportById, materialReportById, arcPartTrackingMap, materialTrackingMap]);
}
