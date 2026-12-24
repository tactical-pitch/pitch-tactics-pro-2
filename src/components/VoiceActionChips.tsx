import React, { useState } from 'react';
import { Trash2, Undo2, X } from 'lucide-react';
import {
  createAction,
  type DefenceBehavior,
  type RuckZone,
  type RugbyAction,
  type RugbyActionType,
  type VoiceParsedPlay,
} from '../shared/rugbyVoiceParser';

interface VoiceActionChipsProps {
  play: VoiceParsedPlay;
  canUndo: boolean;
  editFeedback: string | null;
  onUpdatePlay: (next: VoiceParsedPlay, summary: string) => void;
  onRunVoiceEdit: (command: string) => boolean;
  onUndo: () => void;
}

const CHIP_TONE: Partial<Record<RugbyActionType, string>> = {
  set_piece: 'bg-[#0F172A] text-white border-[#0F172A]',
  set_flat: 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]',
  set_deep: 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]',
  def_hold: 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]',
  def_drift: 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]',
  def_rush: 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]',
  ruck: 'bg-[#FEFCE8] text-[#854D0E] border-[#FDE047]',
  clean_ruck: 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]',
  box_kick: 'bg-[#F5F3FF] text-[#5B21B6] border-[#DDD6FE]',
  grubber: 'bg-[#F5F3FF] text-[#5B21B6] border-[#DDD6FE]',
  cross_kick: 'bg-[#F5F3FF] text-[#5B21B6] border-[#DDD6FE]',
  chip_kick: 'bg-[#F5F3FF] text-[#5B21B6] border-[#DDD6FE]',
};

const SWAP_TYPE_OPTIONS: Array<{ type: RugbyActionType; label: string }> = [
  { type: 'unders_line', label: 'Unders' },
  { type: 'overs_line', label: 'Overs' },
  { type: 'dummy_behind_back', label: 'Dummy Behind' },
  { type: 'screen_skip_pass', label: 'Screen / Skip' },
  { type: 'switch', label: 'Switch' },
  { type: 'loop_wrap', label: 'Loop / Wrap' },
  { type: 'tip_on', label: 'Tip-on' },
  { type: 'pop_pass', label: 'Pop Pass' },
  { type: 'crash_carry', label: 'Crash Carry' },
  { type: 'flat_and_wide', label: 'Flat & Wide' },
];

