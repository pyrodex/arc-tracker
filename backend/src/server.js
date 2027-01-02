'use strict';

const path = require('path');
const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');

const db = require('./db');
const WORKSHOP_STATIONS = require('./workshop');
const { OUTPOST_LEVELS, MAX_OUTPOST_LEVEL } = require('./outpost');

const app = express();
const PORT = process.env.PORT || 3001;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '../../data');
const ICONS_DIR = path.join(DATA_DIR, 'icons');
const STATIC_DIR = path.join(__dirname, '../../frontend/dist');

fs.mkdirSync(ICONS_DIR, { recursive: true });

// ── Security middleware ────────────────────────────────────────────────────────
app.use(helmet({
  // HSTS is handled by the reverse proxy — setting it on a plain HTTP server
  // causes browsers to upgrade asset requests to HTTPS, breaking the page.
  hsts: false,
  contentSecurityPolicy: {
    // Helmet v7 merges upgrade-insecure-requests into the CSP by default,
    // which forces all assets to HTTPS even on a plain HTTP server.
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      scriptSrcAttr: ["'none'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'"],
      fontSrc: ["'self'", 'data:'],
      workerSrc: ["'self'", 'blob:'],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'self'"],
      objectSrc: ["'none'"],
    },
  },
  crossOriginEmbedderPolicy: false,
  crossOriginOpenerPolicy: false,
}));

app.use(compression());
app.use(morgan('combined'));
app.use(express.json({ limit: '1mb' }));

// Disable X-Powered-By (helmet already does this, but explicit)
app.disable('x-powered-by');

// ── Rate limiting ──────────────────────────────────────────────────────────────
// Global limiter — covers every route including /icons and the SPA catch-all.
const readLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please slow down.' },
});

// Tighter limit applied on top for mutating API calls.
const writeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many write requests, please slow down.' },
});

app.use(readLimiter);
app.use('/api', (req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    writeLimiter(req, res, next);
  } else {
    next();
  }
});

// ── Icons ──────────────────────────────────────────────────────────────────────
app.use('/icons', express.static(ICONS_DIR, {
  maxAge: '7d',
  etag: true,
  fallthrough: true,
}));

// ── API Routes ─────────────────────────────────────────────────────────────────

// Blueprints
app.get('/api/blueprints', (req, res) => {
  const { category, in_game } = req.query;
  let query = 'SELECT * FROM blueprints';
  const params = [];
  const conditions = [];

  if (category) {
    conditions.push('category = ?');
    params.push(category);
  }
  if (in_game !== undefined) {
    conditions.push('in_game = ?');
    params.push(in_game === 'true' || in_game === '1' ? 1 : 0);
  }
  if (conditions.length) query += ' WHERE ' + conditions.join(' AND ');
  query += ' ORDER BY name COLLATE NOCASE';

  const blueprints = db.prepare(query).all(...params);
  res.json(blueprints);
});

app.get('/api/blueprints/categories', (req, res) => {
  const rows = db.prepare(
    'SELECT category, COUNT(*) as count FROM blueprints GROUP BY category ORDER BY MIN(sort_order)'
  ).all();
  res.json(rows);
});

// Characters

function parseParentId(value) {
  if (value === null || value === undefined || value === '') return null;
  const id = parseInt(value, 10);
  return id > 0 ? id : null;
}

function validateParentId(parentId, characterId) {
  if (parentId === null) return null;

  if (characterId && parentId === characterId) {
    return 'a character cannot be its own parent';
  }

  const parent = db.prepare('SELECT id, parent_id FROM characters WHERE id = ?').get(parentId);
  if (!parent) return 'parent character not found';
  if (parent.parent_id !== null) return 'parent must be a top-level character';

  if (characterId) {
    const hasChildren = db.prepare(
      'SELECT 1 FROM characters WHERE parent_id = ? LIMIT 1'
    ).get(characterId);
    if (hasChildren) return 'characters with children must remain top-level';
  }

  return null;
}

app.get('/api/characters', (req, res) => {
  const characters = db.prepare(
    'SELECT * FROM characters ORDER BY name COLLATE NOCASE, id'
  ).all();
  res.json(characters);
});

// Max value of each per-character counter.
const STASH_LIMITS = {
  normal_stash: 11,     // stash upgrades, 24 slots each
  nomad_stash: 2,       // Nomad expansions, 12 slots each
  expedition_stash: 5,  // expeditions completed, 12 slots each
  outpost_slots: MAX_OUTPOST_LEVEL, // Outpost level, 0 = locked
};

// Returns value if it's an integer within 0..STASH_LIMITS[field], otherwise fallback.
function parseStashCount(field, value, fallback) {
  return Number.isInteger(value) && value >= 0 && value <= STASH_LIMITS[field] ? value : fallback;
}

app.post('/api/characters', (req, res) => {
  const { name, label, notes, color, sort_order, normal_stash, nomad_stash, expedition_stash, outpost_slots, parent_id } = req.body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'name is required' });
  }

  const parsedParentId = parseParentId(parent_id);
  const parentError = validateParentId(parsedParentId, null);
  if (parentError) return res.status(400).json({ error: parentError });

  const result = db.prepare(`
    INSERT INTO characters (name, label, notes, color, sort_order, normal_stash, nomad_stash, expedition_stash, outpost_slots, parent_id, outpost_updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? > 0 THEN datetime('now') END)
  `).run(
    name.trim().slice(0, 64),
    label ? label.trim().slice(0, 32) : null,
    notes ? notes.trim().slice(0, 512) : null,
    /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#3b82f6',
    typeof sort_order === 'number' ? sort_order : 0,
    parseStashCount('normal_stash', normal_stash, 0),
    parseStashCount('nomad_stash', nomad_stash, 0),
    parseStashCount('expedition_stash', expedition_stash, 0),
    parseStashCount('outpost_slots', outpost_slots, 0),
    parsedParentId,
    parseStashCount('outpost_slots', outpost_slots, 0),
  );

  const character = db.prepare('SELECT * FROM characters WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json(character);
});

// Where a character's count of each kind of requirement lives.
const COUNT_TABLES = {
  material: { table: 'workshop_material_tracking', column: 'material_id' },
  arc_part: { table: 'arc_parts_tracking', column: 'part_id' },
};

/**
 * Uses up what a character holds of the given requirements. Counts stop at 0,
 * since people don't always log everything they spend. Returns what was taken.
 */
function consumeItems(characterId, requirements) {
  const taken = new Map();
  for (const { item_type, item_id, name, qty_required } of requirements) {
    const { table, column } = COUNT_TABLES[item_type];
    const held = db.prepare(`SELECT count FROM ${table} WHERE character_id = ? AND ${column} = ?`)
      .get(characterId, item_id)?.count ?? 0;
    const qty = Math.min(held, qty_required);
    if (qty <= 0) continue;
    db.prepare(`UPDATE ${table} SET count = count - ?, updated_at = datetime('now') WHERE character_id = ? AND ${column} = ?`)
      .run(qty, characterId, item_id);
    const key = `${item_type}:${item_id}`;
    taken.set(key, { item_type, item_id, name, qty: (taken.get(key)?.qty ?? 0) + qty });
  }
  return [...taken.values()];
}

/** Gives back what consumeItems took, when a level-up is undone. */
function returnItems(characterId, items) {
  for (const { item_type, item_id, qty } of items) {
    const { table, column } = COUNT_TABLES[item_type];
    db.prepare(`UPDATE ${table} SET count = MIN(count + ?, 9999), updated_at = datetime('now') WHERE character_id = ? AND ${column} = ?`)
      .run(qty, characterId, item_id);
  }
}

function validReturnItems(items) {
  return items === undefined || (Array.isArray(items) && items.length <= 100 && items.every(i =>
    i && Object.hasOwn(COUNT_TABLES, i.item_type) && Number.isInteger(i.item_id)
    && Number.isInteger(i.qty) && i.qty > 0 && i.qty <= 9999));
}

/**
 * Settles the materials for a level change: raising it uses up every level
 * passed, lowering it returns only the items an undo lists. Call it in the
 * transaction that saves the level. Returns null unless the level went up.
 */
function settleLevelChange(characterId, from, to, levels, returned = []) {
  if (to < from) returnItems(characterId, returned);
  if (to <= from) return null;
  const requirements = levels.filter(l => l.level > from && l.level <= to).flatMap(l => l.requirements);
  return { from, consumed: consumeItems(characterId, requirements) };
}

