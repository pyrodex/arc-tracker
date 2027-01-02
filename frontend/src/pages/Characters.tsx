import { useState } from 'react';
import { UserPlus, Pencil, Trash2, Users, Minus, Plus, AlertTriangle, BookCheck, BookX, Layers, Cpu, SprayCan, Zap } from 'lucide-react';
import type { Character, CharacterActivity, SummaryCharacter } from '../types';
import { useCharacters, useCreateCharacter, useUpdateCharacter, useDeleteCharacter, useSummary, useActivity } from '../hooks/useApi';
import { useSetLevel } from '../hooks/useSetLevel';
import Modal from '../components/Modal';
import CharacterForm from '../components/CharacterForm';
import LastUpdated from '../components/LastUpdated';
import {
  BASE_STASH_SLOTS,
  MAX_OUTPOST_SLOTS,
  MAX_STASH_SLOTS,
  STASH_SOURCES,
  outpostSlots,
  stashCount,
  totalStashSlots,
  type StashField,
  type StashSource,
} from '../lib/stash';

/** Every per-character counter the page can change. */
type CounterField = StashField | 'outpost_slots';

type CharacterGroup = {
  parent: Character;
  children: Character[];
};

function groupCharactersByParent(characters: Character[]): CharacterGroup[] {
  const idSet = new Set(characters.map(c => c.id));
  const childrenByParent = new Map<number, Character[]>();

  for (const char of characters) {
    if (char.parent_id != null && idSet.has(char.parent_id)) {
      const siblings = childrenByParent.get(char.parent_id) ?? [];
      siblings.push(char);
      childrenByParent.set(char.parent_id, siblings);
    }
  }

  const parents = characters
    .filter(c => c.parent_id == null || !idSet.has(c.parent_id))
    .sort((a, b) => a.name.localeCompare(b.name));

  return parents.map(parent => ({
    parent,
    children: (childrenByParent.get(parent.id) ?? [])
      .sort((a, b) => a.name.localeCompare(b.name)),
  }));
}

function LabelBadges({ label, color }: { label: string | null; color: string }) {
  if (!label) return null;
  const labels = label.split(',').map(l => l.trim()).filter(Boolean);
  return (
    <div className="flex flex-wrap gap-1">
      {labels.map(l => (
        <span
          key={l}
          className="badge text-xs"
          style={{ backgroundColor: color + '20', color, border: `1px solid ${color}40` }}
        >
          {l}
        </span>
      ))}
    </div>
  );
}

function CharacterStats({ stats }: { stats: SummaryCharacter }) {
  const missing = stats.total_blueprints - stats.learned_count;
  return (
    <div className="flex items-center gap-2.5 mt-1.5">
      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400" title="Blueprints learned">
        <BookCheck className="w-3 h-3" />{stats.learned_count}
      </span>
      <span className="inline-flex items-center gap-1 text-xs font-medium text-arc-muted" title="Blueprints not yet learned">
        <BookX className="w-3 h-3" />{missing}
      </span>
      <span className="inline-flex items-center gap-1 text-xs font-medium text-sky-400" title="Spare blueprints">
        <Layers className="w-3 h-3" />{stats.total_extras}
      </span>
      <span className="inline-flex items-center gap-1 text-xs font-medium text-fuchsia-400"
        title={`Stencils learned (${stats.stencil_extras} spare)`}>
        <SprayCan className="w-3 h-3" />{stats.stencils_learned}/{stats.total_stencils}
      </span>
      <span className="inline-flex items-center gap-1 text-xs font-medium text-purple-400" title="ARC Parts collected">
        <Cpu className="w-3 h-3" />{stats.total_arc_parts}
        {stats.arc_parts_value > 0 && (
          <span className="text-arc-extra font-medium">
            ({stats.arc_parts_value.toLocaleString()})
          </span>
        )}
      </span>
      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-400"
        title={`Amplification components held (${stats.amplification_modules} module${stats.amplification_modules === 1 ? '' : 's'})`}>
        <Zap className="w-3 h-3" />{stats.total_amplification}
      </span>
    </div>
  );
}

/** The tracked areas, in the order they appear in the sidebar. */
const ACTIVITY_AREAS: Array<{ key: keyof Omit<CharacterActivity, 'character_id' | 'latest'>; label: string }> = [
  { key: 'blueprints', label: 'Blueprints' },
  { key: 'stencils', label: 'Stencils' },
  { key: 'arc_parts', label: 'ARC Parts' },
  { key: 'amplification', label: 'Amplification' },
  { key: 'workshop', label: 'Workshop' },
  { key: 'outpost', label: 'Outpost' },
  { key: 'loadouts', label: 'Loadouts' },
];

function ActivityGrid({ activity }: { activity?: CharacterActivity }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-x-4 gap-y-1 mt-2 pt-2 border-t border-arc-border/60">
      {ACTIVITY_AREAS.map(({ key, label }) => (
        <div key={key} className="min-w-0">
          <p className="text-[11px] text-arc-dim uppercase tracking-wider">{label}</p>
          <LastUpdated value={activity?.[key] ?? null} showIcon={false} stacked />
        </div>
      ))}
    </div>
  );
}

