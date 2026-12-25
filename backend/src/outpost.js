'use strict';

// Outpost levels (Frozen Trail). Level 0 is locked; level 1 is the base room,
// opened by the Sheltered Retreat project; each expansion adds a room, up to 4.
//
// A character's level is stored in characters.outpost_slots. Materials share
// the workshop material (or ARC part) counts by name, so Planks held for the
// Research Station and for the Outpost are one number.
//
// Sources: https://arcraiders.wiki/wiki/Outpost (Sheltered Retreat, level 2),
// https://www.theclick.gg/arc-raiders-outpost-upgrades/ and
// https://allthings.how/arc-raiders-outpost-upgrades-every-level-and-material-cost/
// (levels 3 and 4, which the wiki doesn't list yet; both agree).
const OUTPOST_LEVELS = [
  {
    level: 1,
    note: 'Sheltered Retreat · unlocks the base room and Research Station I',
    objectives: [
      'Photograph a farmland house near the Ruined Homestead (Blue Gate)',
      'Deal 800 damage to flying ARC',
      'Deal 300 damage to Bullies',
    ],
    materials: [
      { name: 'Planks', qty: 3 },
      { name: 'Sheet Metal', qty: 5 },
      { name: 'ARC Alloy', qty: 10 },
      { name: 'Advanced Electrical Components', qty: 3 },
    ],
  },
  {
    level: 2,
    note: 'Second room · unlocks Research Station II',
    materials: [{ name: 'Steel Cable', qty: 3 }, { name: 'Sheet Metal', qty: 20 }, { name: 'Cable Stripper', qty: 3 }],
  },
  {
    level: 3,
    note: 'Third room · unlocks Research Station III',
    materials: [{ name: 'Epoxy Bucket', qty: 3 }, { name: 'Planks', qty: 35 }, { name: 'Hand Drill', qty: 3 }],
  },
  {
    level: 4,
    note: 'Fourth room · unlocks Research Station IV and Gunsmith IV',
    materials: [{ name: 'Sheet Metal', qty: 40 }, { name: 'Laser Level', qty: 3 }, { name: 'Insulation Roll', qty: 3 }],
  },
];

const MAX_OUTPOST_LEVEL = Math.max(...OUTPOST_LEVELS.map(l => l.level));

module.exports = { OUTPOST_LEVELS, MAX_OUTPOST_LEVEL };
