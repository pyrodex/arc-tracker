export interface Blueprint {
  id: number;
  name: string;
  slug: string;
  category: BlueprintCategory;
  map: string;
  condition: string;
  containers: string | null;
  quest_reward: string | null;
  trials_reward: 0 | 1;
  in_game: 0 | 1;
  sort_order: number;
}

export type BlueprintCategory =
  | 'weapons'
  | 'mods'
  | 'explosives'
  | 'medicine'
  | 'augments'
  | 'utility'
  | 'keys'
  | 'crafting';

export interface CategoryCount {
  category: BlueprintCategory;
  count: number;
}

export interface Character {
  id: number;
  name: string;
  label: string | null;
  notes: string | null;
  color: string;
  sort_order: number;
  normal_stash: number;
  nomad_stash: number;
  expedition_stash: number;
  /** Outpost level, 0 = locked. */
  outpost_slots: number;
  parent_id: number | null;
  created_at: string;
}

export interface TrackingRecord {
  id: number;
  character_id: number;
  blueprint_id: number;
  learned: 0 | 1;
  extras: number;
  updated_at: string;
  blueprint_name?: string;
  slug?: string;
  category?: BlueprintCategory;
}

export interface TrackingMap {
  [blueprintId: number]: TrackingRecord;
}

export interface SummaryCharacter {
  id: number;
  name: string;
  label: string | null;
  color: string;
  learned_count: number;
  total_extras: number;
  total_blueprints: number;
  /** Outpost level, 0 = locked. */
  outpost_level: number;
  total_arc_parts: number;
  arc_parts_value: number;
  /** Gun builds defined for this character. */
  config_count: number;
  /** Total guns held across those builds (sum of quantities). */
  total_guns: number;
  /** Total value of those guns, weapons plus mods. */
  loadout_value: number;
  /** Stencils this character has learned. */
  stencils_learned: number;
  /** Spare stencils held by this character. */
  stencil_extras: number;
  total_stencils: number;
  /** Amplification components held (modules + materials). */
  total_amplification: number;
  amplification_modules: number;
  /** Value of held components with a known sell value. */
  amplification_value: number;
}

export interface Summary {
  totalBlueprints: number;
  totalStencils: number;
  totalCharacters: number;
  maxOutpostLevel: number;
  characters: SummaryCharacter[];
}

export interface UnlearnedBlueprint extends Blueprint {
  characters: CharacterLearnStatus[];
  unlearned_count: number;
  unlearned_by_any: boolean;
}

export interface CharacterLearnStatus {
  character_id: number;
  character_name: string;
  character_label: string | null;
  character_color: string;
  learned: boolean;
}

export interface ExtrasReport {
  blueprint_id: number;
  blueprint_name: string;
  slug: string;
  category: BlueprintCategory;
  total_extras: number;
  character_breakdown: CharacterExtras[];
}

export interface CharacterExtras {
  character_id: number;
  character_name: string;
  character_label: string | null;
  character_color: string;
  extras: number;
}

// ── Stencils ───────────────────────────────────────────────────────────────────

export type StencilRarity = 'legendary' | 'epic' | 'rare' | 'uncommon' | 'common';

export interface Stencil {
  id: number;
  name: string;
  slug: string;
  rarity: StencilRarity;
  /** Comma-separated list of weapons the stencil can be applied to. */
  weapons: string | null;
  sort_order: number;
}

export interface StencilTrackingRecord {
  id: number;
  character_id: number;
  stencil_id: number;
  learned: 0 | 1;
  extras: number;
  updated_at: string;
  stencil_name?: string;
  slug?: string;
  rarity?: StencilRarity;
}

export interface StencilTrackingMap {
  [stencilId: number]: StencilTrackingRecord;
}

export type StencilTrackingUpdate = {
  character_id: number;
  stencil_id: number;
  learned: boolean;
  extras: number;
};

export interface UnlearnedStencil extends Stencil {
  characters: CharacterLearnStatus[];
  unlearned_count: number;
  unlearned_by_any: boolean;
}

export interface StencilExtrasReport {
  stencil_id: number;
  stencil_name: string;
  slug: string;
  rarity: StencilRarity;
  total_extras: number;
  character_breakdown: CharacterExtras[];
}

// ── ARC Parts ──────────────────────────────────────────────────────────────────

export type ArcPartRarity = 'epic' | 'legendary';