export const VoiceActionChips: React.FC<VoiceActionChipsProps> = ({
  play,
  canUndo,
  editFeedback,
  onUpdatePlay,
  onRunVoiceEdit,
  onUndo,
}) => {
  const [selected, setSelected] = useState<{ phaseIdx: number; actionId: string } | null>(null);
  const [editCommand, setEditCommand] = useState('');

  if (play.phases.length === 0) return null;

  const updateAction = (
    phaseIdx: number,
    actionId: string,
    patch: Partial<RugbyAction>,
    summary: string,
  ) => {
    const next: VoiceParsedPlay = JSON.parse(JSON.stringify(play));
    const phase = next.phases[phaseIdx];
    if (!phase) return;
    phase.actions = phase.actions.map((a) => {
      if (a.id !== actionId) return a;
      const merged = { ...a, ...patch };
      return createAction(a.id, merged);
    });
    onUpdatePlay(next, summary);
  };

  const deleteAction = (phaseIdx: number, actionId: string) => {
    const next: VoiceParsedPlay = JSON.parse(JSON.stringify(play));
    const phase = next.phases[phaseIdx];
    if (!phase) return;
    const removed = phase.actions.find((a) => a.id === actionId);
    phase.actions = phase.actions.filter((a) => a.id !== actionId);
    setSelected(null);
    onUpdatePlay(next, removed ? `Removed "${removed.label}".` : 'Removed action.');
  };

  const handleEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = editCommand.trim();
    if (!trimmed) return;
    if (onRunVoiceEdit(trimmed)) {
      setEditCommand('');
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-[#475569]">
          Structured Play Chips ({play.phases.length} Phase{play.phases.length === 1 ? '' : 's'})
        </span>
        {canUndo && (
          <button
            type="button"
            onClick={onUndo}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] text-[10.5px] font-semibold text-[#334155] cursor-pointer"
          >
            <Undo2 className="w-3 h-3" />
            <span>Undo</span>
          </button>
        )}
      </div>

      {play.corrections.length > 0 && (
        <div className="px-2.5 py-1.5 rounded-lg bg-[#F0F9FF] border border-[#BAE6FD] text-[10.5px] text-[#0C4A6E]">
          <span className="font-semibold">Voice cleaned:</span> {play.corrections.join(' · ')}
        </div>
      )}

      {editFeedback && (
        <div className="px-2.5 py-1.5 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] text-[10.5px] font-medium text-[#065F46]">
          {editFeedback}
        </div>
      )}

      <div className="flex flex-col gap-2 max-h-56 overflow-y-auto pr-0.5">
        {play.phases.map((phase, pIdx) => {
          const activeChip =
            selected?.phaseIdx === pIdx
              ? phase.actions.find((a) => a.id === selected.actionId) ?? null
              : null;

          return (
            <div
              key={`vp-phase-${phase.phaseNumber}`}
              className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-2 flex flex-col gap-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-[10.5px]">
                <span className="font-display font-bold text-[#0F172A]">
                  Phase {phase.phaseNumber}
                </span>
                <span className="text-[#64748B] truncate">
                  {phase.inheritsFromPhase
                    ? `From Phase ${phase.inheritsFromPhase} ruck (${phase.startRuck.blindsideResolved} blind)`
                    : `Start: ${phase.startRuck.zone}`}
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {phase.actions.map((action) => {
                  const isSel =
                    selected?.phaseIdx === pIdx && selected?.actionId === action.id;
                  const tone =
                    CHIP_TONE[action.type] ??
                    'bg-[#EBF4FE] text-[#1E3A5F] border-[#BFDBFE]';
                  return (
                    <button
                      key={action.id}
                      type="button"
                      title={action.detail}
                      onClick={() =>
                        setSelected(isSel ? null : { phaseIdx: pIdx, actionId: action.id })
                      }
                      className={`px-2 py-1 rounded-lg border text-[11px] font-semibold leading-none cursor-pointer transition-all ${tone} ${
                        isSel ? 'ring-2 ring-[#1A6FC4] ring-offset-1' : 'hover:brightness-95'
                      }`}
                    >
                      {action.label}
                    </button>
                  );
                })}
              </div>

              {activeChip && (
                <div className="mt-1 p-2 rounded-lg bg-white border border-[#BFDBFE] flex flex-col gap-1.5 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#0F172A] truncate">{activeChip.label}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => deleteAction(pIdx, activeChip.id)}
                        className="p-1 rounded hover:bg-[#FEF2F2] text-[#DC2626] cursor-pointer"
                        title="Remove chip"
                        aria-label="Remove chip"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelected(null)}
                        className="p-1 rounded hover:bg-[#F1F5F9] text-[#64748B] cursor-pointer"
                        aria-label="Close chip editor"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-[10px] text-[#64748B] leading-snug">{activeChip.detail}</p>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {typeof activeChip.from === 'number' && (
                      <label className="inline-flex items-center gap-1 text-[10.5px] text-[#475569]">
                        From
                        <input
                          type="number"
                          min={1}
                          max={15}
                          value={activeChip.from}
                          onChange={(e) => {
                            const val = Math.max(1, Math.min(15, Number(e.target.value) || 1));
                            updateAction(pIdx, activeChip.id, { from: val }, `Updated passer to #${val}.`);
                          }}
                          className="w-11 h-6 px-1 rounded border border-[#CBD5E1] text-center font-mono-tabular text-[11px]"
                        />
                      </label>
                    )}
                    {typeof activeChip.to === 'number' && (
                      <label className="inline-flex items-center gap-1 text-[10.5px] text-[#475569]">
                        To
                        <input
                          type="number"
                          min={1}
                          max={15}
                          value={activeChip.to}
                          onChange={(e) => {
                            const val = Math.max(1, Math.min(15, Number(e.target.value) || 1));
                            updateAction(pIdx, activeChip.id, { to: val }, `Updated receiver to #${val}.`);
                          }}
                          className="w-11 h-6 px-1 rounded border border-[#CBD5E1] text-center font-mono-tabular text-[11px]"
                        />
                      </label>
                    )}
                    {activeChip.type === 'ruck' && (
                      <select
                        value={activeChip.ruckZone ?? 'midfield'}
                        onChange={(e) => {
                          const z = e.target.value as RuckZone;
                          updateAction(pIdx, activeChip.id, { ruckZone: z }, `Ruck zone → ${z}.`);
                        }}
                        className="h-6 px-1.5 rounded border border-[#CBD5E1] text-[10.5px] bg-[#F8FAFC]"
                      >
                        <option value="midfield">Midfield</option>
                        <option value="blindside">Blindside</option>
                        <option value="openside">Openside</option>
                        <option value="22m">22m</option>
                      </select>
                    )}
                    {(activeChip.type === 'def_hold' ||
                      activeChip.type === 'def_drift' ||
                      activeChip.type === 'def_rush') && (
                      <select
                        value={activeChip.type}
                        onChange={(e) => {
                          const d = e.target.value as DefenceBehavior;
                          updateAction(pIdx, activeChip.id, { type: d }, `Defence → ${d.replace('def_', '')}.`);
                        }}
                        className="h-6 px-1.5 rounded border border-[#CBD5E1] text-[10.5px] bg-[#F8FAFC]"
                      >
                        <option value="def_hold">Hold</option>
                        <option value="def_drift">Drift</option>
                        <option value="def_rush">Rush / Blitz</option>
                      </select>
                    )}
                    {(activeChip.type === 'set_flat' || activeChip.type === 'set_deep') && (
                      <button
                        type="button"
                        onClick={() => {
                          const nextType = activeChip.type === 'set_flat' ? 'set_deep' : 'set_flat';
                          updateAction(
                            pIdx,
                            activeChip.id,
                            { type: nextType },
                            `Backline → ${nextType === 'set_deep' ? 'Deep' : 'Flat'}.`,
                          );
                        }}
                        className="h-6 px-2 rounded border border-[#CBD5E1] bg-[#F8FAFC] hover:bg-[#EBF4FE] text-[10.5px] font-semibold cursor-pointer"
                      >
                        Switch to {activeChip.type === 'set_flat' ? 'Deep' : 'Flat'}
                      </button>
                    )}
                    {SWAP_TYPE_OPTIONS.some((o) => o.type === activeChip.type) && (
                      <select
                        value={activeChip.type}
                        onChange={(e) => {
                          const nextType = e.target.value as RugbyActionType;
                          updateAction(pIdx, activeChip.id, { type: nextType }, `Move → ${nextType}.`);
                        }}
                        className="h-6 px-1.5 rounded border border-[#CBD5E1] text-[10.5px] bg-[#F8FAFC]"
                      >
                        {SWAP_TYPE_OPTIONS.map((opt) => (
                          <option key={opt.type} value={opt.type}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Live quick-edit command box */}
      <form onSubmit={handleEditSubmit} className="flex items-center gap-1.5">
        <input
          type="text"
          value={editCommand}
          onChange={(e) => setEditCommand(e.target.value)}
          placeholder='Quick edit: "change 12 to 13", "make defenders rush"...'
          aria-label="Quick voice or text edit command"
          className="flex-1 h-8 px-2.5 rounded-lg bg-white border border-[#CBD5E1] focus:border-[#1A6FC4] focus:outline-none text-[11px] text-[#0F172A] placeholder:text-[#94A3B8]"
        />
        <button
          type="submit"
          className="h-8 px-2.5 rounded-lg bg-[#EBF4FE] hover:bg-[#DBEAFE] border border-[#62A9F1] text-[11px] font-semibold text-[#1558B0] cursor-pointer shrink-0"
        >
          Edit
        </button>
      </form>
    </div>
  );
};