app.put('/api/characters/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!id) return res.status(400).json({ error: 'invalid id' });

  const existing = db.prepare('SELECT id FROM characters WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'character not found' });

  const { name, label, notes, color, sort_order, normal_stash, nomad_stash, expedition_stash, outpost_slots, parent_id, return_items } = req.body;
  if (!validReturnItems(return_items)) return res.status(400).json({ error: 'invalid return_items' });
  if (name !== undefined && (typeof name !== 'string' || !name.trim())) {
    return res.status(400).json({ error: 'name must be a non-empty string' });
  }

  const current = db.prepare('SELECT * FROM characters WHERE id = ?').get(id);

  const parsedParentId = parent_id !== undefined ? parseParentId(parent_id) : current.parent_id;
  const parentError = validateParentId(parsedParentId, id);
  if (parentError) return res.status(400).json({ error: parentError });

  const currentOutpost = current.outpost_slots ?? 0;
  const nextOutpost = parseStashCount('outpost_slots', outpost_slots, currentOutpost);

  const save = db.prepare(`
    UPDATE characters SET
      name        = ?,
      label       = ?,
      notes       = ?,
      color       = ?,
      sort_order   = ?,
      normal_stash = ?,
      nomad_stash  = ?,
      expedition_stash = ?,
      outpost_slots = ?,
      outpost_updated_at = CASE WHEN ? THEN datetime('now') ELSE outpost_updated_at END,
      parent_id   = ?
    WHERE id = ?
  `);
  const levelUp = db.transaction(() => {
    save.run(
      name ? name.trim().slice(0, 64) : current.name,
      label !== undefined ? (label ? label.trim().slice(0, 32) : null) : current.label,
      notes !== undefined ? (notes ? notes.trim().slice(0, 512) : null) : current.notes,
      /^#[0-9a-fA-F]{6}$/.test(color) ? color : current.color,
      typeof sort_order === 'number' ? sort_order : current.sort_order,
      parseStashCount('normal_stash', normal_stash, current.normal_stash ?? 0),
      parseStashCount('nomad_stash', nomad_stash, current.nomad_stash ?? 0),
      parseStashCount('expedition_stash', expedition_stash, current.expedition_stash ?? 0),
      nextOutpost,
      nextOutpost !== currentOutpost ? 1 : 0,
      parsedParentId,
      id,
    );
    return settleLevelChange(id, currentOutpost, nextOutpost, loadOutpostLevels(), return_items);
  })();

  res.json({ ...db.prepare('SELECT * FROM characters WHERE id = ?').get(id), level_up: levelUp });
});

app.delete('/api/characters/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!id) return res.status(400).json({ error: 'invalid id' });

  const result = db.prepare('DELETE FROM characters WHERE id = ?').run(id);
  if (result.changes === 0) return res.status(404).json({ error: 'character not found' });

  res.status(204).end();
});

// ── Activity ───────────────────────────────────────────────────────────────────

/**
 * When each character last touched each tracked area.
 *
 * Derived from the updated_at each tracking table already stamps, rather than
 * stored separately — so it reflects history that predates this endpoint, and
 * no write path has to remember to maintain it.
 *
 * Known limit: a delete leaves no row behind, so removing a build or a
 * character's last tracked item does not move that area's date. Deletes are the
 * rarer action and stamping them would need the stored-field approach.
 *
 * Workshop covers both station levels and material stockpiles — one area to the
 * user, two tables underneath — so it appears twice below and the newer wins.
 *
 * SQLite stores 'YYYY-MM-DD HH:MM:SS' with no zone, which JavaScript's Date
 * parses as LOCAL time. Formatting to explicit UTC here keeps the client from
 * silently shifting every date by its offset.
 */
const ACTIVITY_AREAS = ['blueprints', 'stencils', 'arc_parts', 'amplification', 'workshop', 'outpost', 'loadouts'];

app.get('/api/characters/activity', (req, res) => {
  const rows = db.prepare(`
    SELECT character_id, 'blueprints' AS area,
           strftime('%Y-%m-%dT%H:%M:%SZ', MAX(updated_at)) AS updated_at
      FROM blueprint_tracking GROUP BY character_id
    UNION ALL
    SELECT character_id, 'stencils',
           strftime('%Y-%m-%dT%H:%M:%SZ', MAX(updated_at))
      FROM stencil_tracking GROUP BY character_id
    UNION ALL
    SELECT character_id, 'arc_parts',
           strftime('%Y-%m-%dT%H:%M:%SZ', MAX(updated_at))
      FROM arc_parts_tracking GROUP BY character_id
    UNION ALL
    SELECT character_id, 'amplification',
           strftime('%Y-%m-%dT%H:%M:%SZ', MAX(updated_at))
      FROM amplification_tracking GROUP BY character_id
    UNION ALL
    SELECT character_id, 'workshop',
           strftime('%Y-%m-%dT%H:%M:%SZ', MAX(updated_at))
      FROM workshop_station_progress GROUP BY character_id
    UNION ALL
    SELECT character_id, 'workshop',
           strftime('%Y-%m-%dT%H:%M:%SZ', MAX(updated_at))
      FROM workshop_material_tracking GROUP BY character_id
    UNION ALL
    SELECT id, 'outpost',
           strftime('%Y-%m-%dT%H:%M:%SZ', outpost_updated_at)
      FROM characters
    UNION ALL
    SELECT character_id, 'loadouts',
           strftime('%Y-%m-%dT%H:%M:%SZ', MAX(updated_at))
      FROM gun_configs GROUP BY character_id
  `).all();

  const characters = db.prepare(
    'SELECT id FROM characters ORDER BY name COLLATE NOCASE, id'
  ).all();

  const byCharacter = new Map(
    characters.map(c => [c.id, Object.fromEntries(ACTIVITY_AREAS.map(a => [a, null]))])
  );

  for (const row of rows) {
    if (!row.updated_at) continue;
    const entry = byCharacter.get(row.character_id);
    if (!entry) continue;
    // Workshop contributes two rows; keep whichever is newer.
    if (!entry[row.area] || row.updated_at > entry[row.area]) entry[row.area] = row.updated_at;
  }

  res.json({
    areas: ACTIVITY_AREAS,
    characters: characters.map(c => {
      const areas = byCharacter.get(c.id);
      const stamps = ACTIVITY_AREAS.map(a => areas[a]).filter(Boolean);
      return {
        character_id: c.id,
        ...areas,
        // Newest activity of any kind, for a single "last active" figure.
        latest: stamps.length ? stamps.reduce((a, b) => (a > b ? a : b)) : null,
      };
    }),
  });
});

// Blueprint tracking
app.get('/api/tracking/:characterId', (req, res) => {
  const characterId = parseInt(req.params.characterId, 10);
  if (!characterId) return res.status(400).json({ error: 'invalid characterId' });

  const rows = db.prepare(`
    SELECT bt.*, b.name as blueprint_name, b.slug, b.category
    FROM blueprint_tracking bt
    JOIN blueprints b ON b.id = bt.blueprint_id
    WHERE bt.character_id = ?
  `).all(characterId);

  res.json(rows);
});

app.post('/api/tracking', (req, res) => {
  const { character_id, blueprint_id, learned, extras } = req.body;

  if (!Number.isInteger(character_id) || !Number.isInteger(blueprint_id)) {
    return res.status(400).json({ error: 'character_id and blueprint_id must be integers' });
  }
  if (typeof learned !== 'undefined' && typeof learned !== 'boolean' && learned !== 0 && learned !== 1) {
    return res.status(400).json({ error: 'learned must be boolean or 0/1' });
  }
  if (typeof extras !== 'undefined' && (!Number.isInteger(extras) || extras < 0)) {
    return res.status(400).json({ error: 'extras must be a non-negative integer' });
  }

  const learnedVal = learned ? 1 : 0;
  const extrasVal = Math.min(Math.max(0, extras || 0), 9999);

  db.prepare(`
    INSERT INTO blueprint_tracking (character_id, blueprint_id, learned, extras, updated_at)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(character_id, blueprint_id) DO UPDATE SET
      learned    = excluded.learned,
      extras     = excluded.extras,
      updated_at = excluded.updated_at
  `).run(character_id, blueprint_id, learnedVal, extrasVal);

  const row = db.prepare(
    'SELECT * FROM blueprint_tracking WHERE character_id = ? AND blueprint_id = ?'
  ).get(character_id, blueprint_id);

  res.json(row);
});

app.post('/api/tracking/batch', (req, res) => {
  const { updates } = req.body;
  if (!Array.isArray(updates) || updates.length === 0) {
    return res.status(400).json({ error: 'updates must be a non-empty array' });
  }
  if (updates.length > 500) {
    return res.status(400).json({ error: 'too many updates (max 500 per batch)' });
  }

  const upsert = db.prepare(`
    INSERT INTO blueprint_tracking (character_id, blueprint_id, learned, extras, updated_at)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(character_id, blueprint_id) DO UPDATE SET
      learned    = excluded.learned,
      extras     = excluded.extras,
      updated_at = excluded.updated_at
  `);

  const batchUpsert = db.transaction((items) => {
    for (const u of items) {
      if (!Number.isInteger(u.character_id) || !Number.isInteger(u.blueprint_id)) continue;
      upsert.run(
        u.character_id,
        u.blueprint_id,
        u.learned ? 1 : 0,
        Math.min(Math.max(0, u.extras || 0), 9999),
      );
    }
  });

  batchUpsert(updates);
  res.json({ updated: updates.length });
});