export interface ArcPart {
  id: number;
  name: string;
  slug: string;
  rarity: ArcPartRarity;
  source: string;
  sell_value: number;
  sort_order: number;
}

export interface ArcPartTrackingRecord {
  id: number;
  character_id: number;
  part_id: number;
  count: number;
  updated_at: string;
  part_name?: string;
  slug?: string;
  rarity?: ArcPartRarity;
  source?: string;
}

export interface ArcPartTrackingMap {
  [partId: number]: ArcPartTrackingRecord;
}

export type ArcPartCountUpdate = {
  character_id: number;
  part_id: number;
  count: number;
};

export interface CharacterArcCount {
  character_id: number;
  character_name: string;
  character_label: string | null;
  character_color: string;
  count: number;
  value: number;
  /** Still needed for a workstation or Outpost level this character hasn't built. */
  needed: boolean;
}

export interface ArcPartsReport {
  part_id: number;
  part_name: string;
  slug: string;
  rarity: ArcPartRarity;
  source: string;
  sell_value: number;
  total_count: number;
  total_value: number;
  character_breakdown: CharacterArcCount[];
}

// ── Amplification ──────────────────────────────────────────────────────────────

export type AmplificationKind = 'module' | 'material';

export interface AmplificationComponent {
  id: number;
  name: string;
  slug: string;
  kind: AmplificationKind;
  /** Module Mk level 1–5; null for materials. */
  tier: number | null;
  /** Weapon rarity a module amplifies; null for materials. */
  unlocks: string | null;
  /** Item rarity where known. */
  rarity: string | null;
  /** Coins per unit; null where the value isn't known yet. */
  sell_value: number | null;
  /** Where it drops; null where unknown. */
  source: string | null;
  /** In-game weight per unit. */
  weight: number | null;
  /** Units per inventory slot. */
  stack_size: number | null;
  sort_order: number;
}

export interface AmplificationTrackingRecord {
  id: number;
  character_id: number;
  component_id: number;
  count: number;
  updated_at: string;
}

export interface AmplificationTrackingMap {
  [componentId: number]: AmplificationTrackingRecord;
}

export type AmplificationCountUpdate = {
  character_id: number;
  component_id: number;
  count: number;
};

export interface AmplificationReport {
  component_id: number;
  component_name: string;
  slug: string;
  kind: AmplificationKind;
  tier: number | null;
  unlocks: string | null;
  rarity: string | null;
  source: string | null;
  sell_value: number | null;
  total_count: number;
  total_value: number;
  character_breakdown: CharacterArcCount[];
}

// ── Workshop ───────────────────────────────────────────────────────────────────

export type WorkshopItemType = 'material' | 'arc_part';

export interface WorkshopRequirement {
  item_type: WorkshopItemType;
  item_id: number;
  name: string;
  slug: string;
  rarity: ArcPartRarity | null;
  source: string | null;
  qty_required: number;
}

export interface WorkshopLevel {
  level: number;
  /** Prerequisite beyond materials, e.g. "Requires the Outpost". */
  note: string | null;
  /** Tasks beyond materials (Outpost level 1); not tracked, only shown. */
  objectives?: string[];
  requirements: WorkshopRequirement[];
}

export interface WorkshopStation {
  id: number;
  name: string;
  slug: string;
  sort_order: number;
  levels: WorkshopLevel[];
}

export interface WorkshopStationProgress {
  station_id: number;
  level: number;
}

export interface WorkshopStationProgressMap {
  [stationId: number]: number;
}

export type WorkshopProgressUpdate = {
  character_id: number;
  station_id: number;
  level: number;
  return_items?: ConsumedItem[];
};

/** Something a level-up used up, in the amount actually taken. */
export interface ConsumedItem {
  item_type: WorkshopItemType;
  item_id: number;
  name: string;
  qty: number;
}

/** What saving a level returns when it went up. */
export interface LevelUp {
  from: number;
  consumed: ConsumedItem[];
}

export interface WorkshopMaterialTrackingRecord {
  id: number;
  character_id: number;
  material_id: number;
  count: number;
  updated_at: string;
  material_name?: string;
  slug?: string;
}

export interface WorkshopMaterialTrackingMap {
  [materialId: number]: WorkshopMaterialTrackingRecord;
}

export type WorkshopMaterialCountUpdate = {
  character_id: number;
  material_id: number;
  count: number;
};

