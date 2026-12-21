import React, { useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Cast,
  CircleDot,
  Eraser,
  Hand,
  MicOff,
  Pause,
  PenTool,
  Play,
  RotateCcw,
  Square,
  Undo2,
  Video,
  X,
} from 'lucide-react';
import { LINEOUT_NUMBERS } from '../shared/formations';
import type {
  ClientMessage,
  DrawingColor,
  FieldZone,
  FormationType,
  LineoutSize,
  RoomStatePayload,
} from '../shared/types';
import { PitchCanvas, type PitchInteractionMode } from './PitchCanvas';
import { PlaysDrawer } from './PlaysDrawer';

interface CoachDrawerProps {
  roomState: RoomStatePayload;
  selfClientId: string | null;
  send: (msg: ClientMessage) => void;
  onOpenCast?: () => void;
  castingActive?: boolean;
  onClose: () => void;
}

type CoachPhase = 'scrum' | 'lineout' | 'kickoff' | 'dropout_22' | 'dropout_goalline';

const PHASES: Array<{ value: CoachPhase; label: string }> = [
  { value: 'scrum', label: '1. Scrum' },
  { value: 'lineout', label: '2. Lineout' },
  { value: 'kickoff', label: '3. Kick-off' },
  { value: 'dropout_22', label: '4. 22m Dropout' },
  { value: 'dropout_goalline', label: '5. Goal Line Dropout' },
];

const ZONES: Array<{ value: FieldZone; label: string }> = [
  { value: 'own5', label: 'Own 5m' },
  { value: 'own22', label: 'Own 22m' },
  { value: 'own10', label: 'Own 10m' },
  { value: 'halfway', label: '50m' },
  { value: 'opp10', label: 'Opp 10m' },
  { value: 'opp22', label: 'Opp 22m' },
  { value: 'opp5', label: 'Opp 5m' },
];

const LINEOUT_SIZES: LineoutSize[] = [3, 4, 5, 6, 7];

const DRAW_COLORS: Array<{ color: DrawingColor; label: string }> = [
  { color: '#FACC15', label: 'Yellow' },
  { color: '#62A9F1', label: 'Light Blue' },
  { color: '#EF4444', label: 'Red' },
  { color: '#FFFFFF', label: 'White' },
];

function getPhaseFromFormation(formation: FormationType): CoachPhase {
  if (formation === 'scrum_left' || formation === 'scrum_center' || formation === 'scrum_right') {
    return 'scrum';
  }
  if (formation === 'lineout_left' || formation === 'lineout_right') {
    return 'lineout';
  }
  if (formation === 'dropout_22') return 'dropout_22';
  if (formation === 'dropout_goalline') return 'dropout_goalline';
  return 'kickoff';
}