// ── Reports ────────────────────────────────────────────────────────────────────
app.get('/api/reports/summary', (req, res) => {
  const totalBlueprints = db.prepare('SELECT COUNT(*) as c FROM blueprints WHERE in_game = 1').get().c;
  const totalCharacters = db.prepare('SELECT COUNT(*) as c FROM characters').get().c;
  const totalStencils = db.prepare('SELECT COUNT(*) as c FROM stencils').get().c;

  const characterStats = db.prepare(`
    SELECT
      c.id,
      c.name,
      c.label,
      c.color,
      COALESCE(c.outpost_slots, 0) as outpost_level,
      COUNT(CASE WHEN bt.learned = 1 THEN 1 END) as learned_count,
      COALESCE(SUM(bt.extras), 0) as total_extras,
      ? as total_blueprints
    FROM characters c
    LEFT JOIN blueprint_tracking bt ON bt.character_id = c.id
    LEFT JOIN blueprints b ON b.id = bt.blueprint_id AND b.in_game = 1
    GROUP BY c.id
    ORDER BY c.name COLLATE NOCASE, c.id
  `).all(totalBlueprints);

  // Attach ARC parts totals + value per character
  const arcPartTotals = db.prepare(`
    SELECT
      apt.character_id,
      COALESCE(SUM(apt.count), 0)                       as total_arc_parts,
      COALESCE(SUM(apt.count * ap.sell_value), 0)       as arc_parts_value
    FROM arc_parts_tracking apt
    JOIN arc_parts ap ON ap.id = apt.part_id
    GROUP BY apt.character_id
  `).all();
  const arcByChar = Object.fromEntries(
    arcPartTotals.map(r => [r.character_id, { total_arc_parts: r.total_arc_parts, arc_parts_value: r.arc_parts_value }])
  );

  // Attach gun build totals per character. The mods subquery collapses each
  // build's attached mods to one value first, so the outer SUM can't multiply
  // a build's quantity by its row count once a build has several mods.
  const loadoutTotals = db.prepare(`
    SELECT
      gc.character_id,
      COUNT(gc.id)                                                              as config_count,
      COALESCE(SUM(gc.quantity), 0)                                             as total_guns,
      COALESCE(SUM(gc.quantity * (gc.weapon_value + COALESCE(m.mods_value, 0))), 0) as loadout_value
    FROM gun_configs gc
    LEFT JOIN (
      SELECT gcm.config_id, SUM(wm.sell_value) as mods_value
      FROM gun_config_mods gcm
      JOIN weapon_mods wm ON wm.id = gcm.mod_id
      GROUP BY gcm.config_id
    ) m ON m.config_id = gc.id
    GROUP BY gc.character_id
  `).all();
  const loadoutByChar = Object.fromEntries(loadoutTotals.map(r => [r.character_id, r]));

  const stencilTotals = db.prepare(`
    SELECT
      character_id,
      COUNT(CASE WHEN learned = 1 THEN 1 END) as stencils_learned,
      COALESCE(SUM(extras), 0)                as stencil_extras
    FROM stencil_tracking
    GROUP BY character_id
  `).all();
  const stencilByChar = Object.fromEntries(stencilTotals.map(r => [r.character_id, r]));

  // Value counts only components with a known sell value.
  const ampTotals = db.prepare(`
    SELECT
      at.character_id,
      COALESCE(SUM(at.count), 0)                                              as total_amplification,
      COALESCE(SUM(CASE WHEN ac.kind = 'module' THEN at.count ELSE 0 END), 0) as amplification_modules,
      COALESCE(SUM(at.count * COALESCE(ac.sell_value, 0)), 0)                 as amplification_value
    FROM amplification_tracking at
    JOIN amplification_components ac ON ac.id = at.component_id
    GROUP BY at.character_id
  `).all();
  const ampByChar = Object.fromEntries(ampTotals.map(r => [r.character_id, r]));

  const characters = characterStats.map(c => ({
    ...c,
    total_arc_parts:  arcByChar[c.id]?.total_arc_parts  ?? 0,
    arc_parts_value:  arcByChar[c.id]?.arc_parts_value  ?? 0,
    config_count:     loadoutByChar[c.id]?.config_count  ?? 0,
    total_guns:       loadoutByChar[c.id]?.total_guns    ?? 0,
    loadout_value:    loadoutByChar[c.id]?.loadout_value ?? 0,
    stencils_learned: stencilByChar[c.id]?.stencils_learned ?? 0,
    stencil_extras:   stencilByChar[c.id]?.stencil_extras   ?? 0,
    total_stencils:   totalStencils,
    total_amplification:   ampByChar[c.id]?.total_amplification   ?? 0,
    amplification_modules: ampByChar[c.id]?.amplification_modules ?? 0,
    amplification_value:   ampByChar[c.id]?.amplification_value   ?? 0,
  }));

  res.json({ totalBlueprints, totalStencils, totalCharacters, maxOutpostLevel: MAX_OUTPOST_LEVEL, characters });
});

app.get('/api/reports/unlearned', (req, res) => {
  const characters = db.prepare('SELECT * FROM characters ORDER BY name COLLATE NOCASE, id').all();

  const blueprints = db.prepare(`
    SELECT b.id, b.name, b.slug, b.category, b.map, b.condition
    FROM blueprints b
    WHERE b.in_game = 1
    ORDER BY b.name COLLATE NOCASE
  `).all();

  const allTracking = db.prepare(`
    SELECT character_id, blueprint_id, learned
    FROM blueprint_tracking
    WHERE learned = 1
  `).all();

  const learnedSet = new Set(allTracking.map(t => `${t.character_id}:${t.blueprint_id}`));

  const result = blueprints.map(bp => {
    const charStatus = characters.map(c => ({
      character_id: c.id,
      character_name: c.name,
      character_label: c.label,
      character_color: c.color,
      learned: learnedSet.has(`${c.id}:${bp.id}`),
    }));

    const unlearnedByAny = charStatus.some(cs => !cs.learned);
    const unlearnedCount = charStatus.filter(cs => !cs.learned).length;

    return { ...bp, characters: charStatus, unlearned_count: unlearnedCount, unlearned_by_any: unlearnedByAny };
  });

  res.json(result.filter(bp => bp.unlearned_by_any));
});

app.get('/api/reports/extras', (req, res) => {
  const rows = db.prepare(`
    SELECT
      b.id as blueprint_id,
      b.name as blueprint_name,
      b.slug,
      b.category,
      SUM(bt.extras) as total_extras,
      JSON_GROUP_ARRAY(
        JSON_OBJECT(
          'character_id', c.id,
          'character_name', c.name,
          'character_label', c.label,
          'character_color', c.color,
          'extras', bt.extras
        )
        ORDER BY c.name COLLATE NOCASE, c.id
      ) as character_breakdown
    FROM blueprint_tracking bt
    JOIN blueprints b ON b.id = bt.blueprint_id
    JOIN characters c ON c.id = bt.character_id
    WHERE bt.extras > 0
    GROUP BY b.id
    ORDER BY total_extras DESC, b.name
  `).all();

  const result = rows.map(row => ({
    ...row,
    character_breakdown: JSON.parse(row.character_breakdown).filter(c => c.extras > 0),
  }));

  res.json(result);
});

// ── Stencils ───────────────────────────────────────────────────────────────────
// Tracked like blueprints: a stencil is learned once, and spare copies are extras.

const STENCIL_RARITIES = new Set(['legendary', 'epic', 'rare', 'uncommon', 'common']);

app.get('/api/stencils', (req, res) => {
  const { rarity } = req.query;
  if (rarity && !STENCIL_RARITIES.has(rarity)) {
    return res.status(400).json({ error: 'invalid rarity' });
  }
  const rows = rarity
    ? db.prepare('SELECT * FROM stencils WHERE rarity = ? ORDER BY sort_order, name COLLATE NOCASE').all(rarity)
    : db.prepare('SELECT * FROM stencils ORDER BY sort_order, name COLLATE NOCASE').all();
  res.json(rows);
});

app.get('/api/stencils/tracking/:characterId', (req, res) => {
  const characterId = parseInt(req.params.characterId, 10);
  if (!characterId) return res.status(400).json({ error: 'invalid characterId' });

  const rows = db.prepare(`
    SELECT st.*, s.name as stencil_name, s.slug, s.rarity
    FROM stencil_tracking st
    JOIN stencils s ON s.id = st.stencil_id
    WHERE st.character_id = ?
  `).all(characterId);

  res.json(rows);
});

app.post('/api/stencils/tracking', (req, res) => {
  const { character_id, stencil_id, learned, extras } = req.body;

  if (!Number.isInteger(character_id) || !Number.isInteger(stencil_id)) {
    return res.status(400).json({ error: 'character_id and stencil_id must be integers' });
  }
  if (typeof learned !== 'undefined' && typeof learned !== 'boolean' && learned !== 0 && learned !== 1) {
    return res.status(400).json({ error: 'learned must be boolean or 0/1' });
  }
  if (typeof extras !== 'undefined' && (!Number.isInteger(extras) || extras < 0)) {
    return res.status(400).json({ error: 'extras must be a non-negative integer' });
  }
  if (!db.prepare('SELECT id FROM characters WHERE id = ?').get(character_id)) {
    return res.status(404).json({ error: 'character not found' });
  }
  if (!db.prepare('SELECT id FROM stencils WHERE id = ?').get(stencil_id)) {
    return res.status(404).json({ error: 'stencil not found' });
  }

  db.prepare(`
    INSERT INTO stencil_tracking (character_id, stencil_id, learned, extras, updated_at)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(character_id, stencil_id) DO UPDATE SET
      learned    = excluded.learned,
      extras     = excluded.extras,
      updated_at = excluded.updated_at
  `).run(character_id, stencil_id, learned ? 1 : 0, Math.min(Math.max(0, extras || 0), 9999));

  res.json(db.prepare(
    'SELECT * FROM stencil_tracking WHERE character_id = ? AND stencil_id = ?'
  ).get(character_id, stencil_id));
});