interface CharacterRowProps {
  char: Character;
  stats?: SummaryCharacter;
  activity?: CharacterActivity;
  nested?: boolean;
  parentName?: string;
  onEdit: (char: Character) => void;
  onDelete: (char: Character) => void;
  onStashChange: (id: number, field: CounterField, value: number) => void;
  stashPending: boolean;
}

interface CounterProps {
  label: string;
  value: number;
  max: number;
  /** Small line under the counter, e.g. "+24 each". */
  hint: string;
  pending: boolean;
  onChange: (value: number) => void;
}

function StashCounter({ source, ...rest }: Omit<CounterProps, 'label' | 'max' | 'hint'> & { source: StashSource }) {
  return <Counter label={source.label} max={source.max} hint={`+${source.slotsEach} each`} {...rest} />;
}

function Counter({ label, value, max, hint, pending, onChange }: CounterProps) {
  return (
    <div className="flex flex-col items-center gap-0.5">
      <span className="text-[11px] font-medium text-arc-muted uppercase tracking-wide">{label}</span>
      <div className="flex items-center gap-1">
        <button
          className="btn-ghost p-1 rounded-sm disabled:opacity-40"
          title={`Decrease ${label}`}
          disabled={value <= 0 || pending}
          onClick={() => onChange(Math.max(0, value - 1))}
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <span className="min-w-11 text-center text-sm font-semibold text-arc-text tabular-nums">
          {value}<span className="text-arc-dim font-normal">/{max}</span>
        </span>
        <button
          className="btn-ghost p-1 rounded-sm disabled:opacity-40"
          title={`Increase ${label}`}
          disabled={value >= max || pending}
          onClick={() => onChange(Math.min(max, value + 1))}
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>
      <span className="text-xs text-arc-dim tabular-nums">{hint}</span>
    </div>
  );
}

function StashPanel({
  char,
  pending,
  onStashChange,
}: {
  char: Character;
  pending: boolean;
  onStashChange: (id: number, field: CounterField, value: number) => void;
}) {
  const total = totalStashSlots(char);
  return (
    <div className="mt-3 pt-3 border-t border-arc-border/40 flex flex-wrap items-center gap-x-6 gap-y-3">
      <div className="flex flex-col">
        <span className="text-[11px] font-medium text-arc-muted uppercase tracking-wide">Total Stash</span>
        <span className="text-lg font-semibold text-arc-text tabular-nums leading-tight">
          {total}
          <span className="text-xs text-arc-dim font-normal"> / {MAX_STASH_SLOTS} slots</span>
        </span>
        <span className="text-xs text-arc-dim">{BASE_STASH_SLOTS} base</span>
      </div>
      {STASH_SOURCES.map(source => (
        <StashCounter
          key={source.field}
          source={source}
          value={stashCount(char, source)}
          pending={pending}
          onChange={value => onStashChange(char.id, source.field, value)}
        />
      ))}
      <div className="sm:pl-6 sm:border-l sm:border-arc-border/40">
        <Counter
          label="Outpost"
          value={outpostSlots(char)}
          max={MAX_OUTPOST_SLOTS}
          hint="level"
          pending={pending}
          onChange={value => onStashChange(char.id, 'outpost_slots', value)}
        />
      </div>
    </div>
  );
}

function CharacterRow({
  char,
  stats,
  activity,
  nested,
  parentName,
  onEdit,
  onDelete,
  onStashChange,
  stashPending,
}: CharacterRowProps) {
  const avatarSize = nested ? 'w-8 h-8 text-base' : 'w-10 h-10 text-lg';

  return (
    <div className={`card p-4 hover:border-arc-muted/40 transition-colors ${nested ? 'bg-arc-bg/30' : ''}`}>
      <div className="flex items-center gap-4">
      <div
        className={`${avatarSize} rounded-lg shrink-0 flex items-center justify-center font-bold`}
        style={{ backgroundColor: char.color + '20', border: `1px solid ${char.color}40`, color: char.color }}
      >
        {char.name.charAt(0).toUpperCase()}
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap mb-1">
          <span className={`font-medium text-arc-text ${nested ? 'text-sm' : ''}`}>{char.name}</span>
          {nested && parentName && (
            <span className="text-xs text-arc-dim">under {parentName}</span>
          )}
        </div>
        <LabelBadges label={char.label} color={char.color} />
        {char.notes && <p className="text-xs text-arc-dim mt-1 truncate">{char.notes}</p>}
        {stats && <CharacterStats stats={stats} />}
        <p className="text-xs text-arc-dim mt-0.5">
          Created {new Date(char.created_at).toLocaleDateString()}
        </p>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <div className="flex items-center gap-1">
          <button onClick={() => onEdit(char)} className="btn-ghost p-2" title="Edit">
            <Pencil className="w-4 h-4" />
          </button>
          <button onClick={() => onDelete(char)} className="btn-danger p-2" title="Delete">
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>
      </div>

      <StashPanel char={char} pending={stashPending} onStashChange={onStashChange} />

      <ActivityGrid activity={activity} />
    </div>
  );
}