export interface WorkshopCharacterCount {
  character_id: number;
  character_name: string;
  character_label: string | null;
  character_color: string;
  count: number;
  /** Still needed for a workstation or Outpost level this character hasn't built. */
  needed: boolean;
}

export interface WorkshopMaterialsReport {
  material_id: number;
  material_name: string;
  slug: string;
  total_count: number;
  character_breakdown: WorkshopCharacterCount[];
}

// ── Outpost ────────────────────────────────────────────────────────────────────

export interface OutpostInfo {
  max_level: number;
  levels: WorkshopLevel[];
}

/** A requirement against what one character holds. */
export interface OutpostNeed extends WorkshopRequirement {
  held: number;
  short: number;
}

export interface OutpostCharacterReport {
  character_id: number;
  character_name: string;
  character_label: string | null;
  character_color: string;
  level: number;
  /** The next level, or null at the top level. */
  next: { level: number; note: string | null; objectives: string[]; requirements: OutpostNeed[] } | null;
  /** Everything still needed to reach the top level, summed by item. */
  remaining: OutpostNeed[];
}

export interface OutpostReport {
  max_level: number;
  characters: OutpostCharacterReport[];
}

// ── Gun configurations ─────────────────────────────────────────────────────────

export type ModSlot = 'muzzle' | 'underbarrel' | 'stock' | 'magazine' | 'tech';

/** Narrows a slot to a weapon family — shotgun muzzles, magazine sizes. */
export type ModVariant = 'shotgun' | 'light' | 'medium';

export interface ModSlotMeta {
  slot: ModSlot;
  label: string;
  sort_order: number;
}

export interface WeaponMod {
  id: number;
  name: string;
  slug: string;
  slot: ModSlot;
  variant: ModVariant | null;
  craftable: 0 | 1;
  /** null for loot-only mods and for tier I mods that have no seeded blueprint. */
  blueprint_id: number | null;
  blueprint_slug: string | null;
  sell_value: number;
  sort_order: number;
}

export interface WeaponModCatalog {
  slots: ModSlotMeta[];
  mods: WeaponMod[];
}

/** A mod as it appears attached to a config (catalog fields, no join noise). */
export interface ConfigMod {
  id: number;
  name: string;
  slug: string;
  slot: ModSlot;
  variant: ModVariant | null;
  craftable: 0 | 1;
  sell_value: number;
}

export type WeaponClass =
  | 'Assault Rifle' | 'Battle Rifle' | 'SMG' | 'Shotgun' | 'Pistol'
  | 'Hand Cannon' | 'LMG' | 'Sniper Rifle' | 'Special';

export interface Weapon {
  id: number;
  name: string;
  slug: string;
  class: WeaponClass;
  rarity: string | null;
  /** Gunsmith level needed to craft tier I, or null if not craftable there. */
  gunsmith_level: number | null;
  /** 0 for Legendary weapons, which cannot be upgraded. */
  tiered: 0 | 1;
  /** null for the seven weapons unlocked by the Gunsmith with no blueprint. */
  blueprint_id: number | null;
  blueprint_slug: string | null;
  /** Amplification Module Mk. (1–5) needed to amplify; null if it can't be. */
  amp_module: number | null;
  sort_order: number;
}

/** One amplification option for a weapon (Level 5). */
export interface WeaponAmplification {
  id: number;
  weapon_id: number;
  name: string;
  description: string | null;
  effects: string[];
  /** Amplified Research that unlocks it; null when none is listed. */
  research: string | null;
  /** Activation cost; names match the Amplification / ARC Parts catalogs. */
  materials: Array<{ name: string; qty: number }>;
  /** Options that must already be active on the weapon. */
  requires: string[];
  /** Options it can't be combined with; 'Magazine Mod' / 'Stock Mod' block a mod slot. */
  conflicts: string[];
}

export interface WeaponCatalog {
  classes: WeaponClass[];
  weapons: Weapon[];
  amplifications: WeaponAmplification[];
}