app.get('/api/reports/stencils/unlearned', (req, res) => {
  const characters = db.prepare('SELECT * FROM characters ORDER BY name COLLATE NOCASE, id').all();
  const stencils = db.prepare(
    'SELECT id, name, slug, rarity, weapons FROM stencils ORDER BY sort_order, name COLLATE NOCASE'
  ).all();
  const learnedSet = new Set(
    db.prepare('SELECT character_id, stencil_id FROM stencil_tracking WHERE learned = 1').all()
      .map(t => `${t.character_id}:${t.stencil_id}`)
  );

  const result = stencils.map(s => {
    const charStatus = characters.map(c => ({
      character_id: c.id,
      character_name: c.name,
      character_label: c.label,
      character_color: c.color,
      learned: learnedSet.has(`${c.id}:${s.id}`),
    }));
    const unlearnedCount = charStatus.filter(cs => !cs.learned).length;
    return { ...s, characters: charStatus, unlearned_count: unlearnedCount, unlearned_by_any: unlearnedCount > 0 };
  });

  res.json(result.filter(s => s.unlearned_by_any));
});

app.get('/api/reports/stencils/extras', (req, res) => {
  const rows = db.prepare(`
    SELECT
      s.id     as stencil_id,
      s.name   as stencil_name,
      s.slug,
      s.rarity,
      SUM(st.extras) as total_extras,
      JSON_GROUP_ARRAY(
        JSON_OBJECT(
          'character_id', c.id,
          'character_name', c.name,
          'character_label', c.label,
          'character_color', c.color,
          'extras', st.extras
        )
        ORDER BY c.name COLLATE NOCASE, c.id
      ) as character_breakdown
    FROM stencil_tracking st
    JOIN stencils s   ON s.id = st.stencil_id
    JOIN characters c ON c.id = st.character_id
    WHERE st.extras > 0
    GROUP BY s.id
    ORDER BY total_extras DESC, s.name
  `).all();

  res.json(rows.map(row => ({
    ...row,
    character_breakdown: JSON.parse(row.character_breakdown).filter(c => c.extras > 0),
  })));
});

// ── Amplification ──────────────────────────────────────────────────────────────
// Weapon Amplification components (modules + materials), counted per character
// like ARC parts. sell_value is null where the wiki doesn't give one yet, so
// value totals only include components with a known value.

app.get('/api/amplification', (req, res) => {
  const { kind } = req.query;
  if (kind && kind !== 'module' && kind !== 'material') {
    return res.status(400).json({ error: 'kind must be module or material' });
  }
  const rows = kind
    ? db.prepare('SELECT * FROM amplification_components WHERE kind = ? ORDER BY sort_order, name COLLATE NOCASE').all(kind)
    : db.prepare('SELECT * FROM amplification_components ORDER BY sort_order, name COLLATE NOCASE').all();
  res.json(rows);
});

app.get('/api/amplification/tracking/:characterId', (req, res) => {
  const characterId = parseInt(req.params.characterId, 10);
  if (!characterId) return res.status(400).json({ error: 'invalid characterId' });

  const rows = db.prepare(`
    SELECT at.*, ac.name as component_name, ac.slug, ac.kind
    FROM amplification_tracking at
    JOIN amplification_components ac ON ac.id = at.component_id
    WHERE at.character_id = ?
  `).all(characterId);

  res.json(rows);
});

app.post('/api/amplification/tracking', (req, res) => {
  const { character_id, component_id, count } = req.body;

  if (!Number.isInteger(character_id) || !Number.isInteger(component_id)) {
    return res.status(400).json({ error: 'character_id and component_id must be integers' });
  }
  if (!Number.isInteger(count) || count < 0) {
    return res.status(400).json({ error: 'count must be a non-negative integer' });
  }
  if (!db.prepare('SELECT id FROM characters WHERE id = ?').get(character_id)) {
    return res.status(404).json({ error: 'character not found' });
  }
  if (!db.prepare('SELECT id FROM amplification_components WHERE id = ?').get(component_id)) {
    return res.status(404).json({ error: 'component not found' });
  }

  db.prepare(`
    INSERT INTO amplification_tracking (character_id, component_id, count, updated_at)
    VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(character_id, component_id) DO UPDATE SET
      count      = excluded.count,
      updated_at = excluded.updated_at
  `).run(character_id, component_id, Math.min(count, 9999));

  res.json(db.prepare(
    'SELECT * FROM amplification_tracking WHERE character_id = ? AND component_id = ?'
  ).get(character_id, component_id));
});

app.get('/api/reports/amplification', (req, res) => {
  const rows = db.prepare(`
    SELECT
      ac.id         as component_id,
      ac.name       as component_name,
      ac.slug,
      ac.kind,
      ac.tier,
      ac.unlocks,
      ac.rarity,
      ac.source,
      ac.sell_value,
      SUM(at.count)                                   as total_count,
      SUM(at.count) * COALESCE(ac.sell_value, 0)      as total_value,
      JSON_GROUP_ARRAY(
        JSON_OBJECT(
          'character_id',    c.id,
          'character_name',  c.name,
          'character_label', c.label,
          'character_color', c.color,
          'count',           at.count,
          'value',           at.count * COALESCE(ac.sell_value, 0)
        )
        ORDER BY c.name COLLATE NOCASE, c.id
      ) as character_breakdown
    FROM amplification_tracking at
    JOIN amplification_components ac ON ac.id = at.component_id
    JOIN characters c                ON c.id = at.character_id
    WHERE at.count > 0
    GROUP BY ac.id
    ORDER BY ac.sort_order, ac.name
  `).all();

  res.json(rows.map(row => ({
    ...row,
    character_breakdown: JSON.parse(row.character_breakdown).filter(cb => cb.count > 0),
  })));
});

// ── ARC Parts ──────────────────────────────────────────────────────────────────

app.get('/api/arc-parts', (req, res) => {
  const { rarity } = req.query;
  let query = 'SELECT * FROM arc_parts';
  const params = [];

  if (rarity) {
    query += ' WHERE rarity = ?';
    params.push(rarity);
  }
  query += ' ORDER BY sort_order, name COLLATE NOCASE';

  res.json(db.prepare(query).all(...params));
});

app.get('/api/arc-parts/tracking/:characterId', (req, res) => {
  const characterId = parseInt(req.params.characterId, 10);
  if (!characterId) return res.status(400).json({ error: 'invalid characterId' });

  const rows = db.prepare(`
    SELECT apt.*, ap.name as part_name, ap.slug, ap.rarity, ap.source
    FROM arc_parts_tracking apt
    JOIN arc_parts ap ON ap.id = apt.part_id
    WHERE apt.character_id = ?
  `).all(characterId);

  res.json(rows);
});

/**
 * Items each character still needs for a workstation or Outpost level they
 * haven't built, as "characterId:item_type:item_id". Those aren't extras yet.
 */
function neededItems() {
  const needed = new Set(db.prepare(`
    SELECT c.id as character_id, r.item_type, r.item_id
    FROM characters c
    CROSS JOIN workshop_requirements r
    LEFT JOIN workshop_station_progress p
      ON p.character_id = c.id AND p.station_id = r.station_id
    WHERE r.level > COALESCE(p.level, 0)
  `).all().map(r => `${r.character_id}:${r.item_type}:${r.item_id}`));

  const outpostLevels = loadOutpostLevels();
  for (const c of db.prepare('SELECT id, outpost_slots FROM characters').all()) {
    for (const { level, requirements } of outpostLevels) {
      if (level <= (c.outpost_slots ?? 0)) continue;
      for (const r of requirements) needed.add(`${c.id}:${r.item_type}:${r.item_id}`);
    }
  }
  return needed;
}

app.get('/api/reports/arc-parts', (req, res) => {
  const rows = db.prepare(`
    SELECT
      ap.id         as part_id,
      ap.name       as part_name,
      ap.slug,
      ap.rarity,
      ap.source,
      ap.sell_value,
      SUM(apt.count)                     as total_count,
      SUM(apt.count) * ap.sell_value     as total_value,
      JSON_GROUP_ARRAY(
        JSON_OBJECT(
          'character_id',    c.id,
          'character_name',  c.name,
          'character_label', c.label,
          'character_color', c.color,
          'count',           apt.count,
          'value',           apt.count * ap.sell_value
        )
        ORDER BY c.name COLLATE NOCASE, c.id
      ) as character_breakdown
    FROM arc_parts_tracking apt
    JOIN arc_parts ap ON ap.id = apt.part_id
    JOIN characters c  ON c.id = apt.character_id
    WHERE apt.count > 0
    GROUP BY ap.id
    ORDER BY ap.sort_order, ap.name
  `).all();

  const needed = neededItems();
  const result = rows.map(row => ({
    ...row,
    character_breakdown: JSON.parse(row.character_breakdown)
      .filter(cb => cb.count > 0)
      .map(cb => ({ ...cb, needed: needed.has(`${cb.character_id}:arc_part:${row.part_id}`) })),
  }));

  res.json(result);
});

app.post('/api/arc-parts/tracking', (req, res) => {
  const { character_id, part_id, count } = req.body;

  if (!Number.isInteger(character_id) || !Number.isInteger(part_id)) {
    return res.status(400).json({ error: 'character_id and part_id must be integers' });
  }
  if (!Number.isInteger(count) || count < 0) {
    return res.status(400).json({ error: 'count must be a non-negative integer' });
  }

  const countVal = Math.min(Math.max(0, count), 9999);

  db.prepare(`
    INSERT INTO arc_parts_tracking (character_id, part_id, count, updated_at)
    VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(character_id, part_id) DO UPDATE SET
      count      = excluded.count,
      updated_at = excluded.updated_at
  `).run(character_id, part_id, countVal);

  const row = db.prepare(
    'SELECT * FROM arc_parts_tracking WHERE character_id = ? AND part_id = ?'
  ).get(character_id, part_id);

  res.json(row);
});