export const CoachDrawer: React.FC<CoachDrawerProps> = ({
  roomState,
  selfClientId,
  send,
  onOpenCast,
  castingActive = false,
  onClose,
}) => {
  const [tool, setTool] = useState<'drag' | 'arrow' | 'pen'>('drag');
  const [drawColor, setDrawColor] = useState<DrawingColor>('#FACC15');
  const [activeTab, setActiveTab] = useState<'presets' | 'board' | 'squad'>('presets');
  const [playsDrawerOpen, setPlaysDrawerOpen] = useState(false);

  const currentPhase = getPhaseFromFormation(roomState.config.formation);
  const isScrum = currentPhase === 'scrum';
  const isLineout = currentPhase === 'lineout';
  const showZoneSelector = isScrum || isLineout || currentPhase === 'kickoff';

  const pitchMode: PitchInteractionMode =
    tool === 'drag' ? 'coach_drag' : tool === 'arrow' ? 'coach_arrow' : 'coach_pen';

  const isPaused = roomState.mode === 'PAUSED';
  const isReplay = roomState.mode === 'REPLAY';

  const selectPhase = (phase: CoachPhase) => {
    if (phase === 'scrum') {
      const nextFormation: FormationType =
        roomState.config.formation === 'scrum_left' ||
        roomState.config.formation === 'scrum_right' ||
        roomState.config.formation === 'scrum_center'
          ? roomState.config.formation
          : 'scrum_center';
      send({ type: 'coach:update_config', config: { formation: nextFormation } });
    } else if (phase === 'lineout') {
      const nextFormation: FormationType =
        roomState.config.formation === 'lineout_right' ? 'lineout_right' : 'lineout_left';
      send({ type: 'coach:update_config', config: { formation: nextFormation } });
    } else if (phase === 'kickoff') {
      send({
        type: 'coach:update_config',
        config: { formation: 'kickoff', zone: 'halfway' },
      });
    } else if (phase === 'dropout_22') {
      send({
        type: 'coach:update_config',
        config: { formation: 'dropout_22', zone: 'own22' },
      });
    } else {
      send({
        type: 'coach:update_config',
        config: { formation: 'dropout_goalline', zone: 'own5' },
      });
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#F8FAFC] flex flex-col text-[#0F172A] overflow-hidden">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-2 px-3 sm:px-4 py-2 bg-white border-b border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] shrink-0 overflow-x-auto">
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="w-7 h-7 rounded-lg bg-[#181818] flex items-center justify-center p-0.5 shrink-0">
            <img
              src="/assets/aistudio/coach_neps_logo_51f620c7.png"
              alt="Pitch Tactics Pro"
              className="w-full h-full rounded object-contain"
            />
          </div>
          <span className="font-display font-bold text-sm text-[#0F172A] whitespace-nowrap hidden sm:inline">
            Coach Tools
          </span>
          <div className="flex items-center gap-0.5 p-1 rounded-xl bg-[#F1F5F9] border border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setActiveTab('presets')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                activeTab === 'presets'
                  ? 'bg-white text-[#1558B0] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              Phase & Presets
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('board')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                activeTab === 'board'
                  ? 'bg-white text-[#1558B0] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              Pitch & Draw
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('squad')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                activeTab === 'squad'
                  ? 'bg-white text-[#1558B0] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              Squad Setup
            </button>
          </div>
        </div>

        {/* Quick Global Coach Actions */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => send({ type: 'coach:set_paused', paused: !isPaused })}
            className={`h-9 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 border transition-colors whitespace-nowrap cursor-pointer ${
              isPaused
                ? 'bg-[#FACC15] text-[#0D0D0D] border-[#EAB308]'
                : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC]'
            }`}
          >
            {isPaused ? (
              <Play className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Pause className="w-3.5 h-3.5" />
            )}
            {isPaused ? 'Resume' : 'Pause'}
          </button>

          <button
            type="button"
            onClick={() => send({ type: 'coach:set_mute_all', muteAll: !roomState.muteAll })}
            className={`h-9 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 border transition-colors whitespace-nowrap cursor-pointer ${
              roomState.muteAll
                ? 'bg-[#DC2626] hover:bg-[#B91C1C] text-white border-[#DC2626]'
                : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC]'
            }`}
          >
            <MicOff className="w-3.5 h-3.5" />
            {roomState.muteAll ? 'Muted All' : 'Mute All'}
          </button>

          <button
            type="button"
            onClick={() => setPlaysDrawerOpen(true)}
            title="Open saved tactical plays and sequences"
            className="h-9 px-3 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC] text-xs font-bold text-[#0F172A] flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <BookOpen className="w-3.5 h-3.5 text-[#1A6FC4]" />
            <span>Plays</span>
          </button>

          {onOpenCast && (
            <button
              type="button"
              onClick={onOpenCast}
              title="Cast pitch to TV or second screen"
              className={`h-9 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 border transition-colors whitespace-nowrap cursor-pointer ${
                castingActive
                  ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1]'
                  : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC]'
              }`}
            >
              <Cast className="w-3.5 h-3.5" />
              <span>{castingActive ? 'Casting' : 'Cast TV'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="h-9 px-3 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
          >
            <X className="w-4 h-4 text-[#475569]" />
            Gamepad
          </button>
        </div>
      </div>

      {/* Tab 1: Phase & Presets */}
      {activeTab === 'presets' && (
        <div className="flex-1 overflow-y-auto p-3 sm:p-5">
          <div className="max-w-4xl mx-auto flex flex-col gap-3.5">
            {/* Phase Selector */}
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h3 className="font-display font-bold text-sm text-[#0F172A]">Phase</h3>
                <button
                  type="button"
                  onClick={() => send({ type: 'coach:reset_formation' })}
                  className="px-3 py-1.5 rounded-lg bg-[#62A9F1] hover:bg-[#4B97E8] text-[#0D0D0D] text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Snap / Reset Formation
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {PHASES.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => selectPhase(p.value)}
                    className={`h-11 px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                      currentPhase === p.value
                        ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1] font-bold shadow-xs'
                        : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Side Selector */}
            {(isScrum || isLineout) && (
              <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <h3 className="font-display font-bold text-sm text-[#0F172A] mb-3">
                  {isScrum ? 'Scrum Field Side' : 'Lineout Touchline Side'}
                </h3>
                <div className={`grid gap-2 ${isScrum ? 'grid-cols-3' : 'grid-cols-2'}`}>
                  <button
                    type="button"
                    onClick={() =>
                      send({
                        type: 'coach:update_config',
                        config: {
                          formation: isScrum ? 'scrum_left' : 'lineout_left',
                        },
                      })
                    }
                    className={`h-10 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                      roomState.config.formation === 'scrum_left' ||
                      roomState.config.formation === 'lineout_left'
                        ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1] font-bold'
                        : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    {isScrum ? 'Left Side (15m)' : 'Left Side Touchline'}
                  </button>

                  {isScrum && (
                    <button
                      type="button"
                      onClick={() =>
                        send({
                          type: 'coach:update_config',
                          config: { formation: 'scrum_center' },
                        })
                      }
                      className={`h-10 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                        roomState.config.formation === 'scrum_center'
                          ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1] font-bold'
                          : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      Center Field
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      send({
                        type: 'coach:update_config',
                        config: {
                          formation: isScrum ? 'scrum_right' : 'lineout_right',
                        },
                      })
                    }
                    className={`h-10 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                      roomState.config.formation === 'scrum_right' ||
                      roomState.config.formation === 'lineout_right'
                        ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1] font-bold'
                        : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    {isScrum ? 'Right Side (15m)' : 'Right Side Touchline'}
                  </button>
                </div>
              </div>
            )}

            {/* Field Line / Zone Selector */}
            {showZoneSelector && (
              <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <h3 className="font-display font-bold text-sm text-[#0F172A] mb-3">
                  Field Line Position
                </h3>
                <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
                  {ZONES.map((z) => (
                    <button
                      key={z.value}
                      type="button"
                      onClick={() =>
                        send({ type: 'coach:update_config', config: { zone: z.value } })
                      }
                      className={`h-10 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                        roomState.config.zone === z.value
                          ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1] font-bold'
                          : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      {z.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Lineout Size & Involved Players */}
            {isLineout && (
              <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h3 className="font-display font-bold text-sm text-[#0F172A]">Lineout Numbers</h3>
                  <span className="text-xs text-[#475569]">
                    Thrower #2 · Receiver #9 · Active jumpers:{' '}
                    <span className="font-mono-tabular font-bold text-[#1A6FC4]">
                      {LINEOUT_NUMBERS[roomState.config.lineoutSize].join(', ')}
                    </span>
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                  {LINEOUT_SIZES.map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() =>
                        send({ type: 'coach:update_config', config: { lineoutSize: sz } })
                      }
                      className={`py-2.5 px-2.5 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                        roomState.config.lineoutSize === sz
                          ? 'bg-[#EBF4FE] text-[#1558B0] border-[#62A9F1]'
                          : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <span className="font-mono-tabular text-xs font-bold">{sz}-Man</span>
                      <span
                        className={`font-mono-tabular text-[11px] ${
                          roomState.config.lineoutSize === sz ? 'text-[#1558B0]' : 'text-[#64748B]'
                        }`}
                      >
                        ({LINEOUT_NUMBERS[sz].join(',')})
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 2: Pitch & Draw */}
      {activeTab === 'board' && (
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3 p-3 sm:p-4 overflow-y-auto">
          <div className="flex-1 min-h-0 flex items-center justify-center">
            <div className="w-full max-w-4xl aspect-video rounded-2xl overflow-hidden border border-[#CBD5E1] shadow-lg bg-[#0B3D20]">
              <PitchCanvas
                roomState={roomState}
                selfClientId={selfClientId}
                interactionMode={pitchMode}
                drawColor={drawColor}
                onCoachDragEntity={(entityType, id, x, y) =>
                  send({ type: 'coach:drag_entity', entityType, id, x, y })
                }
                onCoachAddDrawing={(drawing) => send({ type: 'coach:add_drawing', drawing })}
              />
            </div>
          </div>

          <div className="w-full lg:w-64 shrink-0 flex flex-col gap-3 bg-white border border-[#E2E8F0] rounded-2xl p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div>
              <div className="text-[11px] font-semibold text-[#475569] mb-2">
                Telestrator & Position
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => setTool('drag')}
                  className={`h-10 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 border transition-colors cursor-pointer ${
                    tool === 'drag'
                      ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1] font-bold'
                      : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1]'
                  }`}
                >
                  <Hand className="w-3.5 h-3.5" />
                  Drag
                </button>
                <button
                  type="button"
                  onClick={() => setTool('arrow')}
                  className={`h-10 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 border transition-colors cursor-pointer ${
                    tool === 'arrow'
                      ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1] font-bold'
                      : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1]'
                  }`}
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  Arrow
                </button>
                <button
                  type="button"
                  onClick={() => setTool('pen')}
                  className={`h-10 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 border transition-colors cursor-pointer ${
                    tool === 'pen'
                      ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1] font-bold'
                      : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1]'
                  }`}
                >
                  <PenTool className="w-3.5 h-3.5" />
                  Pen
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {DRAW_COLORS.map((c) => (
                  <button
                    key={c.color}
                    type="button"
                    title={c.label}
                    onClick={() => setDrawColor(c.color)}
                    className={`w-7 h-7 rounded-full border-2 transition-transform cursor-pointer ${
                      drawColor === c.color
                        ? 'border-[#0F172A] ring-2 ring-[#62A9F1] scale-110'
                        : 'border-[#CBD5E1]'
                    }`}
                    style={{ backgroundColor: c.color }}
                  />
                ))}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => send({ type: 'coach:undo_drawing' })}
                  disabled={roomState.drawings.length === 0}
                  title="Undo last drawing"
                  className="h-8 px-2.5 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] disabled:opacity-40 text-xs font-semibold text-[#0F172A] flex items-center gap-1 cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => send({ type: 'coach:clear_drawings' })}
                  disabled={roomState.drawings.length === 0}
                  title="Clear all drawings"
                  className="h-8 px-2.5 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] disabled:opacity-40 text-xs font-semibold text-[#0F172A] flex items-center gap-1 cursor-pointer"
                >
                  <Eraser className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* 30Hz Record & Replay Controls */}
            <div className="border-t border-[#E2E8F0] pt-3 flex flex-col gap-2">
              <div className="flex items-center justify-between text-[11px] font-medium text-[#475569]">
                <span>30Hz Record & Replay</span>
                <span className="font-mono-tabular font-semibold text-[#0F172A]">
                  {(roomState.recordFrameCount / 30).toFixed(1)}s
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {!roomState.recording ? (
                  <button
                    type="button"
                    onClick={() => send({ type: 'coach:record_start' })}
                    className="h-9 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#EF4444] hover:bg-[#FEF2F2] text-xs font-semibold text-[#0F172A] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <CircleDot className="w-3.5 h-3.5 text-[#DC2626]" />
                    Record
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => send({ type: 'coach:record_stop' })}
                    className="h-9 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-xs font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    Stop Rec
                  </button>
                )}

                {!isReplay ? (
                  <button
                    type="button"
                    disabled={roomState.recordFrameCount === 0}
                    onClick={() => send({ type: 'coach:replay_enter' })}
                    className="h-9 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] disabled:opacity-40 text-xs font-semibold text-[#0F172A] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Video className="w-3.5 h-3.5 text-[#1A6FC4]" />
                    Replay
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => send({ type: 'coach:replay_exit' })}
                    className="h-9 rounded-lg bg-[#62A9F1] hover:bg-[#4B97E8] text-xs font-bold text-[#0D0D0D] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    Exit Replay
                  </button>
                )}
              </div>

              {isReplay && roomState.recordFrameCount > 0 && (
                <div className="flex flex-col gap-1.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        send({
                          type: 'coach:replay_toggle_play',
                          playing: !roomState.replayPlaying,
                        })
                      }
                      className="h-8 px-2.5 rounded-lg bg-[#62A9F1] text-[#0D0D0D] text-xs font-bold flex items-center gap-1 cursor-pointer"
                    >
                      {roomState.replayPlaying ? (
                        <>
                          <Pause className="w-3 h-3" /> Pause
                        </>
                      ) : (
                        <>
                          <Play className="w-3 h-3 fill-current" /> Play
                        </>
                      )}
                    </button>
                    <span className="font-mono-tabular text-[11px] text-[#475569]">
                      {(roomState.replayIndex / 30).toFixed(1)}s /{' '}
                      {(roomState.recordFrameCount / 30).toFixed(1)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, roomState.recordFrameCount - 1)}
                    value={roomState.replayIndex}
                    onChange={(e) =>
                      send({ type: 'coach:replay_scrub', index: Number(e.target.value) })
                    }
                    className="w-full accent-[#1A6FC4]"
                  />
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => send({ type: 'coach:reset_formation' })}
              className="mt-auto h-9 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#1A6FC4]" />
              Reset Formation
            </button>
          </div>
        </div>
      )}

      {/* Tab 3: Squad Setup */}
      {activeTab === 'squad' && (
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="max-w-2xl mx-auto bg-white border border-[#E2E8F0] rounded-2xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col gap-4">
            <h3 className="font-display font-bold text-sm text-[#0F172A]">Squad Configuration</h3>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => send({ type: 'coach:update_config', config: { twoTeams: true } })}
                className={`h-10 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                  roomState.config.twoTeams
                    ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1] font-bold'
                    : 'bg-white text-[#475569] border-[#CBD5E1] hover:border-[#62A9F1]'
                }`}
              >
                2 Teams (Blue vs Red)
              </button>
              <button
                type="button"
                onClick={() => send({ type: 'coach:update_config', config: { twoTeams: false } })}
                className={`h-10 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                  !roomState.config.twoTeams
                    ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1] font-bold'
                    : 'bg-white text-[#475569] border-[#CBD5E1] hover:border-[#62A9F1]'
                }`}
              >
                1 Team Only (Blue)
              </button>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs text-[#475569] mb-2">
                <span>Players per Team</span>
                <span className="font-mono-tabular font-bold text-[#0F172A]">
                  {roomState.config.playersPerTeam}v
                  {roomState.config.twoTeams ? roomState.config.playersPerTeam : 0}
                </span>
              </div>
              <div className="flex items-center gap-2 mb-3">
                {[7, 10, 15].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() =>
                      send({ type: 'coach:update_config', config: { playersPerTeam: preset } })
                    }
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                      roomState.config.playersPerTeam === preset
                        ? 'bg-[#EBF4FE] text-[#1558B0] border-[#62A9F1]'
                        : 'bg-white text-[#475569] border-[#CBD5E1] hover:border-[#62A9F1]'
                    }`}
                  >
                    {preset === 15 ? '15s Full XV' : `${preset}s`}
                  </button>
                ))}
              </div>
              <input
                type="range"
                min={1}
                max={15}
                value={roomState.config.playersPerTeam}
                onChange={(e) =>
                  send({
                    type: 'coach:update_config',
                    config: { playersPerTeam: Number(e.target.value) },
                  })
                }
                className="w-full accent-[#1A6FC4]"
              />
            </div>
          </div>
        </div>
      )}

      {playsDrawerOpen && (
        <PlaysDrawer
          roomState={roomState}
          selfClientId={selfClientId}
          role="coach"
          send={send}
          onClose={() => setPlaysDrawerOpen(false)}
        />
      )}
    </div>
  );
};
