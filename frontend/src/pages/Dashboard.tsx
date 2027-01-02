import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Users, BookOpen, ChevronRight, Trophy, Cpu, Crosshair, SprayCan, Zap, House } from 'lucide-react';
import { useSummary, useCharacters, useWorkshopStations, useAllWorkshopProgress } from '../hooks/useApi';
import { useActiveCharacter } from '../hooks/useActiveCharacter';
import WhatsNext from '../components/WhatsNext';
import type { WorkshopStation, WorkshopStationProgressMap } from '../types';

function ProgressBar({ value, max, color = 'rgb(var(--arc-accent))' }: { value: number; max: number; color?: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="h-1.5 bg-arc-border rounded-full overflow-hidden">
      <div className="h-full rounded-full transition-all duration-500" style={{ width: `${pct}%`, backgroundColor: color }} />
    </div>
  );
}

function LabelPills({ label }: { label: string | null }) {
  if (!label) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {label.split(',').map(l => l.trim()).filter(Boolean).map(l => (
        <span key={l} className="badge bg-arc-border/60 text-arc-muted text-xs">{l}</span>
      ))}
    </div>
  );
}

/** Workstation levels built, overall and per station. */
function WorkstationProgress({ stations, levels, color }: {
  stations: WorkshopStation[]; levels: WorkshopStationProgressMap; color: string;
}) {
  const rows = stations.map(st => {
    const max = Math.max(0, ...st.levels.map(l => l.level));
    return { id: st.id, name: st.name, max, level: Math.min(levels[st.id] ?? 0, max) };
  });
  const built = rows.reduce((sum, r) => sum + r.level, 0);
  const total = rows.reduce((sum, r) => sum + r.max, 0);

  return (
    <div>
      <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
        <span className="text-arc-muted group-hover:underline">Workstations</span>
        <span className="text-arc-dim tabular-nums">{built} / {total} levels</span>
      </div>
      <ProgressBar value={built} max={total} color={color} />
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs mt-2">
        {rows.map(r => (
          <span key={r.id} className={`flex justify-between gap-2 ${r.level === r.max ? 'text-arc-learned' : r.level > 0 ? 'text-arc-muted' : 'text-arc-dim'}`}>
            <span className="truncate">{r.name}</span>
            <span className="shrink-0 tabular-nums">{r.level}/{r.max}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export default function Dashboard() {
  const navigate = useNavigate();
  const { activeCharId, setActiveCharId } = useActiveCharacter();
  const summary    = useSummary();
  const characters = useCharacters();
  const { data: stations = [] } = useWorkshopStations();
  const { data: workshopLevels } = useAllWorkshopProgress();
  const hasCharacters = (characters.data?.length ?? 0) > 0;

  // Loadout totals ride along on the summary payload, so the Dashboard still
  // makes a single call.
  const chars = summary.data?.characters;
  const totalGuns = chars?.reduce((s, c) => s + c.total_guns, 0);
  const totalBuilds = chars?.reduce((s, c) => s + c.config_count, 0) ?? 0;
  const totalLoadoutValue = chars?.reduce((s, c) => s + c.loadout_value, 0) ?? 0;
  const totalStencilsLearned = chars?.reduce((s, c) => s + c.stencils_learned, 0) ?? 0;
  const totalStencilExtras = chars?.reduce((s, c) => s + c.stencil_extras, 0) ?? 0;
  const totalBlueprintExtras = chars?.reduce((s, c) => s + c.total_extras, 0) ?? 0;
  const totalAmplification = chars?.reduce((s, c) => s + c.total_amplification, 0);
  const totalAmpModules = chars?.reduce((s, c) => s + c.amplification_modules, 0) ?? 0;
  const totalAmpValue = chars?.reduce((s, c) => s + c.amplification_value, 0) ?? 0;

  const maxOutpost = summary.data?.maxOutpostLevel ?? 0;
  const outposts = chars?.filter(c => c.outpost_level > 0);

  return (
    <div className="p-4 sm:p-8 max-w-5xl mx-auto">
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-arc-text mb-1">Dashboard</h1>
        <p className="text-arc-muted text-sm">Track blueprints, stencils, ARC parts, amplification, Outposts and gun builds across all your characters.</p>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <StatCard
          icon={<BookOpen className="w-5 h-5 text-arc-accent" />}
          label="Blueprints"
          value={summary.data?.totalBlueprints ?? '—'}
          sub={totalBlueprintExtras
            ? `in-game · ${totalBlueprintExtras} extra${totalBlueprintExtras === 1 ? '' : 's'} held`
            : 'in-game blueprints'}
        />
        <StatCard
          icon={<SprayCan className="w-5 h-5 text-fuchsia-400" />}
          label="Stencils"
          value={summary.data?.totalStencils ?? '—'}
          sub={totalStencilsLearned || totalStencilExtras
            ? `${totalStencilsLearned} learned · ${totalStencilExtras} extra${totalStencilExtras === 1 ? '' : 's'}`
            : 'in-game stencils'}
        />
        <StatCard icon={<Users    className="w-5 h-5 text-purple-400" />} label="Characters"      value={summary.data?.totalCharacters ?? '—'} sub="tracked characters" />
        <StatCard icon={<Cpu      className="w-5 h-5 text-purple-400" />} label="ARC Parts"        value={summary.data?.characters.reduce((s, c) => s + c.total_arc_parts, 0) ?? '—'} sub="collected across all characters" />
        <StatCard
          icon={<Zap className="w-5 h-5 text-amber-400" />}
          label="Amplification"
          value={totalAmplification ?? '—'}
          sub={totalAmplification
            ? `${totalAmpModules} module${totalAmpModules === 1 ? '' : 's'} · ${totalAmpValue.toLocaleString()} value`
            : 'modules and materials held'}
        />
        <StatCard
          icon={<House className="w-5 h-5 text-teal-400" />}
          label="Outposts"
          value={outposts?.length ?? '—'}
          sub={outposts?.length ? (
            <>
              unlocked
              {outposts.map(c => (
                <span key={c.id} className="flex justify-between gap-2">
                  <span className="truncate font-medium" style={{ color: c.color }}>{c.name}</span>
                  <span className="shrink-0">level {c.outpost_level}/{maxOutpost}</span>
                </span>
              ))}
            </>
          ) : 'none unlocked yet'}
        />
        <StatCard
          icon={<Crosshair className="w-5 h-5 text-sky-400" />}
          label="Guns"
          value={totalGuns ?? '—'}
          sub={totalBuilds ? `${totalBuilds} build${totalBuilds === 1 ? '' : 's'} · ${totalLoadoutValue.toLocaleString()} value` : 'no builds yet'}
        />
      </div>

      {/* Empty state */}
      {!hasCharacters && (
        <div className="card p-8 mb-8 border-dashed text-center">
          <Trophy className="w-8 h-8 text-arc-accent mx-auto mb-3" />
          <p className="text-arc-text font-medium mb-1">No characters yet</p>
          <p className="text-arc-muted text-sm mb-4">Create your first character to start tracking.</p>
          <button onClick={() => navigate('/characters')} className="btn-primary mx-auto">
            <Users className="w-4 h-4" /> Create Character
          </button>
        </div>
      )}

      {/* Character progress */}
      {(summary.data?.characters.length ?? 0) > 0 && (
        <div className="mb-8">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-arc-text">Character Progress</h2>
            <button onClick={() => navigate('/blueprints')} className="btn-ghost text-xs">
              Track blueprints <ChevronRight className="w-3 h-3" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {summary.data!.characters.map(char => {
              const pct = char.total_blueprints > 0
                ? Math.round((char.learned_count / char.total_blueprints) * 100) : 0;

              const open = (to: string, area: string) => ({
                to,
                title: `Open ${area} for ${char.name}`,
                onClick: () => setActiveCharId(char.id),
              });

              return (
                <div
                  key={char.id}
                  className={`card p-4 ${char.id === activeCharId ? 'ring-1 ring-arc-accent/40' : ''}`}
                >
                  <div className="flex items-start gap-3 mb-2">
                    <div className="w-3 h-3 rounded-full shrink-0 mt-1" style={{ backgroundColor: char.color }} />
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <Link {...open('/characters', 'Characters')} className="text-sm font-medium text-arc-text truncate hover:underline">{char.name}</Link>
                        <Link {...open('/blueprints', 'Blueprints')} className="text-sm font-bold text-arc-text shrink-0 hover:underline">{pct}%</Link>
                      </div>
                      <LabelPills label={char.label} />
                    </div>
                  </div>

                  {/* Same target as the percentage, so keyboards and screen readers skip it. */}
                  <Link {...open('/blueprints', 'Blueprints')} className="block py-1" tabIndex={-1} aria-hidden="true">
                    <ProgressBar value={char.learned_count} max={char.total_blueprints} color={char.color} />
                  </Link>

                  <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs text-arc-dim mt-1">
                    <span>
                      <Link {...open('/blueprints', 'Blueprints')} className="hover:underline">{char.learned_count} / {char.total_blueprints} learned</Link>
                      {char.total_stencils > 0 && (
                        <>
                          {' · '}
                          <Link {...open('/stencils', `Stencils (${char.stencil_extras} spare)`)} className="text-fuchsia-400 hover:underline">
                            {char.stencils_learned} / {char.total_stencils} stencils
                          </Link>
                        </>
                      )}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <Link {...open('/outpost', 'Outpost')} className={`hover:underline ${char.outpost_level > 0 ? 'text-teal-400' : ''}`}>
                        {char.outpost_level > 0 ? `Outpost ${char.outpost_level}/${maxOutpost}` : 'Outpost locked'}
                      </Link>
                      {char.total_extras > 0 && (
                        <Link {...open('/blueprints', 'Blueprints')} className="text-arc-extra hover:underline">{char.total_extras} extras</Link>
                      )}
                      {char.total_arc_parts > 0 && (
                        <Link {...open('/arc-parts', 'ARC Parts')} className="text-purple-400 hover:underline">{char.total_arc_parts} ARC parts</Link>
                      )}
                      {char.total_amplification > 0 && (
                        <Link
                          {...open('/amplification', `Amplification (${char.amplification_modules} module${char.amplification_modules === 1 ? '' : 's'} · ${char.amplification_value.toLocaleString()} value)`)}
                          className="text-amber-400 hover:underline"
                        >
                          {char.total_amplification} amp
                        </Link>
                      )}
                      {char.total_guns > 0 && (
                        <Link
                          {...open('/loadouts', `Loadouts (${char.config_count} build${char.config_count === 1 ? '' : 's'} · ${char.loadout_value.toLocaleString()} value)`)}
                          className="text-sky-400 hover:underline"
                        >
                          {char.total_guns} gun{char.total_guns === 1 ? '' : 's'}
                        </Link>
                      )}
                    </div>
                  </div>

                  {workshopLevels && stations.length > 0 && (
                    <Link {...open('/workshop', 'Workshop')} className="group block mt-3 pt-3 border-t border-arc-border/60">
                      <WorkstationProgress stations={stations} levels={workshopLevels[char.id] ?? {}} color={char.color} />
                    </Link>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <WhatsNext />
    </div>
  );
}

function StatCard({ icon, label, value, sub }: { icon: ReactNode; label: string; value: number | string; sub: ReactNode }) {
  return (
    <div className="card p-4">
      <div className="flex items-center gap-3 mb-2">
        <div className="w-9 h-9 rounded-lg bg-arc-hover flex items-center justify-center">{icon}</div>
        <span className="text-sm text-arc-muted">{label}</span>
      </div>
      <p className="text-3xl font-bold text-arc-text">{value}</p>
      <div className="text-xs text-arc-dim mt-0.5">{sub}</div>
    </div>
  );
}