// ── Workshop ───────────────────────────────────────────────────────────────────

app.get('/api/workshop/stations', (req, res) => {
  const stations = db.prepare('SELECT * FROM workshop_stations ORDER BY sort_order, name COLLATE NOCASE').all();

  const requirements = db.prepare(`
    SELECT
      r.station_id, r.level, r.item_type, r.item_id, r.qty_required, r.sort_order,
      CASE WHEN r.item_type = 'arc_part' THEN ap.name ELSE wm.name END as item_name,
      CASE WHEN r.item_type = 'arc_part' THEN ap.slug ELSE wm.slug END as item_slug,
      ap.rarity as item_rarity,
      ap.source as item_source
    FROM workshop_requirements r
    LEFT JOIN arc_parts ap ON r.item_type = 'arc_part' AND ap.id = r.item_id
    LEFT JOIN workshop_materials wm ON r.item_type = 'material' AND wm.id = r.item_id
    ORDER BY r.station_id, r.level, r.sort_order
  `).all();

  // Level notes (e.g. "Requires the Outpost") live in the seed data only.
  const levelNotes = new Map(
    WORKSHOP_STATIONS.flatMap(s => s.levels.filter(l => l.note).map(l => [`${s.name}:${l.level}`, l.note]))
  );

  const result = stations.map(station => {
    const stationReqs = requirements.filter(r => r.station_id === station.id);
    const levels = [...new Set(stationReqs.map(r => r.level))]
      .sort((a, b) => a - b)
      .map(level => ({
        level,
        note: levelNotes.get(`${station.name}:${level}`) ?? null,
        requirements: stationReqs
          .filter(r => r.level === level)
          .map(r => ({
            item_type: r.item_type,
            item_id: r.item_id,
            name: r.item_name,
            slug: r.item_slug,
            rarity: r.item_rarity,
            source: r.item_source,
            qty_required: r.qty_required,
          })),
      }));
    return { ...station, levels };
  });

  res.json(result);
});

// Every character's station levels, for the Dashboard.
app.get('/api/workshop/progress', (req, res) => {
  res.json(db.prepare('SELECT character_id, station_id, level FROM workshop_station_progress').all());
});

app.get('/api/workshop/progress/:characterId', (req, res) => {
  const characterId = parseInt(req.params.characterId, 10);
  if (!characterId) return res.status(400).json({ error: 'invalid characterId' });

  const rows = db.prepare(
    'SELECT station_id, level FROM workshop_station_progress WHERE character_id = ?'
  ).all(characterId);

  res.json(rows);
});

app.post('/api/workshop/progress', (req, res) => {
  const { character_id, station_id, level, return_items } = req.body;

  if (!validReturnItems(return_items)) return res.status(400).json({ error: 'invalid return_items' });

  if (!Number.isInteger(character_id) || !Number.isInteger(station_id)) {
    return res.status(400).json({ error: 'character_id and station_id must be integers' });
  }
  // Stations top out at different levels (3, or 4 for the Gunsmith and
  // Research Station), so the cap comes from the seeded requirements.
  const station = db.prepare(`
    SELECT s.id, COALESCE(MAX(r.level), 0) as max_level
    FROM workshop_stations s
    LEFT JOIN workshop_requirements r ON r.station_id = s.id
    WHERE s.id = ?
    GROUP BY s.id
  `).get(station_id);
  if (!station) return res.status(404).json({ error: 'station not found' });
  if (!Number.isInteger(level) || level < 0 || level > station.max_level) {
    return res.status(400).json({ error: `level must be an integer between 0 and ${station.max_level}` });
  }

  const levels = db.prepare(`
    SELECT r.level, r.item_type, r.item_id, r.qty_required, COALESCE(m.name, a.name) as name
    FROM workshop_requirements r
    LEFT JOIN workshop_materials m ON r.item_type = 'material' AND m.id = r.item_id
    LEFT JOIN arc_parts a ON r.item_type = 'arc_part' AND a.id = r.item_id
    WHERE r.station_id = ?
    ORDER BY r.level, r.sort_order
  `).all(station_id).map(r => ({ level: r.level, requirements: [r] }));

  const save = db.prepare(`
    INSERT INTO workshop_station_progress (character_id, station_id, level, updated_at)
    VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(character_id, station_id) DO UPDATE SET
      level      = excluded.level,
      updated_at = excluded.updated_at
  `);
  const current = db.prepare(
    'SELECT * FROM workshop_station_progress WHERE character_id = ? AND station_id = ?'
  );

  const levelUp = db.transaction(() => {
    const from = current.get(character_id, station_id)?.level ?? 0;
    save.run(character_id, station_id, level);
    return settleLevelChange(character_id, from, level, levels, return_items);
  })();

  res.json({ ...current.get(character_id, station_id), level_up: levelUp });
});

app.get('/api/workshop/materials/tracking/:characterId', (req, res) => {
  const characterId = parseInt(req.params.characterId, 10);
  if (!characterId) return res.status(400).json({ error: 'invalid characterId' });

  const rows = db.prepare(`
    SELECT wmt.*, wm.name as material_name, wm.slug
    FROM workshop_material_tracking wmt
    JOIN workshop_materials wm ON wm.id = wmt.material_id
    WHERE wmt.character_id = ?
  `).all(characterId);

  res.json(rows);
});

app.post('/api/workshop/materials/tracking', (req, res) => {
  const { character_id, material_id, count } = req.body;

  if (!Number.isInteger(character_id) || !Number.isInteger(material_id)) {
    return res.status(400).json({ error: 'character_id and material_id must be integers' });
  }
  if (!Number.isInteger(count) || count < 0) {
    return res.status(400).json({ error: 'count must be a non-negative integer' });
  }

  const countVal = Math.min(Math.max(0, count), 9999);

  db.prepare(`
    INSERT INTO workshop_material_tracking (character_id, material_id, count, updated_at)
    VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(character_id, material_id) DO UPDATE SET
      count      = excluded.count,
      updated_at = excluded.updated_at
  `).run(character_id, material_id, countVal);

  const row = db.prepare(
    'SELECT * FROM workshop_material_tracking WHERE character_id = ? AND material_id = ?'
  ).get(character_id, material_id);

  res.json(row);
});

app.get('/api/reports/workshop-materials', (req, res) => {
  const rows = db.prepare(`
    SELECT
      wm.id as material_id,
      wm.name as material_name,
      wm.slug,
      SUM(wmt.count) as total_count,
      JSON_GROUP_ARRAY(
        JSON_OBJECT(
          'character_id',    c.id,
          'character_name',  c.name,
          'character_label', c.label,
          'character_color', c.color,
          'count',           wmt.count
        )
        ORDER BY c.name COLLATE NOCASE, c.id
      ) as character_breakdown
    FROM workshop_material_tracking wmt
    JOIN workshop_materials wm ON wm.id = wmt.material_id
    JOIN characters c ON c.id = wmt.character_id
    WHERE wmt.count > 0
    GROUP BY wm.id
    ORDER BY wm.name COLLATE NOCASE
  `).all();

  const needed = neededItems();
  const result = rows.map(row => ({
    ...row,
    character_breakdown: JSON.parse(row.character_breakdown)
      .filter(cb => cb.count > 0)
      .map(cb => ({ ...cb, needed: needed.has(`${cb.character_id}:material:${row.material_id}`) })),
  }));

  res.json(result);
});

// ── Outpost ────────────────────────────────────────────────────────────────────
// A character's level is characters.outpost_slots, set through PUT
// /api/characters/:id. Material counts are the shared workshop / ARC part ones.

/** Outpost levels with each material resolved to the row that holds its count. */
function loadOutpostLevels() {
  const arcPart = db.prepare('SELECT id, name, slug, rarity, source FROM arc_parts WHERE name = ?');
  const material = db.prepare('SELECT id, name, slug FROM workshop_materials WHERE name = ?');

  return OUTPOST_LEVELS.map(({ level, note, objectives, materials }) => ({
    level,
    note: note ?? null,
    objectives: objectives ?? [],
    requirements: materials.map(({ name, qty }) => {
      const part = arcPart.get(name);
      const row = part ?? material.get(name);
      return {
        item_type: part ? 'arc_part' : 'material',
        item_id: row.id,
        name: row.name,
        slug: row.slug,
        rarity: row.rarity ?? null,
        source: row.source ?? null,
        qty_required: qty,
      };
    }),
  }));
}

app.get('/api/outpost', (req, res) => {
  res.json({ max_level: MAX_OUTPOST_LEVEL, levels: loadOutpostLevels() });
});

