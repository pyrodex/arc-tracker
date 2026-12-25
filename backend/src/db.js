'use strict';

const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const BLUEPRINTS = require('./blueprints');
const ARC_PARTS = require('./arc-parts');
const STENCILS = require('./stencils');
const AMPLIFICATION_COMPONENTS = require('./amplification');
const WORKSHOP_STATIONS = require('./workshop');
const { OUTPOST_LEVELS } = require('./outpost');
const { WEAPON_MODS, MOD_SLOTS } = require('./weapon-mods');
const WEAPON_PRICES = require('./weapon-prices');
const { WEAPONS, WEAPON_CLASSES } = require('./weapons');
const { WEAPON_AMPLIFICATIONS } = require('./weapon-amplifications');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '../../data');
const DB_PATH = path.join(DATA_DIR, 'arc-tracker.db');

fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('synchronous = NORMAL');

function slugify(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS blueprints (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      name          TEXT    NOT NULL UNIQUE,
      slug          TEXT    NOT NULL UNIQUE,
      category      TEXT    NOT NULL,
      map           TEXT,
      condition     TEXT,
      containers    TEXT,
      quest_reward  TEXT,
      trials_reward INTEGER DEFAULT 0,
      in_game       INTEGER DEFAULT 1,
      sort_order    INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS characters (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      name         TEXT    NOT NULL,
      label        TEXT,
      notes        TEXT,
      color        TEXT    NOT NULL DEFAULT '#3b82f6',
      sort_order   INTEGER DEFAULT 0,
      normal_stash INTEGER DEFAULT 0,
      nomad_stash  INTEGER DEFAULT 0,
      expedition_stash INTEGER DEFAULT 0,
      outpost_slots INTEGER DEFAULT 0, -- Outpost level, 0 = locked
      outpost_updated_at TEXT,
      parent_id    INTEGER REFERENCES characters(id) ON DELETE SET NULL,
      created_at   TEXT    DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS blueprint_tracking (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      character_id INTEGER NOT NULL,
      blueprint_id INTEGER NOT NULL,
      learned      INTEGER DEFAULT 0,
      extras       INTEGER DEFAULT 0,
      updated_at   TEXT    DEFAULT (datetime('now')),
      FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE,
      FOREIGN KEY (blueprint_id) REFERENCES blueprints(id),
      UNIQUE(character_id, blueprint_id)
    );

    CREATE INDEX IF NOT EXISTS idx_tracking_char   ON blueprint_tracking(character_id);
    CREATE INDEX IF NOT EXISTS idx_tracking_bp     ON blueprint_tracking(blueprint_id);
    CREATE INDEX IF NOT EXISTS idx_blueprints_cat  ON blueprints(category);

    -- Weapon stencils: cosmetic finishes that are found, then learned and
    -- crafted, so they're tracked exactly like blueprints (learned + extras).
    CREATE TABLE IF NOT EXISTS stencils (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT    NOT NULL UNIQUE,
      slug       TEXT    NOT NULL UNIQUE,
      rarity     TEXT    NOT NULL,
      weapons    TEXT,
      sort_order INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS stencil_tracking (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      character_id INTEGER NOT NULL,
      stencil_id   INTEGER NOT NULL,
      learned      INTEGER DEFAULT 0,
      extras       INTEGER DEFAULT 0,
      updated_at   TEXT    DEFAULT (datetime('now')),
      FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE,
      FOREIGN KEY (stencil_id)   REFERENCES stencils(id),
      UNIQUE(character_id, stencil_id)
    );

    CREATE INDEX IF NOT EXISTS idx_stencil_tracking_char    ON stencil_tracking(character_id);
    CREATE INDEX IF NOT EXISTS idx_stencil_tracking_stencil ON stencil_tracking(stencil_id);

    -- Weapon Amplification components (modules + materials), counted per
    -- character like ARC parts. sell_value is NULL where the value is unknown.
    CREATE TABLE IF NOT EXISTS amplification_components (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT    NOT NULL UNIQUE,
      slug       TEXT    NOT NULL UNIQUE,
      kind       TEXT    NOT NULL CHECK (kind IN ('module', 'material')),
      tier       INTEGER,
      unlocks    TEXT,
      rarity     TEXT,
      sell_value INTEGER,
      source     TEXT,
      weight     REAL,
      stack_size INTEGER,
      sort_order INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS amplification_tracking (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      character_id INTEGER NOT NULL,
      component_id INTEGER NOT NULL,
      count        INTEGER DEFAULT 0,
      updated_at   TEXT    DEFAULT (datetime('now')),
      FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE,
      FOREIGN KEY (component_id) REFERENCES amplification_components(id),
      UNIQUE(character_id, component_id)
    );

    CREATE INDEX IF NOT EXISTS idx_amp_tracking_char      ON amplification_tracking(character_id);
    CREATE INDEX IF NOT EXISTS idx_amp_tracking_component ON amplification_tracking(component_id);

    CREATE TABLE IF NOT EXISTS arc_parts (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT    NOT NULL UNIQUE,
      slug       TEXT    NOT NULL UNIQUE,
      rarity     TEXT    NOT NULL,
      source     TEXT    NOT NULL,
      sell_value INTEGER DEFAULT 0,
      sort_order INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS arc_parts_tracking (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      character_id INTEGER NOT NULL,
      part_id      INTEGER NOT NULL,
      count        INTEGER DEFAULT 0,
      updated_at   TEXT    DEFAULT (datetime('now')),
      FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE,
      FOREIGN KEY (part_id)      REFERENCES arc_parts(id),
      UNIQUE(character_id, part_id)
    );

    CREATE INDEX IF NOT EXISTS idx_arc_tracking_char ON arc_parts_tracking(character_id);
    CREATE INDEX IF NOT EXISTS idx_arc_tracking_part ON arc_parts_tracking(part_id);

    CREATE TABLE IF NOT EXISTS workshop_stations (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT    NOT NULL UNIQUE,
      slug       TEXT    NOT NULL UNIQUE,
      sort_order INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS workshop_materials (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT    NOT NULL UNIQUE,
      slug       TEXT    NOT NULL UNIQUE,
      sort_order INTEGER DEFAULT 0
    );

    -- item_type/item_id is a lightweight polymorphic reference: 'material' points
    -- at workshop_materials, 'arc_part' points at the existing arc_parts table so
    -- items tracked in both places (e.g. Bastion Cell) share one count.
    CREATE TABLE IF NOT EXISTS workshop_requirements (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      station_id   INTEGER NOT NULL,
      level        INTEGER NOT NULL,
      item_type    TEXT    NOT NULL CHECK (item_type IN ('material', 'arc_part')),
      item_id      INTEGER NOT NULL,
      qty_required INTEGER NOT NULL,
      sort_order   INTEGER DEFAULT 0,
      FOREIGN KEY (station_id) REFERENCES workshop_stations(id),
      UNIQUE(station_id, level, item_type, item_id)
    );

    CREATE INDEX IF NOT EXISTS idx_workshop_req_station ON workshop_requirements(station_id);

    CREATE TABLE IF NOT EXISTS workshop_material_tracking (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      character_id INTEGER NOT NULL,
      material_id  INTEGER NOT NULL,
      count        INTEGER DEFAULT 0,
      updated_at   TEXT    DEFAULT (datetime('now')),
      FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE,
      FOREIGN KEY (material_id) REFERENCES workshop_materials(id),
      UNIQUE(character_id, material_id)
    );

    CREATE INDEX IF NOT EXISTS idx_workshop_mat_tracking_char ON workshop_material_tracking(character_id);
    CREATE INDEX IF NOT EXISTS idx_workshop_mat_tracking_mat  ON workshop_material_tracking(material_id);

    CREATE TABLE IF NOT EXISTS workshop_station_progress (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      character_id INTEGER NOT NULL,
      station_id   INTEGER NOT NULL,
      level        INTEGER DEFAULT 0,
      updated_at   TEXT    DEFAULT (datetime('now')),
      FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE,
      FOREIGN KEY (station_id) REFERENCES workshop_stations(id),
      UNIQUE(character_id, station_id)
    );

    CREATE INDEX IF NOT EXISTS idx_workshop_progress_char ON workshop_station_progress(character_id);

    -- Gun mod catalog. A superset of the 'mods' blueprints: it also carries the
    -- tier I mods and the loot-only mods, neither of which has a blueprint row.
    -- blueprint_id is NULL for anything that cannot be crafted.
    CREATE TABLE IF NOT EXISTS weapon_mods (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      name         TEXT    NOT NULL UNIQUE,
      slug         TEXT    NOT NULL UNIQUE,
      slot         TEXT    NOT NULL CHECK (slot IN ('muzzle','underbarrel','stock','magazine','tech')),
      variant      TEXT,
      craftable    INTEGER DEFAULT 1,
      blueprint_id INTEGER REFERENCES blueprints(id),
      sell_value   INTEGER DEFAULT 0,
      sort_order   INTEGER DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_weapon_mods_slot ON weapon_mods(slot);

    -- Weapon catalog. A superset of the 'weapons' blueprints: it also carries
    -- the seven guns unlocked by levelling the Gunsmith, which have no
    -- blueprint. blueprint_id is NULL for those.
    CREATE TABLE IF NOT EXISTS weapons (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      name           TEXT    NOT NULL UNIQUE,
      slug           TEXT    NOT NULL UNIQUE,
      class          TEXT    NOT NULL,
      rarity         TEXT,
      gunsmith_level INTEGER,
      tiered         INTEGER DEFAULT 1,
      blueprint_id   INTEGER REFERENCES blueprints(id),
      sort_order     INTEGER DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_weapons_class ON weapons(class);

    -- A specific build: a weapon at a tier, owned by one character, with a
    -- quantity and the weapon's own value at that tier. Mod values come from
    -- the catalog; weapon value is per-config because it varies by tier.
    CREATE TABLE IF NOT EXISTS gun_configs (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      character_id  INTEGER NOT NULL,
      weapon_id     INTEGER NOT NULL,
      name          TEXT,
      tier          INTEGER CHECK (tier IS NULL OR (tier >= 1 AND tier <= 4)),
      quantity      INTEGER DEFAULT 0,
      weapon_value  INTEGER DEFAULT 0,
      notes         TEXT,
      created_at    TEXT    DEFAULT (datetime('now')),
      updated_at    TEXT    DEFAULT (datetime('now')),
      FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE,
      FOREIGN KEY (weapon_id)    REFERENCES weapons(id)
    );

    CREATE INDEX IF NOT EXISTS idx_gun_configs_char ON gun_configs(character_id);

    -- UNIQUE(config_id, slot) is what enforces "one mod per slot" — the rule
    -- lives in the schema so the API cannot drift from it.
    CREATE TABLE IF NOT EXISTS gun_config_mods (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      config_id INTEGER NOT NULL,
      mod_id    INTEGER NOT NULL,
      slot      TEXT    NOT NULL,
      FOREIGN KEY (config_id) REFERENCES gun_configs(id) ON DELETE CASCADE,
      FOREIGN KEY (mod_id)    REFERENCES weapon_mods(id),
      UNIQUE(config_id, slot),
      UNIQUE(config_id, mod_id)
    );

    CREATE INDEX IF NOT EXISTS idx_gun_config_mods_config ON gun_config_mods(config_id);

    -- Amplification options per weapon (Level 5). effects / materials /
    -- requires / conflicts are JSON arrays; requires and conflicts hold option
    -- names on the same weapon, or 'Magazine Mod' / 'Stock Mod' for a mod slot.
    CREATE TABLE IF NOT EXISTS weapon_amplifications (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      weapon_id   INTEGER NOT NULL,
      name        TEXT    NOT NULL,
      description TEXT,
      effects     TEXT    NOT NULL DEFAULT '[]',
      research    TEXT,
      materials   TEXT    NOT NULL DEFAULT '[]',
      requires    TEXT    NOT NULL DEFAULT '[]',
      conflicts   TEXT    NOT NULL DEFAULT '[]',
      sort_order  INTEGER DEFAULT 0,
      FOREIGN KEY (weapon_id) REFERENCES weapons(id),
      UNIQUE(weapon_id, name)
    );

    -- Amplifications active on an amplified build. The rules (same weapon,
    -- requires, conflicts) are checked by the API before rows are written.
    CREATE TABLE IF NOT EXISTS gun_config_amplifications (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      config_id        INTEGER NOT NULL,
      amplification_id INTEGER NOT NULL,
      FOREIGN KEY (config_id)        REFERENCES gun_configs(id) ON DELETE CASCADE,
      FOREIGN KEY (amplification_id) REFERENCES weapon_amplifications(id),
      UNIQUE(config_id, amplification_id)
    );

    CREATE INDEX IF NOT EXISTS idx_gun_config_amps_config ON gun_config_amplifications(config_id);

    -- Seeded weapon sale prices per tier. tier 0 means "cannot be upgraded"
    -- and holds the weapon's single price; 0 rather than NULL because SQLite
    -- treats NULLs as distinct in a UNIQUE index.
    -- A build stores its own weapon_value, so this table is a default source,
    -- never written to by the app.
    CREATE TABLE IF NOT EXISTS weapon_prices (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      weapon_id  INTEGER NOT NULL,
      tier       INTEGER NOT NULL,
      sell_value INTEGER NOT NULL,
      FOREIGN KEY (weapon_id) REFERENCES weapons(id),
      UNIQUE(weapon_id, tier)
    );
  `);
}

function seedBlueprints() {
  const categoryOrder = ['weapons', 'mods', 'explosives', 'medicine', 'augments', 'utility', 'keys', 'crafting'];

  const insert = db.prepare(`
    INSERT OR IGNORE INTO blueprints
      (name, slug, category, map, condition, containers, quest_reward, trials_reward, in_game, sort_order)
    VALUES
      (@name, @slug, @category, @map, @condition, @containers, @quest_reward, @trials_reward, @in_game, @sort_order)
  `);

  // Sync mutable fields so seed corrections are reflected in existing databases.
  const syncFields = db.prepare(`
    UPDATE blueprints
    SET category = @category, in_game = @in_game
    WHERE name = @name AND (category != @category OR in_game != @in_game)
  `);

  const upsertMany = db.transaction((blueprints) => {
    blueprints.forEach((bp, i) => {
      const in_game = bp.in_game === false ? 0 : 1;
      insert.run({
        name: bp.name,
        slug: slugify(bp.name),
        category: bp.category,
        map: bp.map || 'All',
        condition: bp.condition || 'Any',
        containers: bp.containers || null,
        quest_reward: bp.quest_reward || null,
        trials_reward: bp.trials_reward ? 1 : 0,
        in_game,
        sort_order: categoryOrder.indexOf(bp.category) * 100 + i,
      });
      syncFields.run({ name: bp.name, category: bp.category, in_game });
    });
  });

  const before = db.prepare('SELECT COUNT(*) as c FROM blueprints').get().c;
  upsertMany(BLUEPRINTS);
  const after = db.prepare('SELECT COUNT(*) as c FROM blueprints').get().c;
  if (after > before) console.log(`Seeded ${after - before} new blueprint(s) (total: ${after})`);
}

function seedArcParts() {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO arc_parts (name, slug, rarity, source, sell_value, sort_order)
    VALUES (@name, @slug, @rarity, @source, @sell_value, @sort_order)
  `);

  const syncFields = db.prepare(`
    UPDATE arc_parts
    SET rarity = @rarity, source = @source, sell_value = @sell_value
    WHERE name = @name AND (rarity != @rarity OR source != @source OR sell_value != @sell_value)
  `);

  const upsertMany = db.transaction((parts) => {
    parts.forEach((p) => {
      insert.run({
        name: p.name,
        slug: slugify(p.name),
        rarity: p.rarity,
        source: p.source,
        sell_value: p.sell_value ?? 0,
        sort_order: p.sort_order,
      });
      syncFields.run({ name: p.name, rarity: p.rarity, source: p.source, sell_value: p.sell_value ?? 0 });
    });
  });

  const before = db.prepare('SELECT COUNT(*) as c FROM arc_parts').get().c;
  upsertMany(ARC_PARTS);
  const after = db.prepare('SELECT COUNT(*) as c FROM arc_parts').get().c;
  if (after > before) console.log(`Seeded ${after - before} new ARC part(s) (total: ${after})`);
}

function seedStencils() {
  const rarityOrder = ['legendary', 'epic', 'rare', 'uncommon', 'common'];

  const insert = db.prepare(`
    INSERT OR IGNORE INTO stencils (name, slug, rarity, weapons, sort_order)
    VALUES (@name, @slug, @rarity, @weapons, @sort_order)
  `);

  // Keep rarity, compatible weapons and ordering in step with seed corrections.
  const syncFields = db.prepare(`
    UPDATE stencils
    SET rarity = @rarity, weapons = @weapons, sort_order = @sort_order
    WHERE name = @name
      AND (rarity != @rarity OR IFNULL(weapons, '') != IFNULL(@weapons, '') OR sort_order != @sort_order)
  `);

  const upsertMany = db.transaction((stencils) => {
    stencils.forEach((s, i) => {
      const row = {
        name: s.name,
        slug: slugify(s.name),
        rarity: s.rarity,
        weapons: s.weapons || null,
        sort_order: rarityOrder.indexOf(s.rarity) * 100 + i,
      };
      insert.run(row);
      syncFields.run(row);
    });
  });

  const before = db.prepare('SELECT COUNT(*) as c FROM stencils').get().c;
  upsertMany(STENCILS);
  const after = db.prepare('SELECT COUNT(*) as c FROM stencils').get().c;
  if (after > before) console.log(`Seeded ${after - before} new stencil(s) (total: ${after})`);
}

function seedAmplification() {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO amplification_components
      (name, slug, kind, tier, unlocks, rarity, sell_value, source, weight, stack_size, sort_order)
    VALUES
      (@name, @slug, @kind, @tier, @unlocks, @rarity, @sell_value, @source, @weight, @stack_size, @sort_order)
  `);

  // Keep catalog details in step with seed corrections (e.g. a value that
  // becomes known later). Counts live in amplification_tracking and are untouched.
  const sync = db.prepare(`
    UPDATE amplification_components
    SET kind = @kind, tier = @tier, unlocks = @unlocks, rarity = @rarity,
        sell_value = @sell_value, source = @source, weight = @weight,
        stack_size = @stack_size, sort_order = @sort_order
    WHERE name = @name
  `);

  const upsertMany = db.transaction((components) => {
    components.forEach((c, i) => {
      const row = {
        name: c.name,
        slug: slugify(c.name),
        kind: c.kind,
        tier: c.tier ?? null,
        unlocks: c.unlocks ?? null,
        rarity: c.rarity ?? null,
        sell_value: c.sell_value ?? null,
        source: c.source ?? null,
        weight: c.weight ?? null,
        stack_size: c.stack_size ?? null,
        sort_order: (c.kind === 'module' ? 0 : 100) + i,
      };
      insert.run(row);
      sync.run(row);
    });
  });

  const before = db.prepare('SELECT COUNT(*) as c FROM amplification_components').get().c;
  upsertMany(AMPLIFICATION_COMPONENTS);
  const after = db.prepare('SELECT COUNT(*) as c FROM amplification_components').get().c;
  if (after > before) console.log(`Seeded ${after - before} new amplification component(s) (total: ${after})`);
}

/**
 * A workshop material that later becomes an ARC part (e.g. Bully Fragmenter)
 * would otherwise exist twice: the old material row plus a new arc_part
 * requirement from seedWorkshop. Move it over before seeding the workshop:
 * carry each character's material count into the ARC part count, repoint the
 * requirement at the ARC part, and drop the material. Idempotent: once moved,
 * there's no material row left to match.
 */
function migrateWorkshopMaterialsToArcParts() {
  const overlaps = db.prepare(`
    SELECT wm.id AS material_id, ap.id AS part_id, wm.name
    FROM workshop_materials wm
    JOIN arc_parts ap ON ap.name = wm.name
  `).all();
  if (!overlaps.length) return;

  const moveCounts = db.prepare(`
    INSERT INTO arc_parts_tracking (character_id, part_id, count, updated_at)
    SELECT character_id, @part_id, count, updated_at
    FROM workshop_material_tracking
    WHERE material_id = @material_id AND count > 0
    ON CONFLICT(character_id, part_id) DO UPDATE SET
      count      = MAX(arc_parts_tracking.count, excluded.count),
      updated_at = MAX(arc_parts_tracking.updated_at, excluded.updated_at)
  `);
  // If seeding already added the arc_part requirement, the material one is a
  // duplicate; otherwise repoint it.
  const dropDuplicateReqs = db.prepare(`
    DELETE FROM workshop_requirements
    WHERE item_type = 'material' AND item_id = @material_id
      AND EXISTS (
        SELECT 1 FROM workshop_requirements r2
        WHERE r2.station_id = workshop_requirements.station_id
          AND r2.level = workshop_requirements.level
          AND r2.item_type = 'arc_part' AND r2.item_id = @part_id
      )
  `);
  const repointReqs = db.prepare(`
    UPDATE workshop_requirements SET item_type = 'arc_part', item_id = @part_id
    WHERE item_type = 'material' AND item_id = @material_id
  `);
  const dropTracking = db.prepare('DELETE FROM workshop_material_tracking WHERE material_id = @material_id');
  const dropMaterial = db.prepare('DELETE FROM workshop_materials WHERE id = @material_id');

  db.transaction(() => {
    for (const row of overlaps) {
      moveCounts.run(row);
      dropDuplicateReqs.run(row);
      repointReqs.run(row);
      dropTracking.run(row);
      dropMaterial.run(row);
      console.log(`Moved workshop material "${row.name}" to ARC parts`);
    }
  })();
}

function seedWorkshop() {
  const insertStation = db.prepare(`
    INSERT OR IGNORE INTO workshop_stations (name, slug, sort_order)
    VALUES (@name, @slug, @sort_order)
  `);
  const getStationByName = db.prepare('SELECT id FROM workshop_stations WHERE name = ?');

  const insertMaterial = db.prepare(`
    INSERT OR IGNORE INTO workshop_materials (name, slug, sort_order)
    VALUES (@name, @slug, @sort_order)
  `);
  const getMaterialByName = db.prepare('SELECT id FROM workshop_materials WHERE name = ?');
  const getArcPartByName = db.prepare('SELECT id FROM arc_parts WHERE name = ?');

  const insertRequirement = db.prepare(`
    INSERT OR IGNORE INTO workshop_requirements
      (station_id, level, item_type, item_id, qty_required, sort_order)
    VALUES (@station_id, @level, @item_type, @item_id, @qty_required, @sort_order)
  `);
  const syncRequirement = db.prepare(`
    UPDATE workshop_requirements SET qty_required = @qty_required
    WHERE station_id = @station_id AND level = @level AND item_type = @item_type AND item_id = @item_id
      AND qty_required != @qty_required
  `);

  let materialSortOrder = 0;

  const seedAll = db.transaction((stations) => {
    stations.forEach((station, sIdx) => {
      insertStation.run({ name: station.name, slug: slugify(station.name), sort_order: station.sort_order ?? sIdx * 10 });
      const stationRow = getStationByName.get(station.name);

      station.levels.forEach(({ level, materials }) => {
        materials.forEach((mat, mIdx) => {
          const arcPart = getArcPartByName.get(mat.name);
          let itemType;
          let itemId;

          if (arcPart) {
            itemType = 'arc_part';
            itemId = arcPart.id;
          } else {
            let materialRow = getMaterialByName.get(mat.name);
            if (!materialRow) {
              insertMaterial.run({ name: mat.name, slug: slugify(mat.name), sort_order: materialSortOrder++ });
              materialRow = getMaterialByName.get(mat.name);
            }
            itemType = 'material';
            itemId = materialRow.id;
          }

          const reqData = {
            station_id: stationRow.id,
            level,
            item_type: itemType,
            item_id: itemId,
            qty_required: mat.qty,
            sort_order: mIdx,
          };
          insertRequirement.run(reqData);
          syncRequirement.run(reqData);
        });
      });
    });
  });

  const before = db.prepare('SELECT COUNT(*) as c FROM workshop_requirements').get().c;
  seedAll(WORKSHOP_STATIONS);
  const after = db.prepare('SELECT COUNT(*) as c FROM workshop_requirements').get().c;
  if (after > before) console.log(`Seeded ${after - before} workshop requirement row(s)`);
}

/**
 * Outpost materials live alongside the workshop materials, so an item both
 * need (e.g. Planks) has one count. Levels and quantities stay in outpost.js.
 */
function seedOutpostMaterials() {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO workshop_materials (name, slug, sort_order)
    VALUES (?, ?, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM workshop_materials))
  `);
  const isArcPart = db.prepare('SELECT 1 FROM arc_parts WHERE name = ?');

  db.transaction(() => {
    for (const { materials } of OUTPOST_LEVELS) {
      for (const { name } of materials) {
        if (!isArcPart.get(name)) insert.run(name, slugify(name));
      }
    }
  })();
}

function seedWeaponMods() {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO weapon_mods
      (name, slug, slot, variant, craftable, blueprint_id, sell_value, sort_order)
    VALUES
      (@name, @slug, @slot, @variant, @craftable, @blueprint_id, @sell_value, @sort_order)
  `);

  // Backfill a seeded price onto rows that don't have one yet. This covers
  // databases seeded before prices were available, without touching a price
  // the user has already entered.
  const backfillValue = db.prepare(`
    UPDATE weapon_mods SET sell_value = @sell_value
    WHERE name = @name AND sell_value = 0 AND @sell_value != 0
  `);

  // Sync structural fields only. sell_value is user-editable — never overwrite it.
  const syncFields = db.prepare(`
    UPDATE weapon_mods
    SET slot = @slot, variant = @variant, craftable = @craftable,
        blueprint_id = @blueprint_id, sort_order = @sort_order
    WHERE name = @name
      AND (slot != @slot
           OR variant IS NOT @variant
           OR craftable != @craftable
           OR blueprint_id IS NOT @blueprint_id
           OR sort_order != @sort_order)
  `);

  const getBlueprintByName = db.prepare("SELECT id FROM blueprints WHERE name = ? AND category = 'mods'");
  const slotOrder = MOD_SLOTS.map(s => s.slot);

  const upsertMany = db.transaction((mods) => {
    mods.forEach((mod, i) => {
      // Craftable mods point back at their blueprint row so the app treats a
      // mod and its blueprint as one item. Tier I mods are craftable in game
      // but have no blueprint seeded, so the lookup simply misses and the
      // reference stays NULL — which is correct, not an error.
      const blueprint = mod.craftable ? getBlueprintByName.get(mod.name) : null;
      const row = {
        name: mod.name,
        slug: slugify(mod.name),
        slot: mod.slot,
        variant: mod.variant ?? null,
        craftable: mod.craftable ? 1 : 0,
        blueprint_id: blueprint ? blueprint.id : null,
        sell_value: mod.value ?? 0,
        sort_order: slotOrder.indexOf(mod.slot) * 100 + i,
      };
      insert.run(row);
      syncFields.run(row);
      backfillValue.run(row);
    });
  });

  const before = db.prepare('SELECT COUNT(*) as c FROM weapon_mods').get().c;
  upsertMany(WEAPON_MODS);
  const after = db.prepare('SELECT COUNT(*) as c FROM weapon_mods').get().c;
  if (after > before) console.log(`Seeded ${after - before} new weapon mod(s) (total: ${after})`);
}

function seedWeapons() {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO weapons
      (name, slug, class, rarity, gunsmith_level, tiered, blueprint_id, sort_order)
    VALUES
      (@name, @slug, @class, @rarity, @gunsmith_level, @tiered, @blueprint_id, @sort_order)
  `);

  const sync = db.prepare(`
    UPDATE weapons
    SET class = @class, rarity = @rarity, gunsmith_level = @gunsmith_level,
        tiered = @tiered, blueprint_id = @blueprint_id, sort_order = @sort_order
    WHERE name = @name
  `);

  const getBlueprintByName = db.prepare("SELECT id FROM blueprints WHERE name = ? AND category = 'weapons'");

  const upsertMany = db.transaction((weapons) => {
    weapons.forEach((weapon, i) => {
      // Seven weapons are Gunsmith-unlocked and have no blueprint; the lookup
      // simply misses for those and blueprint_id stays NULL, which is correct.
      const blueprint = getBlueprintByName.get(weapon.name);
      const row = {
        name: weapon.name,
        slug: slugify(weapon.name),
        class: weapon.class,
        rarity: weapon.rarity ?? null,
        gunsmith_level: weapon.gunsmith_level ?? null,
        tiered: weapon.tiered ? 1 : 0,
        blueprint_id: blueprint ? blueprint.id : null,
        sort_order: WEAPON_CLASSES.indexOf(weapon.class) * 100 + i,
      };
      insert.run(row);
      sync.run(row);
    });
  });

  const before = db.prepare('SELECT COUNT(*) as c FROM weapons').get().c;
  upsertMany(WEAPONS);
  const after = db.prepare('SELECT COUNT(*) as c FROM weapons').get().c;
  if (after > before) console.log(`Seeded ${after - before} new weapon(s) (total: ${after})`);
}

/**
 * Moves gun_configs and weapon_prices off blueprint_id and onto weapon_id.
 *
 * Databases created by v1.4.x reference blueprints directly, which cannot
 * express the seven Gunsmith-unlocked weapons. Both tables are rebuilt rather
 * than altered, because SQLite cannot retarget a foreign key in place.
 *
 * Must run after seedWeapons(), since the mapping goes through weapons.blueprint_id.
 */
function migrateToWeaponCatalog() {
  const configCols = db.pragma('table_info(gun_configs)').map(c => c.name);
  const priceCols = db.pragma('table_info(weapon_prices)').map(c => c.name);
  const configNeedsMigration = configCols.includes('blueprint_id');
  const priceNeedsMigration = priceCols.includes('blueprint_id');
  if (!configNeedsMigration && !priceNeedsMigration) return;

  // Foreign keys must be disabled outside a transaction, and the table swap
  // would otherwise trip the gun_config_mods cascade.
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      if (configNeedsMigration) {
        db.exec(`
          CREATE TABLE gun_configs_migrated (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            character_id  INTEGER NOT NULL,
            weapon_id     INTEGER NOT NULL,
            name          TEXT,
            tier          INTEGER CHECK (tier IS NULL OR (tier >= 1 AND tier <= 4)),
            quantity      INTEGER DEFAULT 0,
            weapon_value  INTEGER DEFAULT 0,
            notes         TEXT,
            created_at    TEXT    DEFAULT (datetime('now')),
            updated_at    TEXT    DEFAULT (datetime('now')),
            -- Added later by runMigrations, which has already run on this old
            -- table by now; kept here so the rebuild doesn't drop it.
            amplified     INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE,
            FOREIGN KEY (weapon_id)    REFERENCES weapons(id)
          );

          -- Ids are preserved so gun_config_mods keeps pointing at the right
          -- builds. The join is an inner join on purpose: every weapon
          -- blueprint has a catalog row, so a build that failed to map would
          -- indicate a seed problem, and silently keeping it with a dangling
          -- reference would be worse than losing it loudly in testing.
          INSERT INTO gun_configs_migrated
            (id, character_id, weapon_id, name, tier, quantity, weapon_value, notes, created_at, updated_at)
          SELECT gc.id, gc.character_id, w.id, gc.name, gc.tier, gc.quantity,
                 gc.weapon_value, gc.notes, gc.created_at, gc.updated_at
          FROM gun_configs gc
          JOIN weapons w ON w.blueprint_id = gc.blueprint_id;

          DROP TABLE gun_configs;
          ALTER TABLE gun_configs_migrated RENAME TO gun_configs;
          CREATE INDEX IF NOT EXISTS idx_gun_configs_char ON gun_configs(character_id);
        `);
      }

      if (priceNeedsMigration) {
        // Pure seed data — rebuilt empty and re-seeded rather than mapped.
        db.exec(`
          DROP TABLE weapon_prices;
          CREATE TABLE weapon_prices (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            weapon_id  INTEGER NOT NULL,
            tier       INTEGER NOT NULL,
            sell_value INTEGER NOT NULL,
            FOREIGN KEY (weapon_id) REFERENCES weapons(id),
            UNIQUE(weapon_id, tier)
          );
        `);
      }
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }

  const orphans = db.prepare(`
    SELECT COUNT(*) as c FROM gun_config_mods gcm
    LEFT JOIN gun_configs gc ON gc.id = gcm.config_id
    WHERE gc.id IS NULL
  `).get().c;
  if (orphans > 0) {
    db.prepare(`
      DELETE FROM gun_config_mods
      WHERE config_id NOT IN (SELECT id FROM gun_configs)
    `).run();
    console.warn(`Migration: removed ${orphans} mod row(s) whose build did not map to a weapon.`);
  }

  console.log('Migrated gun configs and weapon prices to the weapon catalog.');
}

function seedWeaponAmplifications() {
  const getWeapon = db.prepare('SELECT id FROM weapons WHERE name = ?');
  const setModule = db.prepare('UPDATE weapons SET amp_module = ? WHERE id = ?');
  const clearModules = db.prepare('UPDATE weapons SET amp_module = NULL');
  const insert = db.prepare(`
    INSERT OR IGNORE INTO weapon_amplifications
      (weapon_id, name, description, effects, research, materials, requires, conflicts, sort_order)
    VALUES
      (@weapon_id, @name, @description, @effects, @research, @materials, @requires, @conflicts, @sort_order)
  `);
  // Keep details in step with seed corrections; build selections reference the
  // row id, so they're untouched.
  const sync = db.prepare(`
    UPDATE weapon_amplifications
    SET description = @description, effects = @effects, research = @research,
        materials = @materials, requires = @requires, conflicts = @conflicts,
        sort_order = @sort_order
    WHERE weapon_id = @weapon_id AND name = @name
  `);

  const before = db.prepare('SELECT COUNT(*) as c FROM weapon_amplifications').get().c;
  db.transaction(() => {
    clearModules.run();
    for (const entry of WEAPON_AMPLIFICATIONS) {
      const weapon = getWeapon.get(entry.weapon);
      if (!weapon) continue; // not in the weapon catalog — skip rather than fail
      setModule.run(entry.module, weapon.id);
      entry.amplifications.forEach((amp, i) => {
        const row = {
          weapon_id: weapon.id,
          name: amp.name,
          description: amp.description ?? null,
          effects: JSON.stringify(amp.effects ?? []),
          research: amp.research ?? null,
          materials: JSON.stringify(amp.materials ?? []),
          requires: JSON.stringify(amp.requires ?? []),
          conflicts: JSON.stringify(amp.conflicts ?? []),
          sort_order: i,
        };
        insert.run(row);
        sync.run(row);
      });
    }
  })();
  const after = db.prepare('SELECT COUNT(*) as c FROM weapon_amplifications').get().c;
  if (after > before) console.log(`Seeded ${after - before} weapon amplification option(s) (total: ${after})`);
}

function seedWeaponPrices() {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO weapon_prices (weapon_id, tier, sell_value)
    VALUES (@weapon_id, @tier, @sell_value)
  `);

  // Prices are reference data, so corrections to the seed propagate. Nothing
  // in the app writes here — a build keeps its own weapon_value.
  const sync = db.prepare(`
    UPDATE weapon_prices SET sell_value = @sell_value
    WHERE weapon_id = @weapon_id AND tier = @tier AND sell_value != @sell_value
  `);

  const getWeaponByName = db.prepare('SELECT id FROM weapons WHERE name = ?');

  const seedAll = db.transaction((weapons) => {
    for (const weapon of weapons) {
      const row = getWeaponByName.get(weapon.name);
      if (!row) continue; // weapon not in the blueprint seed — skip rather than fail

      const entries = weapon.tiers
        ? weapon.tiers.map((sell_value, i) => ({ tier: i + 1, sell_value }))
        : [{ tier: 0, sell_value: weapon.flat }];

      for (const entry of entries) {
        const data = { weapon_id: row.id, ...entry };
        insert.run(data);
        sync.run(data);
      }
    }
  });

  const before = db.prepare('SELECT COUNT(*) as c FROM weapon_prices').get().c;
  seedAll(WEAPON_PRICES);
  const after = db.prepare('SELECT COUNT(*) as c FROM weapon_prices').get().c;
  if (after > before) console.log(`Seeded ${after - before} weapon price row(s) (total: ${after})`);
}

function runMigrations() {
  const charCols = db.pragma('table_info(characters)').map(c => c.name);
  if (!charCols.includes('nomad_stash')) {
    db.exec('ALTER TABLE characters ADD COLUMN nomad_stash INTEGER DEFAULT 0');
  }
  if (!charCols.includes('normal_stash')) {
    db.exec('ALTER TABLE characters ADD COLUMN normal_stash INTEGER DEFAULT 0');
  }
  if (!charCols.includes('expedition_stash')) {
    db.exec('ALTER TABLE characters ADD COLUMN expedition_stash INTEGER DEFAULT 0');
  }
  if (!charCols.includes('outpost_slots')) {
    db.exec('ALTER TABLE characters ADD COLUMN outpost_slots INTEGER DEFAULT 0');
  }
  if (!charCols.includes('outpost_updated_at')) {
    db.exec('ALTER TABLE characters ADD COLUMN outpost_updated_at TEXT');
  }

  // Weapon amplification: which Mk. module a weapon needs (NULL = can't be
  // amplified), and whether a build has been amplified to Level 5.
  const weaponCols = db.pragma('table_info(weapons)').map(c => c.name);
  if (!weaponCols.includes('amp_module')) {
    db.exec('ALTER TABLE weapons ADD COLUMN amp_module INTEGER');
  }
  const gunConfigCols = db.pragma('table_info(gun_configs)').map(c => c.name);
  if (!gunConfigCols.includes('amplified')) {
    db.exec('ALTER TABLE gun_configs ADD COLUMN amplified INTEGER NOT NULL DEFAULT 0');
  }

  const ampCols = db.pragma('table_info(amplification_components)').map(c => c.name);
  if (!ampCols.includes('weight')) {
    db.exec('ALTER TABLE amplification_components ADD COLUMN weight REAL');
  }
  if (!ampCols.includes('stack_size')) {
    db.exec('ALTER TABLE amplification_components ADD COLUMN stack_size INTEGER');
  }

  const arcCols = db.pragma('table_info(arc_parts)').map(c => c.name);
  if (!arcCols.includes('sell_value')) {
    db.exec('ALTER TABLE arc_parts ADD COLUMN sell_value INTEGER DEFAULT 0');
  }

  if (!charCols.includes('parent_id')) {
    db.exec('ALTER TABLE characters ADD COLUMN parent_id INTEGER REFERENCES characters(id) ON DELETE SET NULL');
  }

  const updatedCharCols = db.pragma('table_info(characters)').map(c => c.name);
  if (updatedCharCols.includes('parent_id')) {
    db.exec('CREATE INDEX IF NOT EXISTS idx_characters_parent ON characters(parent_id)');
  }
}

initSchema();
runMigrations();
seedBlueprints();
seedStencils();
seedAmplification();
seedArcParts();
migrateWorkshopMaterialsToArcParts();
seedWorkshop();
seedOutpostMaterials();
seedWeaponMods();
// Order matters: the catalog must exist before builds can be pointed at it,
// and prices are keyed by catalog id.
seedWeapons();
migrateToWeaponCatalog();
seedWeaponPrices();
seedWeaponAmplifications();

module.exports = db;