export interface GunConfig {
  id: number;
  character_id: number;
  weapon_id: number;
  name: string | null;
  tier: number | null;
  quantity: number;
  weapon_value: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
  weapon_name: string;
  weapon_slug: string;
  weapon_class: WeaponClass;
  weapon_rarity: string | null;
  gunsmith_level: number | null;
  tiered: 0 | 1;
  /** The weapon's blueprint, if it has one. Null for Gunsmith-unlocked guns. */
  blueprint_id: number | null;
  mods: ConfigMod[];
  /** 1 once amplified to Level 5. Tiered weapons are then stored at tier IV. */
  amplified: 0 | 1;
  amp_module: number | null;
  amplifications: WeaponAmplification[];
  /** Per-gun cost of the amplification; null unless amplified. */
  amplification_cost: {
    module: string;
    materials: Array<{ name: string; qty: number }>;
    research: string[];
  } | null;
  /** Derived server-side: sum of attached mod prices. */
  mods_value: number;
  /** Derived server-side: weapon_value + mods_value. */
  unit_value: number;
  /** Derived server-side: unit_value × quantity. */
  total_value: number;
  /** Seeded wiki price for this weapon at this tier; null when unknown. */
  catalog_weapon_value: number | null;
}

/** Seeded weapon sale prices: weapon id → tier → value. Tier 0 = untiered. */
export interface WeaponPriceCatalog {
  prices: Record<number, Record<number, number>>;
  rows: Array<{
    weapon_id: number;
    tier: number;
    sell_value: number;
    weapon_name: string;
  }>;
}

export type CreateGunConfigPayload = {
  character_id: number;
  weapon_id: number;
  name?: string | null;
  tier?: number | null;
  quantity?: number;
  weapon_value?: number;
  notes?: string | null;
  mod_ids?: number[];
  amplified?: boolean;
  amplification_ids?: number[];
};

/** Omitting mod_ids leaves the attached mods untouched; [] strips them. */
export type UpdateGunConfigPayload = Partial<Omit<CreateGunConfigPayload, 'character_id'>>;

export interface GunConfigCharacterReport {
  character_id: number;
  character_name: string;
  character_label: string | null;
  character_color: string;
  config_count: number;
  total_guns: number;
  total_value: number;
  configs: GunConfig[];
}

export interface GunConfigWeaponReport {
  weapon_id: number;
  weapon_name: string;
  weapon_slug: string;
  weapon_class: WeaponClass;
  config_count: number;
  total_guns: number;
}

export interface GunConfigModUsage {
  mod_id: number;
  mod_name: string;
  slug: string;
  slot: ModSlot;
  variant: ModVariant | null;
  craftable: 0 | 1;
  sell_value: number;
  /** Distinct builds this mod appears on. */
  build_count: number;
  /** Guns carrying it, weighted by each build's quantity. */
  gun_count: number;
  total_value: number;
}

export interface GunConfigsReport {
  characters: GunConfigCharacterReport[];
  weapons: GunConfigWeaponReport[];
  mods: GunConfigModUsage[];
  amplifications: GunConfigAmplificationUsage[];
  slots: ModSlotMeta[];
  totals: {
    config_count: number;
    total_guns: number;
    total_value: number;
    amplified_builds: number;
    amplified_guns: number;
  };
}

export interface GunConfigAmplificationUsage {
  amplification_id: number;
  amplification_name: string;
  weapon_id: number;
  weapon_name: string;
  build_count: number;
  gun_count: number;
}

// ── Activity ───────────────────────────────────────────────────────────────────

export type ActivityArea = 'blueprints' | 'stencils' | 'arc_parts' | 'amplification' | 'workshop' | 'outpost' | 'loadouts';

/** UTC timestamps (…Z), or null where the area has never been touched. */
export interface CharacterActivity {
  character_id: number;
  blueprints: string | null;
  stencils: string | null;
  arc_parts: string | null;
  amplification: string | null;
  workshop: string | null;
  outpost: string | null;
  loadouts: string | null;
  /** Newest of the areas above. */
  latest: string | null;
}

export interface ActivityReport {
  areas: ActivityArea[];
  characters: CharacterActivity[];
}

// ── Characters ─────────────────────────────────────────────────────────────────

export type CreateCharacterPayload = {
  name: string;
  label?: string;
  notes?: string;
  color?: string;
  parent_id?: number | null;
};

export type UpdateCharacterPayload = Partial<CreateCharacterPayload & { sort_order: number; normal_stash: number; nomad_stash: number; expedition_stash: number; outpost_slots: number; return_items: ConsumedItem[] }>;

export type TrackingUpdate = {
  character_id: number;
  blueprint_id: number;
  learned: boolean;
  extras: number;
};