// Each character's level, what the next level still needs, and everything left
// to reach the top level.
app.get('/api/reports/outpost', (req, res) => {
  const levels = loadOutpostLevels();
  const characters = db.prepare('SELECT * FROM characters ORDER BY name COLLATE NOCASE, id').all();

  const held = new Map([
    ...db.prepare('SELECT character_id, material_id, count FROM workshop_material_tracking').all()
      .map(r => [`${r.character_id}:material:${r.material_id}`, r.count]),
    ...db.prepare('SELECT character_id, part_id, count FROM arc_parts_tracking').all()
      .map(r => [`${r.character_id}:arc_part:${r.part_id}`, r.count]),
  ]);

  // Sums the levels' requirements by item, against what the character holds.
  const needs = (characterId, someLevels) => {
    const byItem = new Map();
    for (const { requirements } of someLevels) {
      for (const r of requirements) {
        const key = `${r.item_type}:${r.item_id}`;
        const entry = byItem.get(key) ?? { ...r, qty_required: 0 };
        entry.qty_required += r.qty_required;
        byItem.set(key, entry);
      }
    }
    return [...byItem].map(([key, r]) => {
      const count = held.get(`${characterId}:${key}`) ?? 0;
      return { ...r, held: count, short: Math.max(0, r.qty_required - count) };
    });
  };

  res.json({
    max_level: MAX_OUTPOST_LEVEL,
    characters: characters.map(c => {
      const level = c.outpost_slots ?? 0;
      const next = levels.find(l => l.level === level + 1);
      return {
        character_id: c.id,
        character_name: c.name,
        character_label: c.label,
        character_color: c.color,
        level,
        next: next
          ? { level: next.level, note: next.note, objectives: next.objectives, requirements: needs(c.id, [next]) }
          : null,
        remaining: needs(c.id, levels.filter(l => l.level > level)),
      };
    }),
  });
});

// ── Gun configurations ─────────────────────────────────────────────────────────

const { MOD_SLOTS } = require('./weapon-mods');
const { WEAPON_CLASSES } = require('./weapons');
const VALID_SLOTS = new Set(MOD_SLOTS.map(s => s.slot));

// ── Weapon amplification ──────────────────────────────────────────────────────
const { MOD_SLOT_CONFLICTS } = require('./weapon-amplifications');

function parseAmplification(row) {
  return {
    id: row.id,
    weapon_id: row.weapon_id,
    name: row.name,
    description: row.description,
    effects: JSON.parse(row.effects || '[]'),
    research: row.research,
    materials: JSON.parse(row.materials || '[]'),
    requires: JSON.parse(row.requires || '[]'),
    conflicts: JSON.parse(row.conflicts || '[]'),
  };
}

const ROMAN_MK = ['', 'I', 'II', 'III', 'IV', 'V'];

/**
 * Validates an amplified build. Returns { error } or { amplified, tier, rows }.
 *   - only weapons with an amp_module can be amplified;
 *   - an amplified tiered weapon is stored at tier IV (Level 5 comes after IV);
 *   - every option must belong to the weapon and appear once;
 *   - an option's `requires` must all be selected;
 *   - no two selected options may conflict (either side listing the other);
 *   - an option that conflicts with 'Magazine Mod' / 'Stock Mod' can't be
 *     combined with a mod in that slot.
 */
function resolveAmplifications({ weapon, amplified, ampIds, modSlots, tier }) {
  if (!amplified) {
    if (ampIds.length) return { error: 'amplifications require the build to be amplified' };
    return { amplified: 0, tier, rows: [] };
  }
  if (!weapon.amp_module) return { error: `${weapon.name} can't be amplified` };

  const options = db.prepare('SELECT * FROM weapon_amplifications WHERE weapon_id = ?')
    .all(weapon.id).map(parseAmplification);
  const byId = new Map(options.map(o => [o.id, o]));

  const chosen = [];
  for (const rawId of ampIds) {
    if (!Number.isInteger(rawId)) return { error: 'amplification_ids must contain integers' };
    const opt = byId.get(rawId);
    if (!opt) return { error: `amplification ${rawId} is not available on ${weapon.name}` };
    if (chosen.includes(opt)) return { error: `${opt.name} is listed twice` };
    chosen.push(opt);
  }

  const names = new Set(chosen.map(o => o.name));
  for (const opt of chosen) {
    const missing = opt.requires.filter(r => !names.has(r));
    if (missing.length) return { error: `${opt.name} requires ${missing.join(', ')}` };
    for (const other of chosen) {
      if (other !== opt && (opt.conflicts.includes(other.name) || other.conflicts.includes(opt.name))) {
        return { error: `${opt.name} can't be combined with ${other.name}` };
      }
    }
    for (const c of opt.conflicts) {
      const slot = MOD_SLOT_CONFLICTS[c];
      if (slot && modSlots.has(slot)) return { error: `${opt.name} can't be combined with a ${slot} mod` };
    }
  }

  return { amplified: 1, tier: weapon.tiered ? 4 : tier, rows: chosen.map(o => o.id) };
}

// Mod catalog. Craftable mods carry their blueprint id so the UI can link a mod
// back to the blueprint page; loot-only mods have blueprint_id = null.
app.get('/api/weapon-mods', (req, res) => {
  const mods = db.prepare(`
    SELECT wm.*, b.slug as blueprint_slug
    FROM weapon_mods wm
    LEFT JOIN blueprints b ON b.id = wm.blueprint_id
    ORDER BY wm.sort_order, wm.name COLLATE NOCASE
  `).all();

  res.json({ slots: MOD_SLOTS, mods });
});

// Mod prices are user-entered — no published source lists them.
app.put('/api/weapon-mods/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!id) return res.status(400).json({ error: 'invalid id' });

  const { sell_value } = req.body;
  if (!Number.isInteger(sell_value) || sell_value < 0) {
    return res.status(400).json({ error: 'sell_value must be a non-negative integer' });
  }

  const result = db.prepare('UPDATE weapon_mods SET sell_value = ? WHERE id = ?')
    .run(Math.min(sell_value, 9_999_999), id);
  if (result.changes === 0) return res.status(404).json({ error: 'mod not found' });

  res.json(db.prepare('SELECT * FROM weapon_mods WHERE id = ?').get(id));
});

// Assembles a config with its mods and the derived value figures. unit_value is
// the weapon plus its mods; total_value multiplies that by the quantity held.
function loadConfig(id) {
  const config = db.prepare(`
    SELECT gc.*, w.name as weapon_name, w.slug as weapon_slug,
           w.class as weapon_class, w.rarity as weapon_rarity,
           w.gunsmith_level, w.tiered, w.blueprint_id, w.amp_module
    FROM gun_configs gc
    JOIN weapons w ON w.id = gc.weapon_id
    WHERE gc.id = ?
  `).get(id);
  if (!config) return null;

  const mods = db.prepare(`
    SELECT wm.id, wm.name, wm.slug, wm.slot, wm.variant, wm.craftable, wm.sell_value
    FROM gun_config_mods gcm
    JOIN weapon_mods wm ON wm.id = gcm.mod_id
    WHERE gcm.config_id = ?
    ORDER BY wm.sort_order
  `).all(id);

  const modsValue = mods.reduce((sum, m) => sum + (m.sell_value || 0), 0);
  const unitValue = (config.weapon_value || 0) + modsValue;

  const amplifications = db.prepare(`
    SELECT wa.*
    FROM gun_config_amplifications gca
    JOIN weapon_amplifications wa ON wa.id = gca.amplification_id
    WHERE gca.config_id = ?
    ORDER BY wa.sort_order
  `).all(id).map(parseAmplification);

  // What amplifying one of these guns costs: the module, then each active
  // option's materials, summed by item.
  let amplificationCost = null;
  if (config.amplified && config.amp_module) {
    const totals = new Map();
    for (const amp of amplifications) {
      for (const m of amp.materials) totals.set(m.name, (totals.get(m.name) ?? 0) + m.qty);
    }
    amplificationCost = {
      module: `Amplification Module Mk. ${ROMAN_MK[config.amp_module]}`,
      materials: [...totals].map(([name, qty]) => ({ name, qty })),
      research: [...new Set(amplifications.map(a => a.research).filter(Boolean))],
    };
  }

  return {
    ...config,
    mods,
    amplifications,
    amplification_cost: amplificationCost,
    mods_value: modsValue,
    unit_value: unitValue,
    total_value: unitValue * (config.quantity || 0),
    // What the wiki says this weapon sells for at this tier, so the UI can
    // show when a build's stored value has been overridden. null when the
    // wiki has no figure (Canto), and for amplified (Level 5) builds, which the
    // wiki doesn't price.
    catalog_weapon_value: config.amplified ? null : seededWeaponValue(config.weapon_id, config.tier),
  };
}

// Validates a requested mod set: every id must exist, and no two mods may
// occupy the same slot. Returns { error } or { rows } ready to insert.
function resolveMods(modIds) {
  if (modIds === undefined) return { rows: null };
  if (!Array.isArray(modIds)) return { error: 'mod_ids must be an array' };
  if (modIds.length > VALID_SLOTS.size) {
    return { error: `a gun has ${VALID_SLOTS.size} mod slots, got ${modIds.length} mods` };
  }

  const rows = [];
  const seenSlots = new Map();

  for (const rawId of modIds) {
    if (!Number.isInteger(rawId)) return { error: 'mod_ids must contain integers' };

    const mod = db.prepare('SELECT id, name, slot FROM weapon_mods WHERE id = ?').get(rawId);
    if (!mod) return { error: `mod ${rawId} not found` };

    if (seenSlots.has(mod.slot)) {
      return { error: `two mods in the ${mod.slot} slot: ${seenSlots.get(mod.slot)} and ${mod.name}` };
    }
    seenSlots.set(mod.slot, mod.name);
    rows.push({ mod_id: mod.id, slot: mod.slot });
  }

  return { rows };
}