export default function Characters() {
  const { data: characters = [], isLoading } = useCharacters();
  const { data: summary } = useSummary();
  const { data: activityReport } = useActivity();
  const createChar = useCreateCharacter();
  const updateChar = useUpdateCharacter();
  const deleteChar = useDeleteCharacter();
  const { setOutpostLevel } = useSetLevel();

  const changeCounter = (char: Character, field: CounterField, value: number) => {
    if (field === 'outpost_slots') setOutpostLevel(char, value);
    else updateChar.mutate({ id: char.id, [field]: value });
  };

  const statsById = Object.fromEntries(
    (summary?.characters ?? []).map(s => [s.id, s])
  );
  const activityById = Object.fromEntries(
    (activityReport?.characters ?? []).map(a => [a.character_id, a])
  );

  const groups = groupCharactersByParent(characters);

  const [showCreate, setShowCreate]   = useState(false);
  const [editTarget, setEditTarget]   = useState<Character | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Character | null>(null);

  return (
    <div className="p-4 sm:p-8 max-w-3xl mx-auto">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-bold text-arc-text mb-1">Characters</h1>
          <p className="text-arc-muted text-sm">Manage the characters you track blueprints and ARC parts for.</p>
        </div>
        <button onClick={() => setShowCreate(true)} className="btn-primary">
          <UserPlus className="w-4 h-4" /> Add Character
        </button>
      </div>

      {isLoading && <div className="text-arc-muted text-sm py-8 text-center">Loading characters…</div>}

      {!isLoading && characters.length === 0 && (
        <div className="card p-12 text-center border-dashed">
          <Users className="w-10 h-10 text-arc-dim mx-auto mb-3" />
          <p className="text-arc-text font-medium">No characters yet</p>
          <p className="text-arc-muted text-sm mt-1 mb-4">Add your first character to start tracking.</p>
          <button onClick={() => setShowCreate(true)} className="btn-primary mx-auto">
            <UserPlus className="w-4 h-4" /> Create Character
          </button>
        </div>
      )}

      {characters.length > 0 && (
        <div className="space-y-4">
          {groups.map(({ parent, children }) => (
            <div key={parent.id} className="space-y-2">
              <CharacterRow
                char={parent}
                stats={statsById[parent.id]}
                activity={activityById[parent.id]}
                onEdit={setEditTarget}
                onDelete={setDeleteTarget}
                onStashChange={(_, field, value) => changeCounter(parent, field, value)}
                stashPending={updateChar.isPending}
              />

              {children.length > 0 && (
                <div className="ml-6 pl-4 border-l border-arc-border/40 space-y-2">
                  {children.map(child => (
                    <CharacterRow
                      key={child.id}
                      char={child}
                      stats={statsById[child.id]}
                      activity={activityById[child.id]}
                      nested
                      parentName={parent.name}
                      onEdit={setEditTarget}
                      onDelete={setDeleteTarget}
                      onStashChange={(_, field, value) => changeCounter(child, field, value)}
                      stashPending={updateChar.isPending}
                    />
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Add Character">
        <CharacterForm
          allCharacters={characters}
          onSubmit={async (payload) => { await createChar.mutateAsync(payload); setShowCreate(false); }}
          onCancel={() => setShowCreate(false)}
          loading={createChar.isPending}
        />
      </Modal>

      <Modal open={!!editTarget} onClose={() => setEditTarget(null)} title="Edit Character">
        {editTarget && (
          <CharacterForm
            initial={editTarget}
            allCharacters={characters}
            onSubmit={async (payload) => { await updateChar.mutateAsync({ id: editTarget.id, ...payload }); setEditTarget(null); }}
            onCancel={() => setEditTarget(null)}
            loading={updateChar.isPending}
          />
        )}
      </Modal>

      <Modal open={!!deleteTarget} onClose={() => setDeleteTarget(null)} title="Delete Character" width="max-w-sm">
        {deleteTarget && (
          <div>
            <div className="flex items-start gap-3 mb-4 p-3 rounded-lg bg-arc-danger/10 border border-arc-danger/30">
              <AlertTriangle className="w-5 h-5 text-arc-danger shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-arc-text">
                  Delete <span style={{ color: deleteTarget.color }}>{deleteTarget.name}</span>?
                </p>
                <p className="text-xs text-arc-muted mt-1">
                  All tracking data (blueprints and ARC parts) for this character will be permanently removed. This cannot be undone.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button className="btn-ghost" onClick={() => setDeleteTarget(null)}>Cancel</button>
              <button
                className="btn bg-arc-danger/80 text-white hover:bg-arc-danger"
                disabled={deleteChar.isPending}
                onClick={async () => { await deleteChar.mutateAsync(deleteTarget.id); setDeleteTarget(null); }}
              >
                {deleteChar.isPending ? 'Deleting…' : 'Yes, Delete'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