// Weapon catalog. Includes the seven Gunsmith-unlocked guns that have no
// blueprint, which is why the picker reads this rather than the blueprints table.
app.get('/api/weapons', (req, res) => {
  const weapons = db.prepare(`
    SELECT w.*, b.slug as blueprint_slug
    FROM weapons w
    LEFT JOIN blueprints b ON b.id = w.blueprint_id
    ORDER BY w.sort_order, w.name COLLATE NOCASE
  `).all();

  const amplifications = db.prepare(
    'SELECT * FROM weapon_amplifications ORDER BY weapon_id, sort_order'
  ).all().map(parseAmplification);

  res.json({ classes: WEAPON_CLASSES, weapons, amplifications });
});

// Seeded weapon prices, keyed for the UI as { [weaponId]: { [tier]: value } }
// with tier 0 meaning the weapon cannot be upgraded.
app.get('/api/weapon-prices', (req, res) => {
  const rows = db.prepare(`
    SELECT wp.weapon_id, wp.tier, wp.sell_value, w.name as weapon_name
    FROM weapon_prices wp
    JOIN weapons w ON w.id = wp.weapon_id
    ORDER BY w.name COLLATE NOCASE, wp.tier
  `).all();

  const byWeapon = {};
  for (const row of rows) {
    (byWeapon[row.weapon_id] ??= {})[row.tier] = row.sell_value;
  }

  res.json({ prices: byWeapon, rows });
});

// The seeded price for a weapon at a tier, or null when unknown (Canto has no
// per-tier breakdown on the wiki, so it has no rows).
function seededWeaponValue(weaponId, tier) {
  const row = db.prepare(
    'SELECT sell_value FROM weapon_prices WHERE weapon_id = ? AND tier = ?'
  ).get(weaponId, tier ?? 0);
  return row ? row.sell_value : null;
}

function validateWeapon(weaponId) {
  const weapon = db.prepare('SELECT id FROM weapons WHERE id = ?').get(weaponId);
  return weapon ? null : 'weapon_id must reference a weapon';
}

function parseAmplifiedFlag(value) {
  if (value === undefined) return { value: undefined };
  if (typeof value === 'boolean' || value === 0 || value === 1) return { value: value ? 1 : 0 };
  return { error: 'amplified must be boolean or 0/1' };
}

/**
 * Builds sort by weapon name, then by unit value high to low — so every build
 * of a weapon sits together, best build first.
 *
 * Sorted here rather than in SQL because unit_value is derived in loadConfig
 * from the weapon value plus the attached mod prices. Ordering in SQL would
 * mean a second expression for the same number, free to drift from the one the
 * UI shows.
 *
 * localeCompare so 'Il Toro' sorts next to 'Jupiter' rather than after every
 * lowercase-free ASCII comparison, and id as a final tiebreak so two identical
 * builds keep a stable order between requests.
 */
function compareConfigs(a, b) {
  const byName = a.weapon_name.localeCompare(b.weapon_name, undefined, { sensitivity: 'base' });
  if (byName !== 0) return byName;
  if (b.unit_value !== a.unit_value) return b.unit_value - a.unit_value;
  return a.id - b.id;
}

app.get('/api/gun-configs/:characterId', (req, res) => {
  const characterId = parseInt(req.params.characterId, 10);
  if (!characterId) return res.status(400).json({ error: 'invalid characterId' });

  const ids = db.prepare('SELECT id FROM gun_configs WHERE character_id = ?').all(characterId);

  res.json(ids.map(r => loadConfig(r.id)).sort(compareConfigs));
});

app.post('/api/gun-configs', (req, res) => {
  const { character_id, weapon_id, name, tier, quantity, weapon_value, notes, mod_ids, amplification_ids } = req.body;

  if (!Number.isInteger(character_id) || !Number.isInteger(weapon_id)) {
    return res.status(400).json({ error: 'character_id and weapon_id must be integers' });
  }
  if (!db.prepare('SELECT 1 FROM characters WHERE id = ?').get(character_id)) {
    return res.status(404).json({ error: 'character not found' });
  }

  const weaponError = validateWeapon(weapon_id);
  if (weaponError) return res.status(400).json({ error: weaponError });

  if (tier !== undefined && tier !== null && (!Number.isInteger(tier) || tier < 1 || tier > 4)) {
    return res.status(400).json({ error: 'tier must be null or an integer between 1 and 4' });
  }

  const { rows: modRows, error: modError } = resolveMods(mod_ids);
  if (modError) return res.status(400).json({ error: modError });

  const amplifiedFlag = parseAmplifiedFlag(req.body.amplified);
  if (amplifiedFlag.error) return res.status(400).json({ error: amplifiedFlag.error });
  if (amplification_ids !== undefined && !Array.isArray(amplification_ids)) {
    return res.status(400).json({ error: 'amplification_ids must be an array' });
  }
  const weapon = db.prepare('SELECT id, name, tiered, amp_module FROM weapons WHERE id = ?').get(weapon_id);
  const amp = resolveAmplifications({
    weapon,
    amplified: amplifiedFlag.value ?? 0,
    ampIds: amplification_ids ?? [],
    modSlots: new Set((modRows ?? []).map(r => r.slot)),
    tier: tier ?? null,
  });
  if (amp.error) return res.status(400).json({ error: amp.error });

  // Omitting weapon_value falls back to the seeded price for this weapon and
  // tier; passing one (including 0) is an explicit override and is kept as-is.
  // Amplified builds have no wiki price, so they start at 0 (flagged in the UI).
  const resolvedWeaponValue = weapon_value !== undefined
    ? weapon_value
    : (amp.amplified ? 0 : (seededWeaponValue(weapon_id, tier) ?? 0));

  const insertConfig = db.prepare(`
    INSERT INTO gun_configs (character_id, weapon_id, name, tier, quantity, weapon_value, notes, amplified)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertMod = db.prepare('INSERT INTO gun_config_mods (config_id, mod_id, slot) VALUES (?, ?, ?)');
  const insertAmp = db.prepare('INSERT INTO gun_config_amplifications (config_id, amplification_id) VALUES (?, ?)');

  const create = db.transaction(() => {
    const result = insertConfig.run(
      character_id,
      weapon_id,
      name ? String(name).trim().slice(0, 64) : null,
      amp.tier ?? null,
      Math.min(Math.max(0, quantity ?? 0), 9999),
      Math.min(Math.max(0, resolvedWeaponValue), 9_999_999),
      notes ? String(notes).trim().slice(0, 512) : null,
      amp.amplified,
    );
    const configId = result.lastInsertRowid;
    for (const row of modRows ?? []) insertMod.run(configId, row.mod_id, row.slot);
    for (const ampId of amp.rows) insertAmp.run(configId, ampId);
    return configId;
  });

  res.status(201).json(loadConfig(create()));
});

app.put('/api/gun-configs/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!id) return res.status(400).json({ error: 'invalid id' });

  const current = db.prepare('SELECT * FROM gun_configs WHERE id = ?').get(id);
  if (!current) return res.status(404).json({ error: 'gun config not found' });

  const { weapon_id, name, tier, quantity, weapon_value, notes, mod_ids, amplification_ids } = req.body;

  if (weapon_id !== undefined) {
    if (!Number.isInteger(weapon_id)) {
      return res.status(400).json({ error: 'weapon_id must be an integer' });
    }
    const weaponError = validateWeapon(weapon_id);
    if (weaponError) return res.status(400).json({ error: weaponError });
  }
  if (tier !== undefined && tier !== null && (!Number.isInteger(tier) || tier < 1 || tier > 4)) {
    return res.status(400).json({ error: 'tier must be null or an integer between 1 and 4' });
  }

  const { rows: modRows, error: modError } = resolveMods(mod_ids);
  if (modError) return res.status(400).json({ error: modError });

  const amplifiedFlag = parseAmplifiedFlag(req.body.amplified);
  if (amplifiedFlag.error) return res.status(400).json({ error: amplifiedFlag.error });
  if (amplification_ids !== undefined && !Array.isArray(amplification_ids)) {
    return res.status(400).json({ error: 'amplification_ids must be an array' });
  }

  // Work out the build as it will be after this update, then validate it as a
  // whole. Switching weapons drops amplifications from the old weapon, and
  // turning amplification off drops them too, unless new ones are given.
  const nextWeaponId = weapon_id ?? current.weapon_id;
  const weaponChanged = nextWeaponId !== current.weapon_id;
  const weapon = db.prepare('SELECT id, name, tiered, amp_module FROM weapons WHERE id = ?').get(nextWeaponId);
  const nextAmplified = amplifiedFlag.value !== undefined
    ? amplifiedFlag.value
    : (weaponChanged && !weapon.amp_module ? 0 : current.amplified);
  const currentAmpIds = db.prepare('SELECT amplification_id FROM gun_config_amplifications WHERE config_id = ?')
    .all(id).map(r => r.amplification_id);
  const nextAmpIds = amplification_ids !== undefined
    ? amplification_ids
    : (weaponChanged || !nextAmplified ? [] : currentAmpIds);
  const nextModSlots = modRows !== null
    ? new Set(modRows.map(r => r.slot))
    : new Set(db.prepare('SELECT slot FROM gun_config_mods WHERE config_id = ?').all(id).map(r => r.slot));
  const amp = resolveAmplifications({
    weapon,
    amplified: nextAmplified,
    ampIds: nextAmpIds,
    modSlots: nextModSlots,
    tier: tier !== undefined ? (tier ?? null) : current.tier,
  });
  if (amp.error) return res.status(400).json({ error: amp.error });

  const updateConfig = db.prepare(`
    UPDATE gun_configs SET
      weapon_id = ?, name = ?, tier = ?, quantity = ?, weapon_value = ?, notes = ?, amplified = ?,
      updated_at = datetime('now')
    WHERE id = ?
  `);
  const clearMods = db.prepare('DELETE FROM gun_config_mods WHERE config_id = ?');
  const insertMod = db.prepare('INSERT INTO gun_config_mods (config_id, mod_id, slot) VALUES (?, ?, ?)');
  const clearAmps = db.prepare('DELETE FROM gun_config_amplifications WHERE config_id = ?');
  const insertAmp = db.prepare('INSERT INTO gun_config_amplifications (config_id, amplification_id) VALUES (?, ?)');

  const update = db.transaction(() => {
    updateConfig.run(
      weapon_id ?? current.weapon_id,
      name !== undefined ? (name ? String(name).trim().slice(0, 64) : null) : current.name,
      amp.tier,
      quantity !== undefined ? Math.min(Math.max(0, quantity), 9999) : current.quantity,
      weapon_value !== undefined ? Math.min(Math.max(0, weapon_value), 9_999_999) : current.weapon_value,
      notes !== undefined ? (notes ? String(notes).trim().slice(0, 512) : null) : current.notes,
      amp.amplified,
      id,
    );
    clearAmps.run(id);
    for (const ampId of amp.rows) insertAmp.run(id, ampId);
    // mod_ids omitted means "leave the mods alone"; an empty array strips them.
    if (modRows !== null) {
      clearMods.run(id);
      for (const row of modRows) insertMod.run(id, row.mod_id, row.slot);
    }
  });

  update();
  res.json(loadConfig(id));
});

// Dedicated counter endpoint so the +/- steppers don't have to round-trip the
// whole config. `delta` nudges, `quantity` sets outright.
app.patch('/api/gun-configs/:id/quantity', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!id) return res.status(400).json({ error: 'invalid id' });

  const current = db.prepare('SELECT quantity FROM gun_configs WHERE id = ?').get(id);
  if (!current) return res.status(404).json({ error: 'gun config not found' });

  const { delta, quantity } = req.body;
  let next;

  if (delta !== undefined) {
    if (!Number.isInteger(delta)) return res.status(400).json({ error: 'delta must be an integer' });
    next = (current.quantity || 0) + delta;
  } else if (quantity !== undefined) {
    if (!Number.isInteger(quantity) || quantity < 0) {
      return res.status(400).json({ error: 'quantity must be a non-negative integer' });
    }
    next = quantity;
  } else {
    return res.status(400).json({ error: 'provide delta or quantity' });
  }

  db.prepare("UPDATE gun_configs SET quantity = ?, updated_at = datetime('now') WHERE id = ?")
    .run(Math.min(Math.max(0, next), 9999), id);

  res.json(loadConfig(id));
});

app.delete('/api/gun-configs/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!id) return res.status(400).json({ error: 'invalid id' });

  const result = db.prepare('DELETE FROM gun_configs WHERE id = ?').run(id);
  if (result.changes === 0) return res.status(404).json({ error: 'gun config not found' });

  res.status(204).end();
});

app.get('/api/reports/gun-configs', (req, res) => {
  const characters = db.prepare('SELECT * FROM characters ORDER BY name COLLATE NOCASE, id').all();
  const configIds = db.prepare('SELECT id, character_id FROM gun_configs').all();

  const byCharacter = new Map(characters.map(c => [c.id, []]));
  for (const { id, character_id } of configIds) {
    const config = loadConfig(id);
    if (byCharacter.has(character_id)) byCharacter.get(character_id).push(config);
  }
  // Same ordering as the Loadouts page, so a build is in the same place in both.
  for (const configs of byCharacter.values()) configs.sort(compareConfigs);

  const rows = characters.map(c => {
    const configs = byCharacter.get(c.id) ?? [];
    return {
      character_id: c.id,
      character_name: c.name,
      character_label: c.label,
      character_color: c.color,
      config_count: configs.length,
      total_guns: configs.reduce((sum, cfg) => sum + (cfg.quantity || 0), 0),
      total_value: configs.reduce((sum, cfg) => sum + cfg.total_value, 0),
      configs,
    };
  });

  // Which weapons are built most often, across every character.
  const weaponBreakdown = db.prepare(`
    SELECT
      w.id as weapon_id, w.name as weapon_name, w.slug as weapon_slug, w.class as weapon_class,
      COUNT(gc.id)                        as config_count,
      COALESCE(SUM(gc.quantity), 0)       as total_guns
    FROM gun_configs gc
    JOIN weapons w ON w.id = gc.weapon_id
    GROUP BY w.id
    ORDER BY total_guns DESC, w.name COLLATE NOCASE
  `).all();

  // Which mods are actually in use, and on how many guns. build_count counts
  // distinct builds; gun_count weights by how many of each build is held, so a
  // mod on one build you own 14 of outranks a mod on three builds you own once.
  const modUsage = db.prepare(`
    SELECT
      wm.id as mod_id, wm.name as mod_name, wm.slug, wm.slot, wm.variant,
      wm.craftable, wm.sell_value,
      COUNT(gcm.config_id)                  as build_count,
      COALESCE(SUM(gc.quantity), 0)         as gun_count,
      COALESCE(SUM(gc.quantity), 0) * wm.sell_value as total_value
    FROM gun_config_mods gcm
    JOIN weapon_mods wm ON wm.id = gcm.mod_id
    JOIN gun_configs gc ON gc.id = gcm.config_id
    GROUP BY wm.id
    ORDER BY gun_count DESC, build_count DESC, wm.name COLLATE NOCASE
  `).all();

  // Which amplifications are active, weighted by guns held like mod usage.
  const amplificationUsage = db.prepare(`
    SELECT
      wa.id as amplification_id, wa.name as amplification_name,
      w.id as weapon_id, w.name as weapon_name,
      COUNT(gca.config_id)              as build_count,
      COALESCE(SUM(gc.quantity), 0)     as gun_count
    FROM gun_config_amplifications gca
    JOIN weapon_amplifications wa ON wa.id = gca.amplification_id
    JOIN weapons w                ON w.id = wa.weapon_id
    JOIN gun_configs gc           ON gc.id = gca.config_id
    GROUP BY wa.id
    ORDER BY gun_count DESC, build_count DESC, w.name COLLATE NOCASE, wa.sort_order
  `).all();

  const allConfigs = rows.flatMap(r => r.configs);
  const amplifiedConfigs = allConfigs.filter(c => c.amplified);

  res.json({
    characters: rows,
    weapons: weaponBreakdown,
    mods: modUsage,
    amplifications: amplificationUsage,
    slots: MOD_SLOTS,
    totals: {
      config_count: rows.reduce((s, r) => s + r.config_count, 0),
      total_guns: rows.reduce((s, r) => s + r.total_guns, 0),
      total_value: rows.reduce((s, r) => s + r.total_value, 0),
      amplified_builds: amplifiedConfigs.length,
      amplified_guns: amplifiedConfigs.reduce((s, c) => s + (c.quantity || 0), 0),
    },
  });
});

// ── Health / debug ─────────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  const bpCount = db.prepare('SELECT COUNT(*) as c FROM blueprints').get().c;
  const charCount = db.prepare('SELECT COUNT(*) as c FROM characters').get().c;
  res.json({
    status: 'ok',
    frontend: fs.existsSync(STATIC_DIR) ? 'present' : 'MISSING',
    static_dir: STATIC_DIR,
    blueprints: bpCount,
    characters: charCount,
    node: process.version,
    uptime_s: Math.floor(process.uptime()),
  });
});

// Trigger a background icon re-download (non-blocking)
let iconDownloadRunning = false;
app.post('/api/icons/refresh', (req, res) => {
  if (iconDownloadRunning) {
    return res.json({ status: 'already_running', message: 'Icon download already in progress.' });
  }
  iconDownloadRunning = true;
  const { spawn } = require('child_process');
  const scriptPath = path.join(__dirname, '../../scripts/download-icons.js');
  const child = spawn(process.execPath, [scriptPath, '--force'], {
    env: { ...process.env, DATA_DIR },
    detached: true,
    stdio: 'inherit',
  });
  child.on('exit', () => { iconDownloadRunning = false; });
  child.unref();
  res.json({ status: 'started', message: 'Icon download started in background.' });
});

// ── Serve frontend ─────────────────────────────────────────────────────────────
if (fs.existsSync(STATIC_DIR)) {
  app.use(express.static(STATIC_DIR, { maxAge: '1d', etag: true }));
  app.get('*', (req, res) => {
    res.sendFile(path.join(STATIC_DIR, 'index.html'));
  });
} else {
  app.get('/', (req, res) => {
    res.json({ status: 'API running', note: 'Frontend not built yet. Run: cd frontend && npm run build' });
  });
}

// ── Error handling ─────────────────────────────────────────────────────────────
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Internal server error' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`ARC Tracker listening on port ${PORT}`);
});
