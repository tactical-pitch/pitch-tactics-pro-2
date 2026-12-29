import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  Download,
  Edit3,
  Hand,
  Link2,
  Mic,
  Pause,
  Play,
  Plus,
  Radio,
  Redo2,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { renderRugbyPitchFrame } from '../lib/pitchRenderer';
import { loadLocalCustomPlays, saveLocalCustomPlays } from '../lib/playStorage';
import { exportPlayToVideo } from '../lib/videoExporter';
import { generateFormationPositions, LINEOUT_NUMBERS } from '../shared/formations';
import {
  applyManualPhaseInstructions,
  type ParsedClauseFeedback,
} from '../shared/phaseInstructionParser';
import {
  applyVoiceEditCommand,
  compileVoicePlayToSteps,
  parseRugbyVoicePlay,
  type VoiceParsedPlay,
} from '../shared/rugbyVoiceParser';
import {
  buildDronePlayTimeline,
  buildFreeSpatialTimeline,
  evaluateDroneTimelineAtTime,
  type DroneDefenceMode,
  type TimedSpatialEvent,
  type TimedSpatialEventType,
} from '../shared/playEngine';
import {
  formatDynamicRole,
  formatDynamicRoleShort,
  type AttackStructure,
} from '../shared/rugbySpatialEngine';
import {
  DESIGNER_MEMORY_BANK,
  getPitchLocationContext,
} from '../shared/pitchMemoryBank';
import type { RuckTempoMode } from '../shared/rugbyPhysics';
import {
  clampPitchX,
  clampPitchY,
  DEFAULT_TRANSFER_PEAK_Z,
  evaluatePlayAtTime,
  FORMATION_LABELS,
  getCategoryFromFormation,
  getTotalPlayDuration,
  TRANSFER_LABELS,
  ZONE_LABELS,
} from '../shared/plays';
import type {
  BallTransferKind,
  DrawingColor,
  FieldZone,
  FormationType,
  LineoutSize,
  PlayStep,
  PlayStepBall,
  PlayStepPlayer,
  RoomConfig,
  TacticalPlay,
} from '../shared/types';
import { MiniPlayPreview } from './MiniPlayPreview';
import { PlayConfirmDialog } from './PlayConfirmDialog';
import { PlaySequenceModal } from './PlaySequenceModal';
import { VoiceActionChips } from './VoiceActionChips';

interface PlayDesignerModalProps {
  initialPlay?: TacticalPlay | null;
  onLoadToPitch?: (play: TacticalPlay, autoPlay: boolean) => void;
  onSaved?: (play: TacticalPlay) => void;
  onClose: () => void;
}

type DesignerView = 'setup' | 'design' | 'saved';
type PrimaryPhase = 'scrum' | 'lineout' | 'restart' | 'open_play';

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: BrowserSpeechRecognitionResult;
  };
}

interface BrowserSpeechRecognitionErrorEvent {
  error: string;
  message?: string;
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionCtor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}
type RestartVariant = 'kickoff' | 'dropout_22' | 'dropout_goalline';
type FieldSide = 'left' | 'middle' | 'right';

const LINEOUT_POOL = [1, 3, 4, 5, 6, 7, 8] as const;
const LINEOUT_SIZES: LineoutSize[] = [3, 4, 5, 6, 7];

const ZONES: Array<{ value: FieldZone; label: string }> = [
  { value: 'own5', label: 'Own 5m' },
  { value: 'own22', label: 'Own 22m' },
  { value: 'own10', label: 'Own 10m' },
  { value: 'halfway', label: '50m' },
  { value: 'opp10', label: 'Opp 10m' },
  { value: 'opp22', label: 'Opp 22m' },
  { value: 'opp5', label: 'Opp 5m' },
];

const POSITION_NAMES: Record<number, string> = {
  1: 'Loosehead Prop',
  2: 'Hooker',
  3: 'Tighthead Prop',
  4: 'Lock',
  5: 'Lock',
  6: 'Blindside Flanker',
  7: 'Openside Flanker',
  8: 'Number 8',
  9: 'Scrum-half',
  10: 'Fly-half',
  11: 'Left Wing',
  12: 'Inside Centre',
  13: 'Outside Centre',
  14: 'Right Wing',
  15: 'Fullback',
};

const TRANSFER_OPTIONS: BallTransferKind[] = ['pass', 'throw', 'kick', 'carry', 'ruck_recycle'];
const DRAW_COLORS: DrawingColor[] = ['#FACC15', '#62A9F1', '#FFFFFF'];

const DESIGNER_TOUR_KEY = 'cn_designer_tour_dismissed';

interface DesignerSnapshot {
  phases: PhaseDraft[];
  voiceParsedPlay: VoiceParsedPlay | null;
  startingStep: PlayStep;
}

const STARTER_TEMPLATES: Array<{
  id: string;
  label: string;
  phase: PrimaryPhase;
  zone: FieldZone;
  side: FieldSide;
  text: string;
}> = [
  {
    id: 'scrum-unders',
    label: 'Scrum Unders Strike',
    phase: 'scrum',
    zone: 'halfway',
    side: 'middle',
    text: 'Scrum in the middle, defenders drifting. 9 plays 10. 10 hits 12 running an unders line off 10, sets up a ruck in midfield with 6 and 8 cleaning.',
  },
  {
    id: 'blindside-3phase',
    label: '3-Phase Blindside Strike',
    phase: 'scrum',
    zone: 'opp22',
    side: 'left',
    text: 'Scrum on the left, defenders drift. 9 plays 10. 10 plays 12 short line and sets up a ruck in midfield with 6 and 8 cleaning. 4, 5 and 3 come around the corner, 5 carries into a ruck on the right. 10, 13 and 15 sweep blind, 9 passes behind his back to 10, 10 plays 15 wide on the blindside.',
  },
  {
    id: 'exit-22m',
    label: '22m Quick Exit',
    phase: 'lineout',
    zone: 'own22',
    side: 'right',
    text: 'Lineout inside own 22m, defenders blitz. 9 hits 6 on a crash ball with 7 and 4 cleaning to set a ruck. 9 box kicks deep down the right touchline.',
  },
];

const QUICK_MOVE_CHIPS: Array<{ label: string; snippet: string }> = [
  { label: '+ 9→10', snippet: '9 plays 10.' },
  { label: '+ Unders', snippet: '10 hits 12 on an unders line.' },
  { label: '+ Overs', snippet: '10 hits 13 on an overs line.' },
  { label: '+ Switch', snippet: '12 switches with 13.' },
  { label: '+ Dummy Behind', snippet: '10 passes behind 12 to 15.' },
  { label: '+ Screen Pass', snippet: '10 throws a screen pass to 15.' },
  { label: '+ Around Corner', snippet: '4, 5 and 3 come around the corner.' },
  { label: '+ Ruck', snippet: 'Sets up a ruck with 6 and 8 cleaning.' },
  { label: '+ Box Kick', snippet: '9 box kicks downfield.' },
  { label: '+ Sweep Blind', snippet: '10, 13 and 15 sweep blind.' },
];

const RUGBY_SUGGESTION_ENTRIES: Array<{ misheard: RegExp; canonical: string }> = [
  { misheard: /\bbox\s*cake\b/gi, canonical: 'box kick' },
  { misheard: /\bgraber\b|\bgrabber\b/gi, canonical: 'grubber' },
  { misheard: /\bscrum\s*off\b|\bscrum\s*halfs?\b/gi, canonical: 'scrumhalf' },
  { misheard: /\bunderz\b|\bunder\s+lines?\b/gi, canonical: 'unders line' },
  { misheard: /\boverz\b|\bover\s+lines?\b/gi, canonical: 'overs line' },
  { misheard: /\bwrap\s+rap\b|\braps?\b/gi, canonical: 'wrap' },
  { misheard: /\bwreck\b|\brawk\b|\brugs?\b/gi, canonical: 'ruck' },
  { misheard: /\bblits\b|\bblitzes\b/gi, canonical: 'blitz' },
  { misheard: /\bdrifft\b/gi, canonical: 'drift' },
  { misheard: /\bswich\b|\bswitches\b/gi, canonical: 'switch' },
  { misheard: /\bscisors\b/gi, canonical: 'scissors' },
  { misheard: /\btipon\b/gi, canonical: 'tip on' },
  { misheard: /\bpoppass\b/gi, canonical: 'pop pass' },
  { misheard: /\bdumy\b/gi, canonical: 'dummy' },
  { misheard: /\bscreenpass\b/gi, canonical: 'screen pass' },
  { misheard: /\bcrosskick\b/gi, canonical: 'cross kick' },
  { misheard: /\bfly\s*halfs?\b/gi, canonical: 'flyhalf' },
  { misheard: /\bmid\s+feild\b|\bmidfeild\b/gi, canonical: 'midfield' },
];

const CANONICAL_RUGBY_WORDS = [
  'unders',
  'overs',
  'switch',
  'scissors',
  'screen',
  'dummy',
  'drift',
  'blitz',
  'grubber',
  'ruck',
  'blindside',
  'openside',
  'sweep',
  'corner',
  'crash',
  'clean',
  'scrum',
  'lineout',
  'midfield',
];

function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

function findRugbySuggestions(text: string): Array<{ wrong: string; suggestion: string }> {
  if (!text.trim()) return [];
  const found: Array<{ wrong: string; suggestion: string }> = [];
  const seen = new Set<string>();

  for (const entry of RUGBY_SUGGESTION_ENTRIES) {
    entry.misheard.lastIndex = 0;
    const match = entry.misheard.exec(text);
    if (match && match[0].toLowerCase() !== entry.canonical.toLowerCase()) {
      const key = match[0].toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        found.push({ wrong: match[0], suggestion: entry.canonical });
      }
    }
  }

  const tokens = text.match(/\b[a-zA-Z]{4,}\b/g) ?? [];
  for (const tok of tokens) {
    const low = tok.toLowerCase();
    if (seen.has(low) || CANONICAL_RUGBY_WORDS.includes(low)) continue;
    for (const target of CANONICAL_RUGBY_WORDS) {
      if (Math.abs(low.length - target.length) > 1) continue;
      if (low[0] !== target[0]) continue;
      const dist = editDistance(low, target);
      if (dist === 1) {
        seen.add(low);
        found.push({ wrong: tok, suggestion: target });
        break;
      }
    }
    if (found.length >= 3) break;
  }

  return found.slice(0, 3);
}

/**
 * Merges newly parsed voice phases into an existing multi-phase VoiceParsedPlay
 * so parsing/speaking on Phase 2+ keeps earlier phases intact and always appends
 * or replaces strictly at targetPhaseIdx in chronological order.
 */
function mergeParsedVoicePhase(
  existing: VoiceParsedPlay | null,
  incoming: VoiceParsedPlay,
  targetPhaseIdx: number,
): VoiceParsedPlay {
  if (!existing || existing.phases.length === 0 || targetPhaseIdx === 0) {
    return incoming;
  }
  const merged = [...existing.phases];
  const insertAt = Math.min(targetPhaseIdx, merged.length);
  if (incoming.phases.length === 1) {
    merged[insertAt] = incoming.phases[0];
  } else {
    merged.splice(insertAt, 1, ...incoming.phases);
  }
  const renumbered = merged.map((p, idx) => ({
    ...p,
    phaseNumber: idx + 1,
    inheritsFromPhase: idx === 0 ? null : idx,
  }));
  const lastPhase = renumbered[renumbered.length - 1];
  const lastAction = lastPhase?.actions[lastPhase.actions.length - 1];
  return {
    ...existing,
    rawTranscript: [existing.rawTranscript, incoming.rawTranscript].filter(Boolean).join(' '),
    normalizedTranscript: [existing.normalizedTranscript, incoming.normalizedTranscript]
      .filter(Boolean)
      .join(' '),
    corrections: Array.from(new Set([...existing.corrections, ...incoming.corrections])),
    warnings: Array.from(new Set([...existing.warnings, ...incoming.warnings])),
    phases: renumbered,
    activeBallCarrier: lastAction?.to ?? incoming.activeBallCarrier ?? existing.activeBallCarrier,
  };
}

interface PhaseDraft {
  id: string;
  mode: 'text' | 'voice' | 'players';
  description: string;
  playerInstructions: Record<string, string>;
  steps: PlayStep[];
  lastSummary?: string;
  lastWarning?: string | null;
  lastClauses?: ParsedClauseFeedback[];
  lastVoiceCorrections?: string[];
}

function createEmptyPhase(index: number): PhaseDraft {
  return {
    id: `phase-draft-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 5)}`,
    mode: 'text',
    description: '',
    playerInstructions: {},
    steps: [],
    lastSummary: '',
    lastWarning: null,
    lastClauses: [],
    lastVoiceCorrections: [],
  };
}

function cleanPlayerNotes(notes: Record<string, string>): Record<string, string> | undefined {
  const cleaned: Record<string, string> = {};
  for (const [key, val] of Object.entries(notes)) {
    const trimmed = val.trim();
    if (trimmed.length > 0) {
      cleaned[key] = trimmed.slice(0, 200);
    }
  }
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

function buildManualStepLabel(
  phaseNumber: number,
  description: string,
  playerInstructions: Record<string, string>,
): string {
  const trimmed = description.trim().replace(/\s+/g, ' ');
  if (trimmed.length > 0) {
    return trimmed.length > 64 ? `${trimmed.slice(0, 61)}…` : trimmed;
  }
  const activePlayers = Object.entries(playerInstructions)
    .filter(([, v]) => v.trim().length > 0)
    .map(([k]) => `#${k}`);
  if (activePlayers.length > 0) {
    const summary = activePlayers.slice(0, 5).join(', ');
    return `Phase ${phaseNumber}: ${summary}${activePlayers.length > 5 ? '…' : ''}`;
  }
  return `Phase ${phaseNumber}`;
}

function deriveFormation(
  phase: PrimaryPhase,
  restartVariant: RestartVariant,
  side: FieldSide,
): FormationType {
  if (phase === 'scrum') {
    return side === 'left' ? 'scrum_left' : side === 'right' ? 'scrum_right' : 'scrum_center';
  }
  if (phase === 'lineout') {
    return side === 'right' ? 'lineout_right' : 'lineout_left';
  }
  if (phase === 'open_play') {
    return side === 'left'
      ? 'open_play_left'
      : side === 'right'
        ? 'open_play_right'
        : 'open_play_center';
  }
  return restartVariant;
}

function decomposeFormation(formation: FormationType): {
  phase: PrimaryPhase;
  restartVariant: RestartVariant;
  side: FieldSide;
} {
  if (formation === 'scrum_left') return { phase: 'scrum', restartVariant: 'kickoff', side: 'left' };
  if (formation === 'scrum_right') return { phase: 'scrum', restartVariant: 'kickoff', side: 'right' };
  if (formation === 'scrum_center') return { phase: 'scrum', restartVariant: 'kickoff', side: 'middle' };
  if (formation === 'lineout_left') return { phase: 'lineout', restartVariant: 'kickoff', side: 'left' };
  if (formation === 'lineout_right') return { phase: 'lineout', restartVariant: 'kickoff', side: 'right' };
  if (formation === 'open_play_left') return { phase: 'open_play', restartVariant: 'kickoff', side: 'left' };
  if (formation === 'open_play_right') return { phase: 'open_play', restartVariant: 'kickoff', side: 'right' };
  if (formation === 'open_play_center') return { phase: 'open_play', restartVariant: 'kickoff', side: 'middle' };
  if (formation === 'dropout_22') return { phase: 'restart', restartVariant: 'dropout_22', side: 'middle' };
  if (formation === 'dropout_goalline') {
    return { phase: 'restart', restartVariant: 'dropout_goalline', side: 'middle' };
  }
  return { phase: 'restart', restartVariant: 'kickoff', side: 'middle' };
}

function buildStartingStep(config: RoomConfig): PlayStep {
  const gen = generateFormationPositions({ ...config, twoTeams: false, playersPerTeam: 15 });
  const homePlayers: PlayStepPlayer[] = gen.players
    .filter((p) => p.team === 'home')
    .map((p) => ({
      id: p.id,
      team: 'home',
      jersey: p.jersey,
      x: clampPitchX(p.x),
      y: clampPitchY(p.y),
    }));
  const ball: PlayStepBall = {
    x: clampPitchX(gen.ballX),
    y: clampPitchY(gen.ballY),
    carrierId: gen.ballCarrierId && gen.ballCarrierId.startsWith('home-') ? gen.ballCarrierId : null,
  };
  return {
    id: `start-${Date.now()}`,
    label: `${FORMATION_LABELS[config.formation]} · ${ZONE_LABELS[config.zone]}`,
    durationSec: 1.0,
    players: homePlayers,
    ball,
    ballTransfer: null,
    drawings: [],
  };
}

function formatPlayerTag(id: string | null): string {
  if (!id) return 'Ruck';
  const jersey = id.split('-')[1];
  return `#${jersey}`;
}

export const PlayDesignerModal: React.FC<PlayDesignerModalProps> = ({
  initialPlay = null,
  onLoadToPitch,
  onSaved,
  onClose,
}) => {
  const initialSetup = initialPlay
    ? decomposeFormation(initialPlay.anchorConfig.formation)
    : { phase: 'lineout' as PrimaryPhase, restartVariant: 'kickoff' as RestartVariant, side: 'left' as FieldSide };

  const [view, setView] = useState<DesignerView>(initialPlay ? 'design' : 'setup');
  const [customPlays, setCustomPlays] = useState<TacticalPlay[]>(() => loadLocalCustomPlays());

  // Steps 1-4 setup state
  const [phase, setPhase] = useState<PrimaryPhase>(initialSetup.phase);
  const [restartVariant, setRestartVariant] = useState<RestartVariant>(initialSetup.restartVariant);
  const [fieldSide, setFieldSide] = useState<FieldSide>(initialSetup.side);
  const [zone, setZone] = useState<FieldZone>(initialPlay?.anchorConfig.zone ?? 'opp22');
  const [lineoutSize, setLineoutSize] = useState<LineoutSize>(
    initialPlay?.anchorConfig.lineoutSize ?? 5,
  );
  const [lineoutOrder, setLineoutOrder] = useState<number[]>(() => {
    const custom = initialPlay?.anchorConfig.customLineoutNumbers;
    if (custom && custom.length > 0) return custom;
    return [...LINEOUT_NUMBERS[initialPlay?.anchorConfig.lineoutSize ?? 5]];
  });

  // Designer canvas & phases state (always 15 Home attacking players, NO defence)
  const [editingPlayId, setEditingPlayId] = useState<string | null>(initialPlay?.id ?? null);
  const [playName, setPlayName] = useState(initialPlay?.name ?? '');
  const [playNotes, setPlayNotes] = useState(initialPlay?.notes ?? '');
  const [startingStep, setStartingStep] = useState<PlayStep>(() => {
    if (initialPlay && initialPlay.steps[0]) {
      const s0 = initialPlay.steps[0];
      const homeOnly = s0.players.filter((p) => p.team === 'home');
      return {
        ...s0,
        players: homeOnly.length === 15 ? homeOnly.map((p) => ({ ...p })) : buildStartingStep({ ...initialPlay.anchorConfig, twoTeams: false, playersPerTeam: 15 }).players,
        ball: {
          ...s0.ball,
          carrierId: s0.ball.carrierId?.startsWith('home-') ? s0.ball.carrierId : null,
        },
        drawings: s0.drawings.map((d) =>
          d.kind === 'stroke' ? { ...d, points: d.points.map((pt) => ({ ...pt })) } : { ...d },
        ),
      };
    }
    return buildStartingStep({
      twoTeams: false,
      playersPerTeam: 15,
      formation: 'lineout_left',
      zone: 'opp22',
      lineoutSize: 5,
      customLineoutNumbers: [...LINEOUT_NUMBERS[5]],
    });
  });

  const [phases, setPhases] = useState<PhaseDraft[]>(() => {
    if (initialPlay && initialPlay.steps.length > 1) {
      const rest = initialPlay.steps.slice(1).map((s, idx) => {
        const homeOnly = s.players.filter((p) => p.team === 'home');
        return {
          id: `loaded-phase-${idx}-${s.id}`,
          mode: (s.playerNotes && Object.keys(s.playerNotes).length > 0 && !s.notes
            ? 'players'
            : 'text') as 'text' | 'voice' | 'players',
          description: s.notes ?? s.label,
          playerInstructions: s.playerNotes ? { ...s.playerNotes } : {},
          steps: [
            {
              ...s,
              players: homeOnly.length > 0 ? homeOnly.map((p) => ({ ...p })) : [],
              ball: {
                ...s.ball,
                carrierId: s.ball.carrierId?.startsWith('home-') ? s.ball.carrierId : null,
              },
              ballTransfer: s.ballTransfer ? { ...s.ballTransfer } : null,
              drawings: s.drawings.map((d) =>
                d.kind === 'stroke'
                  ? { ...d, points: d.points.map((pt) => ({ ...pt })) }
                  : { ...d },
              ),
            },
          ],
        };
      });
      return rest;
    }
    return [createEmptyPhase(1)];
  });

  const [activePhaseIdx, setActivePhaseIdx] = useState(0);
  const [activeFlatStepIdx, setActiveFlatStepIdx] = useState(0);
  const [tool, setTool] = useState<'drag' | 'link' | 'arrow'>('drag');
  const [transferKind, setTransferKind] = useState<BallTransferKind>('pass');
  const [drawColor, setDrawColor] = useState<DrawingColor>('#FACC15');
  const [pendingFromId, setPendingFromId] = useState<string | null>(null);

  // Playback & UI feedback
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [playTime, setPlayTime] = useState(0);
  const [droneDefence, setDroneDefence] = useState<DroneDefenceMode>('drift');
  const [attackStructure, setAttackStructure] = useState<AttackStructure>('1-3-3-1');
  const [spatialSimEnabled, setSpatialSimEnabled] = useState(false);
  const [loggedSpatialEvents, setLoggedSpatialEvents] = useState<TimedSpatialEvent[]>([]);
  const [ruckTempo, setRuckTempo] = useState<RuckTempoMode>('normal');
  const [showTrails, setShowTrails] = useState(true);
  const [phaseFilter, setPhaseFilter] = useState<'all' | number>('all');
  const [spotlightJersey, setSpotlightJersey] = useState<number | null>(null);
  const [showMemoryBank, setShowMemoryBank] = useState(false);
  const [showAdvancedTools, setShowAdvancedTools] = useState(false);
  const [showTour, setShowTour] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(DESIGNER_TOUR_KEY) !== '1';
    } catch {
      return false;
    }
  });
  const [designerHistory, setDesignerHistory] = useState<DesignerSnapshot[]>([]);
  const [designerFuture, setDesignerFuture] = useState<DesignerSnapshot[]>([]);
  const [genError, setGenError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportPct, setExportPct] = useState(0);
  const [reviewModalPlay, setReviewModalPlay] = useState<TacticalPlay | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TacticalPlay | null>(null);

  // Voice instruction (built-in browser speech recognition) state
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const [autoBuildAfterVoice, setAutoBuildAfterVoice] = useState(false);
  const [voiceAppendMode, setVoiceAppendMode] = useState(false);
  const [voiceParsedPlay, setVoiceParsedPlay] = useState<VoiceParsedPlay | null>(null);
  const [voiceHistory, setVoiceHistory] = useState<VoiceParsedPlay[]>([]);
  const [voiceEditFeedback, setVoiceEditFeedback] = useState<string | null>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const designCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ kind: 'player' | 'ball'; id?: string } | null>(null);
  const arrowDraftRef = useRef<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const voiceTimerRef = useRef<number | null>(null);
  const voiceTargetPhaseIdxRef = useRef<number>(0);
  const originalTranscriptRef = useRef<string>('');
  const baseTranscriptRef = useRef<string>('');
  const latestFullTextRef = useRef<string>('');
  const cancelSpeechRef = useRef<boolean>(false);
  const hadSpeechErrorRef = useRef<boolean>(false);
  const manualStopRef = useRef<boolean>(false);
  const phasesRef = useRef<PhaseDraft[]>(phases);
  const autoBuildRef = useRef<boolean>(autoBuildAfterVoice);
  const voiceAppendRef = useRef<boolean>(voiceAppendMode);
  const voiceParsedRef = useRef<VoiceParsedPlay | null>(voiceParsedPlay);
  const voiceHistoryRef = useRef<VoiceParsedPlay[]>(voiceHistory);
  const designerHistoryRef = useRef<DesignerSnapshot[]>(designerHistory);
  const designerFutureRef = useRef<DesignerSnapshot[]>(designerFuture);
  const startingStepRef = useRef<PlayStep>(startingStep);

  useEffect(() => {
    voiceParsedRef.current = voiceParsedPlay;
  }, [voiceParsedPlay]);
  useEffect(() => {
    voiceHistoryRef.current = voiceHistory;
  }, [voiceHistory]);
  useEffect(() => {
    designerHistoryRef.current = designerHistory;
  }, [designerHistory]);
  useEffect(() => {
    designerFutureRef.current = designerFuture;
  }, [designerFuture]);
  useEffect(() => {
    startingStepRef.current = startingStep;
  }, [startingStep]);

  useEffect(() => {
    phasesRef.current = phases;
  }, [phases]);
  useEffect(() => {
    autoBuildRef.current = autoBuildAfterVoice;
  }, [autoBuildAfterVoice]);
  useEffect(() => {
    voiceAppendRef.current = voiceAppendMode;
  }, [voiceAppendMode]);

  const activeFormation = useMemo(
    () => deriveFormation(phase, restartVariant, fieldSide),
    [phase, restartVariant, fieldSide],
  );

  const effectiveZone: FieldZone = useMemo(() => {
    if (phase === 'restart' && restartVariant === 'dropout_22') return 'own22';
    if (phase === 'restart' && restartVariant === 'dropout_goalline') return 'own5';
    return zone;
  }, [phase, restartVariant, zone]);

  const effectiveConfig: RoomConfig = useMemo(
    () => ({
      twoTeams: false,
      playersPerTeam: 15,
      formation: activeFormation,
      zone: effectiveZone,
      lineoutSize,
      ...(phase === 'lineout' && lineoutOrder.length > 0
        ? { customLineoutNumbers: lineoutOrder }
        : {}),
    }),
    [activeFormation, effectiveZone, lineoutSize, phase, lineoutOrder],
  );

  const setupPreviewStep = useMemo(
    () => buildStartingStep(effectiveConfig),
    [effectiveConfig],
  );

  // Flat timeline: [startingStep, ...phase1.steps, ...phase2.steps, ...]
  const flatSteps = useMemo(() => {
    const out: PlayStep[] = [startingStep];
    for (const ph of phases) {
      for (const st of ph.steps) {
        out.push(st);
      }
    }
    return out;
  }, [startingStep, phases]);

  const droneTimeline = useMemo(() => {
    if (voiceParsedPlay && voiceParsedPlay.phases.length > 0) {
      return buildDronePlayTimeline(voiceParsedPlay, startingStep, {
        ruckTempo,
        defenceMode: droneDefence,
        attackStructure,
        loggedEvents: loggedSpatialEvents,
      });
    }
    if (spatialSimEnabled) {
      return buildFreeSpatialTimeline(startingStep, {
        ruckTempo,
        defenceMode: droneDefence,
        attackStructure,
        loggedEvents: loggedSpatialEvents,
      });
    }
    return null;
  }, [
    voiceParsedPlay,
    spatialSimEnabled,
    startingStep,
    ruckTempo,
    droneDefence,
    attackStructure,
    loggedSpatialEvents,
  ]);

  const activePhaseWindow = useMemo(() => {
    if (!droneTimeline || phaseFilter === 'all') return null;
    return droneTimeline.phases.find((ph) => ph.phaseNumber === phaseFilter) ?? null;
  }, [droneTimeline, phaseFilter]);

  const totalDuration = useMemo(() => {
    if (droneTimeline) return droneTimeline.totalDurationSec;
    return getTotalPlayDuration(flatSteps);
  }, [droneTimeline, flatSteps]);

  const currentPlay: TacticalPlay = useMemo(() => {
    const now = new Date().toISOString();
    const defaultTitle = `${FORMATION_LABELS[effectiveConfig.formation]} (${ZONE_LABELS[effectiveConfig.zone]})`;
    return {
      id: editingPlayId ?? `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: playName.trim() || defaultTitle,
      category: getCategoryFromFormation(effectiveConfig.formation),
      notes: playNotes.trim(),
      source: 'custom',
      createdAt: now,
      updatedAt: now,
      anchorConfig: effectiveConfig,
      steps: flatSteps,
    };
  }, [editingPlayId, playName, playNotes, effectiveConfig, flatSteps]);

  const activePhase = phases[activePhaseIdx] ?? phases[0];

  const notify = (text: string, durationMs = 2800) => {
    setStatusNotice(text);
    window.setTimeout(() => {
      setStatusNotice((curr) => (curr === text ? null : curr));
    }, durationMs);
  };

  const pushDesignerHistory = () => {
    const snap: DesignerSnapshot = {
      phases: phasesRef.current,
      voiceParsedPlay: voiceParsedRef.current,
      startingStep: startingStepRef.current,
    };
    setDesignerHistory((prev) => [...prev.slice(-19), snap]);
    setDesignerFuture([]);
  };

  const handleDesignerUndo = () => {
    const prev = designerHistoryRef.current;
    if (prev.length === 0) return;
    const last = prev[prev.length - 1];
    const currentSnap: DesignerSnapshot = {
      phases: phasesRef.current,
      voiceParsedPlay: voiceParsedRef.current,
      startingStep: startingStepRef.current,
    };
    setDesignerHistory(prev.slice(0, -1));
    setDesignerFuture((fut) => [...fut.slice(-19), currentSnap]);
    setPhases(last.phases);
    setVoiceParsedPlay(last.voiceParsedPlay);
    setStartingStep(last.startingStep);
    setIsPlaying(false);
    setPlayTime(0);
    notify('Undid last change');
  };

  const handleDesignerRedo = () => {
    const fut = designerFutureRef.current;
    if (fut.length === 0) return;
    const next = fut[fut.length - 1];
    const currentSnap: DesignerSnapshot = {
      phases: phasesRef.current,
      voiceParsedPlay: voiceParsedRef.current,
      startingStep: startingStepRef.current,
    };
    setDesignerFuture(fut.slice(0, -1));
    setDesignerHistory((hist) => [...hist.slice(-19), currentSnap]);
    setPhases(next.phases);
    setVoiceParsedPlay(next.voiceParsedPlay);
    setStartingStep(next.startingStep);
    setIsPlaying(false);
    setPlayTime(0);
    notify('Redid change');
  };

  const handleDismissTour = () => {
    setShowTour(false);
    try {
      window.localStorage.setItem(DESIGNER_TOUR_KEY, '1');
    } catch {
      // ignore storage failure
    }
  };

  // Keyboard shortcuts: Escape closes, Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z / Y redo
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !reviewModalPlay && !deleteTarget) {
        onClose();
        return;
      }
      if (view !== 'design' || reviewModalPlay || deleteTarget) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleDesignerUndo();
      } else if (
        (mod && e.key.toLowerCase() === 'z' && e.shiftKey) ||
        (mod && e.key.toLowerCase() === 'y')
      ) {
        e.preventDefault();
        handleDesignerRedo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, reviewModalPlay, deleteTarget, view]);

  // Draw Setup Preview Canvas (15 Home/Blue attacking players only)
  useEffect(() => {
    if (view !== 'setup') return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    renderRugbyPitchFrame(ctx, {
      width: targetW,
      height: targetH,
      players: setupPreviewStep.players,
      ball: { ...setupPreviewStep.ball, z: 0 },
      drawings: [],
    });
  }, [view, setupPreviewStep]);

  // Playback loop (respects selected phase window when filtering P1/P2/P3)
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastMs = performance.now();
    const minT = activePhaseWindow ? activePhaseWindow.startSec : 0;
    const maxT = activePhaseWindow ? activePhaseWindow.endSec : totalDuration;

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastMs) / 1000);
      lastMs = now;
      setPlayTime((prev) => {
        const base = prev < minT ? minT : prev;
        const next = base + dt * speed;
        if (next >= maxT) {
          setIsPlaying(false);
          return maxT;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, speed, totalDuration, activePhaseWindow]);

  const droneFrame = useMemo(() => {
    if (!droneTimeline) return null;
    return evaluateDroneTimelineAtTime(droneTimeline, playTime, {
      showTrails,
      defenceMode: droneDefence,
      spotlightJersey,
    });
  }, [droneTimeline, playTime, showTrails, droneDefence, spotlightJersey]);

  const evaluatedFrame = useMemo(() => {
    if (droneFrame) {
      return {
        stepIndex: Math.max(0, droneFrame.phaseNumber - 1),
        prevStepIndex: Math.max(0, droneFrame.phaseNumber - 2),
        localProgress: 1,
        players: droneFrame.players,
        ball: {
          x: droneFrame.ball.x,
          y: droneFrame.ball.y,
          z: droneFrame.ball.z,
          carrierId: droneFrame.ball.carrierId,
        },
        activeTransfer: null,
        label: droneFrame.label,
        drawings: flatSteps[activeFlatStepIdx]?.drawings ?? [],
        totalDurationSec: droneFrame.totalDurationSec,
      };
    }
    if (isPlaying || playTime > 0) {
      return evaluatePlayAtTime(flatSteps, playTime);
    }
    const idx = Math.max(0, Math.min(flatSteps.length - 1, activeFlatStepIdx));
    const s = flatSteps[idx];
    return {
      stepIndex: idx,
      prevStepIndex: Math.max(0, idx - 1),
      localProgress: 1,
      players: s.players,
      ball: { x: s.ball.x, y: s.ball.y, z: 0, carrierId: s.ball.carrierId },
      activeTransfer: s.ballTransfer,
      label: s.label,
      drawings: s.drawings,
      totalDurationSec: totalDuration,
    };
  }, [droneFrame, isPlaying, playTime, flatSteps, activeFlatStepIdx, totalDuration]);

  const liveBallLocation = useMemo(
    () =>
      droneFrame?.ballLocation ??
      getPitchLocationContext(evaluatedFrame.ball.x, evaluatedFrame.ball.y),
    [droneFrame, evaluatedFrame.ball.x, evaluatedFrame.ball.y],
  );

  // Draw Design Canvas
  useEffect(() => {
    if (view !== 'design') return;
    const canvas = designCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let transferPreview: {
      fromX: number;
      fromY: number;
      toX: number;
      toY: number;
      kind: BallTransferKind;
    } | null = null;

    if (!isPlaying && activeFlatStepIdx > 0 && activeFlatStepIdx < flatSteps.length) {
      const prevStep = flatSteps[activeFlatStepIdx - 1];
      const currStep = flatSteps[activeFlatStepIdx];
      const bt = currStep.ballTransfer;
      if (bt && bt.kind !== 'none') {
        const fromP = bt.fromPlayerId
          ? prevStep.players.find((p) => p.id === bt.fromPlayerId)
          : null;
        const toP = bt.toPlayerId ? currStep.players.find((p) => p.id === bt.toPlayerId) : null;
        transferPreview = {
          fromX: fromP?.x ?? prevStep.ball.x,
          fromY: fromP?.y ?? prevStep.ball.y,
          toX: toP?.x ?? currStep.ball.x,
          toY: toP?.y ?? currStep.ball.y,
          kind: bt.kind,
        };
      }
    }

    const playerMeta = droneFrame
      ? Object.fromEntries(
          droneFrame.players.map((p) => [
            p.id,
            {
              headingRad: p.headingRad,
              isSpotlight: p.isSpotlight,
              isDimmed: p.isDimmed,
              isDecoy: p.isDecoy,
              isHesitating: p.isHesitating,
              roleLabel: p.dynamicRole ? formatDynamicRoleShort(p.dynamicRole) : undefined,
              trail: p.trail,
            },
          ]),
        )
      : undefined;

    renderRugbyPitchFrame(ctx, {
      width: targetW,
      height: targetH,
      players: evaluatedFrame.players,
      ball: evaluatedFrame.ball,
      drawings: evaluatedFrame.drawings,
      pendingLinkFromId: pendingFromId,
      transferPreview: droneFrame ? null : transferPreview,
      playerMeta,
      defenders: droneFrame?.defenders,
      gainlineX: droneFrame?.gainlineX,
      spotlightCurve: droneFrame?.spotlightCurve,
      activeRuck: droneFrame?.activeRuck
        ? { x: droneFrame.activeRuck.x, y: droneFrame.activeRuck.y }
        : null,
      ballShadowOffset: droneFrame
        ? { x: droneFrame.ball.shadowOffsetX, y: droneFrame.ball.shadowOffsetY }
        : undefined,
    });
  }, [view, evaluatedFrame, droneFrame, isPlaying, activeFlatStepIdx, flatSteps, pendingFromId]);

  const handleSelectLineoutSize = (sz: LineoutSize) => {
    setLineoutSize(sz);
    setLineoutOrder((prev) => {
      if (prev.length === sz) return prev;
      if (prev.length > sz) return prev.slice(0, sz);
      // Keep coach's chosen sequence and top up with default forwards not yet picked
      const next = [...prev];
      for (const candidate of LINEOUT_NUMBERS[sz]) {
        if (next.length >= sz) break;
        if (!next.includes(candidate)) next.push(candidate);
      }
      for (const fallback of LINEOUT_POOL) {
        if (next.length >= sz) break;
        if (!next.includes(fallback)) next.push(fallback);
      }
      return next;
    });
  };

  const toggleLineoutPlayer = (jersey: number) => {
    setLineoutOrder((prev) => {
      if (prev.includes(jersey)) {
        return prev.filter((j) => j !== jersey);
      }
      if (prev.length >= lineoutSize) {
        // Replace the last slot so coach can swap quickly, or ignore? Better: show toast
        return [...prev.slice(0, lineoutSize - 1), jersey];
      }
      return [...prev, jersey];
    });
  };

  const handleConfirmCanvas = () => {
    const nextStart = buildStartingStep(effectiveConfig);
    setStartingStep(nextStart);
    setActiveFlatStepIdx(0);
    setPlayTime(0);
    setIsPlaying(false);
    setView('design');
    if (!playName.trim()) {
      setPlayName(`${FORMATION_LABELS[effectiveConfig.formation]} (${ZONE_LABELS[effectiveConfig.zone]})`);
    }
  };

  // Mutate a flat step (index 0 = startingStep, 1..N = inside phases)
  const updateFlatStep = (flatIdx: number, updater: (step: PlayStep) => PlayStep) => {
    if (flatIdx === 0) {
      setStartingStep((prev) => updater(prev));
      return;
    }
    let cursor = 1;
    setPhases((prev) =>
      prev.map((ph) => {
        const start = cursor;
        const end = cursor + ph.steps.length;
        cursor = end;
        if (flatIdx >= start && flatIdx < end) {
          const localIdx = flatIdx - start;
          return {
            ...ph,
            steps: ph.steps.map((s, i) => (i === localIdx ? updater(s) : s)),
          };
        }
        return ph;
      }),
    );
  };

  const jumpToFlatStep = (idx: number) => {
    setIsPlaying(false);
    setActiveFlatStepIdx(idx);
    setPendingFromId(null);
    if (idx <= 0 || flatSteps.length <= 1) {
      setPlayTime(0);
      return;
    }
    let t = 0;
    for (let i = 1; i <= idx; i++) {
      t += Math.max(0.4, flatSteps[i].durationSec);
    }
    setPlayTime(t);
  };

  const getPreviousStepForPhase = (phaseIdx: number): PlayStep => {
    let prev = startingStep;
    for (let i = 0; i < phaseIdx; i++) {
      const ph = phases[i];
      if (ph.steps.length > 0) {
        prev = ph.steps[ph.steps.length - 1];
      }
    }
    return prev;
  };

  const getFlatStartIdxForPhase = (phaseIdx: number): number => {
    let idx = 1;
    for (let i = 0; i < phaseIdx; i++) {
      idx += phases[i].steps.length;
    }
    return idx;
  };

  const updateActivePhase = (updater: (ph: PhaseDraft) => PhaseDraft) => {
    setPhases((prev) =>
      prev.map((ph, idx) => {
        if (idx !== activePhaseIdx) return ph;
        const next = updater(ph);
        // Keep manual label/notes synced with the live step when the phase already exists on the pitch
        if (
          next.steps.length > 0 &&
          (next.description !== ph.description || next.playerInstructions !== ph.playerInstructions)
        ) {
          const trimmedNotes = next.description.trim().slice(0, 600);
          const cleanedPlayers = cleanPlayerNotes(next.playerInstructions);
          const nextLabel = buildManualStepLabel(idx + 1, next.description, next.playerInstructions);
          const lastIdx = next.steps.length - 1;
          return {
            ...next,
            steps: next.steps.map((s, sIdx) => {
              if (sIdx !== lastIdx) return s;
              const updated: PlayStep = {
                ...s,
                label: nextLabel,
              };
              if (trimmedNotes) {
                updated.notes = trimmedNotes;
              } else {
                delete updated.notes;
              }
              if (cleanedPlayers) {
                updated.playerNotes = cleanedPlayers;
              } else {
                delete updated.playerNotes;
              }
              return updated;
            }),
          };
        }
        return next;
      }),
    );
  };

  const teardownVoiceResources = () => {
    if (voiceTimerRef.current !== null) {
      window.clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      cancelSpeechRef.current = true;
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore cleanup errors
        }
        recognitionRef.current = null;
      }
      teardownVoiceResources();
    };
  }, []);

  const handleSaveManualPhase = (descriptionOverride?: string, targetPhaseIdx?: number) => {
    const idxToSave = targetPhaseIdx ?? activePhaseIdx;
    const targetPhase = phasesRef.current[idxToSave] ?? phases[idxToSave];
    if (!targetPhase) return;
    setGenError(null);

    pushDesignerHistory();
    const effectiveDesc =
      descriptionOverride !== undefined ? descriptionOverride : targetPhase.description;
    const prevStep = getPreviousStepForPhase(idxToSave);

    setIsPlaying(false);
    // Keep manual phase order faithful: clear any global Live Sim override so Phase 1 → Phase 2 → ... renders verbatim
    if (voiceParsedRef.current) {
      setVoiceParsedPlay(null);
    }
    if (spatialSimEnabled) {
      setSpatialSimEnabled(false);
    }

    const result = applyManualPhaseInstructions({
      phaseNumber: idxToSave + 1,
      description: effectiveDesc,
      playerInstructions: targetPhase.playerInstructions,
      prevStep,
      lineoutOrder: phase === 'lineout' ? lineoutOrder : undefined,
    });

    const nextPhases = (phasesRef.current ?? phases).map((ph, idx) =>
      idx === idxToSave
        ? {
            ...ph,
            description: effectiveDesc,
            steps: result.steps,
            lastSummary: result.summary,
            lastWarning: result.warning,
            lastClauses: result.clauses,
            lastVoiceCorrections: result.voiceCorrections,
          }
        : ph,
    );
    setPhases(nextPhases);

    // Jump straight to the end of the phase we just applied (never back to t=0)
    let firstBeatFlatIdx = 1;
    for (let i = 0; i < idxToSave; i++) {
      firstBeatFlatIdx += nextPhases[i]?.steps.length ?? 0;
    }
    const targetFlatIdx = firstBeatFlatIdx + result.steps.length - 1;
    let targetTime = 0;
    let cursor = 1;
    for (const ph of nextPhases) {
      for (const st of ph.steps) {
        if (cursor <= targetFlatIdx) {
          targetTime += Math.max(0.4, st.durationSec);
        }
        cursor++;
      }
    }
    setActiveFlatStepIdx(targetFlatIdx);
    setPlayTime(targetTime);
    notify(
      result.movedJerseys.length > 0
        ? `Phase ${idxToSave + 1}: moved ${result.movedJerseys.map((j) => `#${j}`).join(', ')} (${
            result.steps.length
          } beat${result.steps.length === 1 ? '' : 's'})`
        : result.warning
          ? `Phase ${idxToSave + 1} notes saved — no player moves matched`
          : `Phase ${idxToSave + 1} added after Phase ${idxToSave} — drag players & ball to fine-tune`,
    );
  };

  const handleStartVoiceRecording = () => {
    if (isRecordingVoice) return;
    setGenError(null);

    const SpeechRecognitionCtor = getSpeechRecognitionCtor();
    if (!SpeechRecognitionCtor) {
      setGenError(
        'Built-in speech recognition is not available in this browser. Use Chrome, Edge, or Safari—or switch to Type / By Player.',
      );
      return;
    }

    const targetIdx = activePhaseIdx;
    const rawExisting = phasesRef.current[targetIdx]?.description ?? '';
    const trimmedExisting = rawExisting.trim();
    const baseText = voiceAppendRef.current && trimmedExisting ? trimmedExisting : '';

    voiceTargetPhaseIdxRef.current = targetIdx;
    originalTranscriptRef.current = rawExisting;
    baseTranscriptRef.current = baseText;
    latestFullTextRef.current = baseText;
    cancelSpeechRef.current = false;
    hadSpeechErrorRef.current = false;
    manualStopRef.current = false;

    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-US';

      // Build the full transcript from index 0 on every event to avoid duplicate
      // segments emitted by Android Chrome when using incremental resultIndex.
      recognition.onresult = (ev) => {
        const finalParts: string[] = [];
        const interimParts: string[] = [];
        for (let i = 0; i < ev.results.length; i++) {
          const result = ev.results[i];
          const alt = result?.[0];
          const chunk = alt?.transcript?.trim() ?? '';
          if (!chunk) continue;
          if (result.isFinal) {
            finalParts.push(chunk);
          } else {
            interimParts.push(chunk);
          }
        }
        const spoken = [...finalParts, ...interimParts].join(' ').replace(/\s+/g, ' ').trim();
        const full = [baseTranscriptRef.current, spoken].filter(Boolean).join(' ').trim();
        latestFullTextRef.current = full;

        setPhases((prev) =>
          prev.map((ph, idx) => (idx === targetIdx ? { ...ph, description: full } : ph)),
        );
      };

      recognition.onerror = (ev) => {
        if (cancelSpeechRef.current) return;
        const code = ev.error;
        if (code === 'aborted' && manualStopRef.current) return;

        const captured = latestFullTextRef.current.trim();
        const hasNewSpeech = captured.length > 0 && captured !== baseTranscriptRef.current.trim();
        if (code === 'no-speech' && hasNewSpeech) {
          return;
        }

        hadSpeechErrorRef.current = true;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setGenError(
            'Microphone permission denied. Allow mic access in your browser settings to use Voice mode.',
          );
        } else if (code === 'no-speech') {
          setGenError('No speech heard. Tap Record and speak clearly close to your phone.');
        } else if (code === 'network') {
          setGenError('Browser speech recognition needs an internet connection on this device.');
        } else if (code === 'audio-capture') {
          setGenError('No microphone detected. Check that another app is not using your mic.');
        } else if (code === 'aborted') {
          setGenError('Voice listening stopped unexpectedly. Tap Record to try again.');
        } else {
          setGenError('Could not hear clear instructions. Tap Record to try again.');
        }
      };

      recognition.onend = () => {
        teardownVoiceResources();
        recognitionRef.current = null;
        setIsRecordingVoice(false);

        if (cancelSpeechRef.current) return;

        const captured = latestFullTextRef.current.trim();
        const hasNewSpeech = captured.length > 0 && captured !== baseTranscriptRef.current.trim();

        if (!hadSpeechErrorRef.current && captured) {
          // Live voice edit detection when structured chips already exist
          const existingParsed = voiceParsedRef.current;
          if (existingParsed) {
            const spokenOnly = captured
              .replace(baseTranscriptRef.current, '')
              .trim() || captured;
            const editRes = applyVoiceEditCommand(
              existingParsed,
              spokenOnly,
              voiceHistoryRef.current,
            );
            if (editRes?.applied) {
              if (editRes.isUndo) {
                setVoiceHistory((h) => h.slice(0, -1));
              } else {
                setVoiceHistory((h) => [...h.slice(-9), existingParsed]);
              }
              setVoiceParsedPlay(editRes.play);
              setVoiceEditFeedback(editRes.summary);
              setPhases((prev) =>
                prev.map((ph, idx) =>
                  idx === targetIdx
                    ? { ...ph, description: originalTranscriptRef.current }
                    : ph,
                ),
              );
              notify(editRes.summary);
              return;
            }
          }

          const rawParsed = parseRugbyVoicePlay(captured);
          const nextParsed = mergeParsedVoicePhase(existingParsed, rawParsed, targetIdx);
          if (existingParsed) setVoiceHistory((h) => [...h.slice(-9), existingParsed]);
          setVoiceParsedPlay(nextParsed);
          setVoiceEditFeedback(null);

          if (hasNewSpeech) {
            notify(
              targetIdx > 0 && existingParsed
                ? `Added speech into Phase ${targetIdx + 1} (${nextParsed.phases.length} total phases)`
                : `Parsed ${nextParsed.phases.length} phase${
                    nextParsed.phases.length === 1 ? '' : 's'
                  } into chips`,
            );
          }
          if (autoBuildRef.current && (hasNewSpeech || manualStopRef.current)) {
            handleSaveManualPhase(captured, targetIdx);
          }
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
      setVoiceSeconds(0);
      setIsRecordingVoice(true);
      voiceTimerRef.current = window.setInterval(() => {
        setVoiceSeconds((s) => s + 1);
      }, 1000);
    } catch {
      teardownVoiceResources();
      recognitionRef.current = null;
      setIsRecordingVoice(false);
      setGenError(
        'Microphone permission denied. Allow mic access in your browser settings to use Voice mode.',
      );
    }
  };

  const handleStopVoiceRecording = () => {
    manualStopRef.current = true;
    const rec = recognitionRef.current;
    if (rec) {
      try {
        rec.stop();
      } catch {
        teardownVoiceResources();
        recognitionRef.current = null;
        setIsRecordingVoice(false);
      }
    } else {
      teardownVoiceResources();
      setIsRecordingVoice(false);
    }
  };

  const handleApplyVoiceChipsToPitch = (parsedToCompile?: VoiceParsedPlay) => {
    const activeParsed = parsedToCompile ?? voiceParsedPlay;
    if (!activeParsed || activeParsed.phases.length === 0) {
      const raw = phasesRef.current[activePhaseIdx]?.description ?? '';
      if (!raw.trim()) return;
      const freshRaw = parseRugbyVoicePlay(raw);
      const fresh = mergeParsedVoicePhase(voiceParsedRef.current, freshRaw, activePhaseIdx);
      setVoiceParsedPlay(fresh);
      if (fresh.phases.length === 0) {
        notify('Could not parse phases from transcript yet.');
        return;
      }
      handleApplyVoiceChipsToPitch(fresh);
      return;
    }

    pushDesignerHistory();
    // Continue from the end of previous phase instead of resetting to startingStep when on Phase 2+
    const baseStep = activePhaseIdx > 0 ? getPreviousStepForPhase(activePhaseIdx) : startingStep;
    const targetVoicePlay: VoiceParsedPlay =
      activePhaseIdx > 0 && activeParsed.phases.length > activePhaseIdx
        ? {
            ...activeParsed,
            phases: [
              {
                ...activeParsed.phases[activePhaseIdx],
                phaseNumber: 1,
                inheritsFromPhase: null,
              },
            ],
          }
        : activeParsed;
    const compiled = compileVoicePlayToSteps(targetVoicePlay, baseStep);
    if (compiled.length === 0) return;

    setIsPlaying(false);

    // Group compiled steps cleanly into the current phase (preserving Phase 1 -> Phase 2 order)
    const nextPhases = (phasesRef.current ?? phases).map((ph, idx) =>
      idx === activePhaseIdx
        ? {
            ...ph,
            steps: compiled,
            lastSummary: `Applied ${targetVoicePlay.phases.length} voice phase${
              targetVoicePlay.phases.length === 1 ? '' : 's'
            } (${compiled.length} animated beats, backline advancing forward).`,
            lastWarning:
              activeParsed.warnings.length > 0 ? activeParsed.warnings.join(' · ') : null,
          }
        : ph,
    );
    setPhases(nextPhases);
    let firstBeatFlatIdx = 1;
    for (let i = 0; i < activePhaseIdx; i++) {
      firstBeatFlatIdx += nextPhases[i]?.steps.length ?? 0;
    }
    const targetFlatIdx = firstBeatFlatIdx + compiled.length - 1;
    setActiveFlatStepIdx(targetFlatIdx);
    // Focus scrubber on the start of the active phase window if in Live Sim
    if (activePhaseIdx === 0) {
      setPlayTime(0);
    } else if (activeParsed.phases.length > activePhaseIdx) {
      setPhaseFilter(activePhaseIdx + 1);
    } else {
      setPhaseFilter('all');
    }
    notify(
      activePhaseIdx > 0
        ? `Updated Phase ${activePhaseIdx + 1} (${compiled.length} beats) — Phase 1 kept in front`
        : `Loaded ${compiled.length} animated beats from voice chips`,
    );
  };

  const handleApplyStarterTemplate = (tpl: (typeof STARTER_TEMPLATES)[number]) => {
    pushDesignerHistory();
    setPhase(tpl.phase);
    setZone(tpl.zone);
    setFieldSide(tpl.side);
    const nextFormation = deriveFormation(tpl.phase, restartVariant, tpl.side);
    const nextConfig: RoomConfig = {
      ...effectiveConfig,
      formation: nextFormation,
      zone: tpl.zone,
    };
    const nextStart = buildStartingStep(nextConfig);
    setStartingStep(nextStart);
    const parsed = parseRugbyVoicePlay(tpl.text);
    setVoiceParsedPlay(parsed);
    setSpatialSimEnabled(false);
    setLoggedSpatialEvents([]);
    setVoiceEditFeedback(null);
    setPhaseFilter('all');
    updateActivePhase((ph) => ({ ...ph, description: tpl.text }));
    setPlayTime(0);
    setIsPlaying(true);
    if (!playName.trim()) {
      setPlayName(tpl.label);
    }
    notify(`Loaded template "${tpl.label}" — hit Pause or tap a player to spotlight`);
  };

  const handleAppendMoveChip = (snippet: string) => {
    const existing = activePhase?.description ?? '';
    const nextText = existing.trim().length > 0 ? `${existing.trim()} ${snippet}` : snippet;
    // Only append text to the active phase box — never hijack the pitch or trigger Live Sim until the coach clicks Apply / Parse!
    updateActivePhase((ph) => ({ ...ph, description: nextText }));
  };

  const handleSwitchToStepEdit = () => {
    pushDesignerHistory();
    if (voiceParsedPlay && voiceParsedPlay.phases.length > 0) {
      const compiled = compileVoicePlayToSteps(voiceParsedPlay, startingStep);
      if (compiled.length > 0) {
        setPhases((prev) =>
          prev.map((ph, idx) =>
            idx === activePhaseIdx
              ? {
                  ...ph,
                  steps: compiled,
                  lastSummary: `Converted ${compiled.length} animated beats for manual step editing.`,
                }
              : ph,
          ),
        );
        const firstBeatFlatIdx = getFlatStartIdxForPhase(activePhaseIdx);
        setActiveFlatStepIdx(firstBeatFlatIdx);
      }
    }
    setVoiceParsedPlay(null);
    setSpatialSimEnabled(false);
    setPhaseFilter('all');
    setShowAdvancedTools(true);
    setIsPlaying(false);
    setPlayTime(0);
    notify('Switched to Step Edit — drag, link, or draw arrows freely');
  };

  const handleRunVoiceEdit = (command: string): boolean => {
    if (!voiceParsedPlay) return false;
    const res = applyVoiceEditCommand(voiceParsedPlay, command, voiceHistory);
    if (!res?.applied) {
      setVoiceEditFeedback(
        'Try: "change 12 to 13", "change the dummy to a screen pass", "set backline deeper", "move the ruck wider", "make defenders rush", "add a tip-on to 5", or "undo last step".',
      );
      return false;
    }
    if (res.isUndo) {
      setVoiceHistory((h) => h.slice(0, -1));
    } else {
      setVoiceHistory((h) => [...h.slice(-9), voiceParsedPlay]);
    }
    setVoiceParsedPlay(res.play);
    setVoiceEditFeedback(res.summary);
    notify(res.summary);
    return true;
  };

  const handleCancelVoiceRecording = () => {
    cancelSpeechRef.current = true;
    const targetIdx = voiceTargetPhaseIdxRef.current;
    const restoredText = originalTranscriptRef.current;
    const rec = recognitionRef.current;
    if (rec) {
      try {
        rec.abort();
      } catch {
        // ignore abort errors
      }
      recognitionRef.current = null;
    }
    teardownVoiceResources();
    setIsRecordingVoice(false);
    setPhases((prev) =>
      prev.map((ph, idx) => (idx === targetIdx ? { ...ph, description: restoredText } : ph)),
    );
  };

  const handleAddPhase = (preferredMode?: 'text' | 'voice' | 'players') => {
    if (isRecordingVoice) handleCancelVoiceRecording();
    pushDesignerHistory();
    const nextIdx = phases.length;
    const newPhase = createEmptyPhase(nextIdx + 1);
    if (preferredMode) {
      newPhase.mode = preferredMode;
    }
    setPhases((prev) => [...prev, newPhase]);
    setActivePhaseIdx(nextIdx);
    setGenError(null);
  };

  const handleRemovePhase = (idx: number) => {
    pushDesignerHistory();
    if (phases.length <= 1) {
      setPhases([createEmptyPhase(1)]);
      setActivePhaseIdx(0);
      setActiveFlatStepIdx(0);
      return;
    }
    setPhases((prev) => prev.filter((_, i) => i !== idx));
    setActivePhaseIdx((prev) => Math.max(0, Math.min(prev, phases.length - 2)));
    setActiveFlatStepIdx(0);
    setPlayTime(0);
  };

  const handleSavePlay = () => {
    const existing = loadLocalCustomPlays();
    const id = editingPlayId ?? currentPlay.id;
    const toSave: TacticalPlay = {
      ...currentPlay,
      id,
      source: 'custom',
      updatedAt: new Date().toISOString(),
    };
    const next = existing.some((p) => p.id === id)
      ? existing.map((p) => (p.id === id ? toSave : p))
      : [toSave, ...existing];
    saveLocalCustomPlays(next);
    setCustomPlays(next);
    setEditingPlayId(id);
    onSaved?.(toSave);
    notify(`Saved "${toSave.name}" on this device`);
  };

  const handleExportVideo = async () => {
    if (exporting) return;
    setExporting(true);
    setExportPct(0);
    try {
      let playToExport = currentPlay;
      if (
        voiceParsedPlay &&
        voiceParsedPlay.phases.length > 0 &&
        currentPlay.steps.length <= 1
      ) {
        const compiled = compileVoicePlayToSteps(voiceParsedPlay, startingStep);
        if (compiled.length > 0) {
          playToExport = {
            ...currentPlay,
            steps: [startingStep, ...compiled],
          };
        }
      }
      const res = await exportPlayToVideo({
        play: playToExport,
        speed,
        onProgress: (pct) => setExportPct(pct),
      });
      const where =
        res.format === 'webm'
          ? 'Find it in Files → Internal storage → Download (or Download → Browser on Huawei). Tip: .webm won’t appear in Gallery.'
          : 'Find it in Files → Internal storage → Download (or Gallery / Downloads).';
      notify(`Saved ${res.filename}. ${where}`, 7500);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Video export failed.', 4500);
    } finally {
      setExporting(false);
      setExportPct(0);
    }
  };

  const handleOpenSavedPlay = (play: TacticalPlay) => {
    const d = decomposeFormation(play.anchorConfig.formation);
    setPhase(d.phase);
    setRestartVariant(d.restartVariant);
    setFieldSide(d.side);
    setZone(play.anchorConfig.zone);
    setLineoutSize(play.anchorConfig.lineoutSize);
    setLineoutOrder(
      play.anchorConfig.customLineoutNumbers && play.anchorConfig.customLineoutNumbers.length > 0
        ? play.anchorConfig.customLineoutNumbers
        : [...LINEOUT_NUMBERS[play.anchorConfig.lineoutSize]],
    );
    setEditingPlayId(play.id);
    setPlayName(play.name);
    setPlayNotes(play.notes);
    if (play.steps[0]) {
      const s0 = play.steps[0];
      const homeOnly = s0.players.filter((p) => p.team === 'home');
      setStartingStep({
        ...s0,
        players:
          homeOnly.length > 0
            ? homeOnly.map((p) => ({ ...p }))
            : buildStartingStep({ ...play.anchorConfig, twoTeams: false, playersPerTeam: 15 })
                .players,
        ball: {
          ...s0.ball,
          carrierId: s0.ball.carrierId?.startsWith('home-') ? s0.ball.carrierId : null,
        },
        drawings: s0.drawings.map((dr) =>
          dr.kind === 'stroke'
            ? { ...dr, points: dr.points.map((pt) => ({ ...pt })) }
            : { ...dr },
        ),
      });
    }
    const nextPhases: PhaseDraft[] =
      play.steps.length > 1
        ? play.steps.slice(1).map((s, idx) => ({
            id: `open-ph-${idx}-${Date.now()}`,
            mode: (s.playerNotes && Object.keys(s.playerNotes).length > 0 && !s.notes
              ? 'players'
              : 'text') as 'text' | 'voice' | 'players',
            description: s.notes ?? s.label,
            playerInstructions: s.playerNotes ? { ...s.playerNotes } : {},
            steps: [
              {
                ...s,
                players: s.players.filter((p) => p.team === 'home').map((p) => ({ ...p })),
                ball: {
                  ...s.ball,
                  carrierId: s.ball.carrierId?.startsWith('home-') ? s.ball.carrierId : null,
                },
                ballTransfer: s.ballTransfer ? { ...s.ballTransfer } : null,
                drawings: s.drawings.map((dr) =>
                  dr.kind === 'stroke'
                    ? { ...dr, points: dr.points.map((pt) => ({ ...pt })) }
                    : { ...dr },
                ),
              },
            ],
          }))
        : [createEmptyPhase(1)];
    setPhases(nextPhases);
    setActivePhaseIdx(0);
    setActiveFlatStepIdx(0);
    setPlayTime(0);
    setIsPlaying(false);
    setView('design');
  };

  // Pointer interactions on the Design Canvas (Drag / Ball Link / Arrow)
  const getNormalizedCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0.04, Math.min(0.96, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0.04, Math.min(0.96, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = getNormalizedCoords(e);

    // Direct tap-to-spotlight in Live Sim (or anytime playback is active)
    if (droneTimeline) {
      let spotHit: PlayStepPlayer | null = null;
      let spotMin = 0.05;
      for (const p of evaluatedFrame.players) {
        if (p.team !== 'home') continue;
        const d = Math.hypot(p.x - x, p.y - y);
        if (d < spotMin) {
          spotMin = d;
          spotHit = p;
        }
      }
      if (spotHit) {
        const nextJersey = spotlightJersey === spotHit.jersey ? null : spotHit.jersey;
        setSpotlightJersey(nextJersey);
        notify(
          nextJersey
            ? `Spotlighting #${nextJersey} (${POSITION_NAMES[nextJersey] ?? 'Player'}) — tap again to clear`
            : 'Cleared player spotlight',
        );
        return;
      }
      if (!isPlaying && tool !== 'drag') {
        notify('Tap "Edit Steps" to drag players or draw arrows.');
        return;
      }
      if (!isPlaying) {
        notify('Live Sim active — tap any jersey to spotlight, or tap "Edit Steps" to move players.');
      }
      return;
    }

    if (isPlaying) return;
    if (playTime > 0) setPlayTime(0);
    const curr = flatSteps[activeFlatStepIdx] ?? startingStep;

    if (tool === 'arrow') {
      pushDesignerHistory();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported
      }
      arrowDraftRef.current = { x1: x, y1: y, x2: x, y2: y };
      return;
    }

    let hitPlayer: PlayStepPlayer | null = null;
    let minDist = 0.045;
    for (const p of curr.players) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < minDist) {
        minDist = d;
        hitPlayer = p;
      }
    }

    if (tool === 'link') {
      if (!hitPlayer) {
        setPendingFromId(null);
        return;
      }
      if (!pendingFromId) {
        if (activeFlatStepIdx === 0) {
          pushDesignerHistory();
          updateFlatStep(0, (s) => ({
            ...s,
            ball: {
              x: clampPitchX(hitPlayer!.x + 0.015),
              y: clampPitchY(hitPlayer!.y + 0.007),
              carrierId: hitPlayer!.id,
            },
          }));
        } else {
          setPendingFromId(hitPlayer.id);
        }
      } else {
        pushDesignerHistory();
        const fromId = pendingFromId;
        const toId = hitPlayer.id;
        const kind: BallTransferKind =
          fromId === toId ? 'carry' : transferKind === 'carry' ? 'pass' : transferKind;
        updateFlatStep(activeFlatStepIdx, (s) => ({
          ...s,
          ball: {
            x: clampPitchX(hitPlayer!.x + 0.015),
            y: clampPitchY(hitPlayer!.y + 0.007),
            carrierId: toId,
          },
          ballTransfer: {
            kind,
            fromPlayerId: kind === 'ruck_recycle' ? null : fromId,
            toPlayerId: toId,
            peakZ: DEFAULT_TRANSFER_PEAK_Z[kind],
          },
        }));
        setPendingFromId(null);
      }
      return;
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unsupported
    }
    if (hitPlayer) {
      pushDesignerHistory();
      dragRef.current = { kind: 'player', id: hitPlayer.id };
    } else if (Math.hypot(curr.ball.x - x, curr.ball.y - y) < 0.05) {
      pushDesignerHistory();
      dragRef.current = { kind: 'ball' };
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isPlaying) return;
    const { x, y } = getNormalizedCoords(e);

    if (tool === 'arrow' && arrowDraftRef.current) {
      arrowDraftRef.current.x2 = x;
      arrowDraftRef.current.y2 = y;
      const canvas = designCanvasRef.current;
      const ctx = canvas?.getContext('2d');
      const curr = flatSteps[activeFlatStepIdx] ?? startingStep;
      if (canvas && ctx) {
        renderRugbyPitchFrame(ctx, {
          width: canvas.width,
          height: canvas.height,
          players: curr.players,
          ball: { ...curr.ball, z: 0 },
          drawings: [
            ...curr.drawings,
            { id: 'draft', kind: 'arrow', ...arrowDraftRef.current, color: drawColor },
          ],
          pendingLinkFromId: pendingFromId,
        });
      }
      return;
    }

    if (tool === 'drag' && dragRef.current) {
      const target = dragRef.current;
      updateFlatStep(activeFlatStepIdx, (s) => {
        if (target.kind === 'ball') {
          return { ...s, ball: { x, y, carrierId: null } };
        }
        const nextPlayers = s.players.map((p) => (p.id === target.id ? { ...p, x, y } : p));
        const moved = nextPlayers.find((p) => p.id === target.id);
        const nextBall =
          s.ball.carrierId === target.id && moved
            ? {
                ...s.ball,
                x: clampPitchX(moved.x + 0.015),
                y: clampPitchY(moved.y + 0.007),
              }
            : s.ball;
        return { ...s, players: nextPlayers, ball: nextBall };
      });
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    if (tool === 'arrow' && arrowDraftRef.current) {
      const draft = arrowDraftRef.current;
      arrowDraftRef.current = null;
      if (Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1) >= 0.025) {
        updateFlatStep(activeFlatStepIdx, (s) => ({
          ...s,
          drawings: [
            ...s.drawings,
            {
              id: `arr-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              kind: 'arrow',
              ...draft,
              color: drawColor,
            },
          ],
        }));
      }
    }
    dragRef.current = null;
  };

  const handleTogglePlay = () => {
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (playTime >= totalDuration - 0.05) {
      setPlayTime(0);
    }
    setIsPlaying(true);
  };

  const activeStepObj = flatSteps[activeFlatStepIdx] ?? startingStep;
  const lineoutSelectedCount = lineoutOrder.length;
  const zoneLocked = phase === 'restart' && restartVariant !== 'kickoff';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Play Designer"
      className="fixed inset-0 z-[70] bg-[#F8FAFC] flex flex-col text-[#0F172A] overflow-hidden"
    >
      {/* Top Bar — wraps cleanly into two rows on Android/portrait phones */}
      <header className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-5 py-2.5 bg-white border-b border-[#E2E8F0] shrink-0">
        <div className="flex items-center gap-2.5 min-w-0 order-1">
          <div className="w-8 h-8 rounded-lg bg-[#181818] flex items-center justify-center p-0.5 shrink-0">
            <img
              src="/assets/aistudio/coach_neps_logo_51f620c7.png"
              alt="Pitch Tactics Pro"
              className="w-full h-full rounded object-contain"
            />
          </div>
          <div className="min-w-0">
            <h2 className="font-display font-bold text-sm text-[#0F172A] leading-tight truncate">
              Play Designer
            </h2>
            <p className="hidden sm:block text-[11px] text-[#64748B] leading-none mt-0.5">
              15 attacking players · no defence
            </p>
          </div>
        </div>

        {/* Center Segmented Step Switcher (dedicated full-width row on portrait phones) */}
        <nav className="order-3 w-full sm:order-2 sm:w-auto grid grid-cols-3 sm:flex items-center gap-1 p-1 rounded-xl bg-[#F1F5F9] border border-[#E2E8F0]">
          <button
            type="button"
            onClick={() => setView('setup')}
            className={`px-2 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all text-center leading-tight cursor-pointer ${
              view === 'setup'
                ? 'bg-white text-[#1558B0] shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <span className="sm:hidden">1. Setup</span>
            <span className="hidden sm:inline">1. Canvas Setup</span>
          </button>
          <button
            type="button"
            onClick={() => setView('design')}
            className={`px-2 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all text-center leading-tight cursor-pointer ${
              view === 'design'
                ? 'bg-white text-[#1558B0] shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <span className="sm:hidden">2. Phases</span>
            <span className="hidden sm:inline">2. Design Phases</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setCustomPlays(loadLocalCustomPlays());
              setView('saved');
            }}
            className={`px-2 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all text-center leading-tight cursor-pointer ${
              view === 'saved'
                ? 'bg-white text-[#1558B0] shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Saved ({customPlays.length})
          </button>
        </nav>

        {/* Right Actions */}
        <div className="order-2 sm:order-3 flex flex-wrap items-center justify-end gap-1.5">
          {view === 'design' && (
            <>
              <button
                type="button"
                disabled={exporting}
                onClick={handleExportVideo}
                title="Download video"
                className="h-9 px-2.5 sm:px-3 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC] disabled:opacity-50 text-xs font-semibold text-[#0F172A] flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-[#475569]" />
                <span className="hidden md:inline">
                  {exporting ? `${exportPct}%` : 'Video'}
                </span>
              </button>
              {onLoadToPitch && (
                <button
                  type="button"
                  onClick={() => onLoadToPitch(currentPlay, true)}
                  title="Run live on pitch"
                  className="h-9 px-2.5 sm:px-3 rounded-lg bg-[#EBF4FE] border border-[#9EC8F8] hover:border-[#62A9F1] text-xs font-semibold text-[#1558B0] flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                >
                  <Radio className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">Run Live</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleSavePlay}
                className="h-9 px-2.5 sm:px-3 rounded-lg bg-[#62A9F1] hover:bg-[#4B97E8] text-[#0D0D0D] text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save</span>
                <span className="hidden sm:inline">Play</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              if (isRecordingVoice) handleCancelVoiceRecording();
              onClose();
            }}
            aria-label="Close play designer"
            className="h-9 px-2.5 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] text-xs font-semibold text-[#0F172A] flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
          >
            <X className="w-4 h-4 text-[#475569]" />
            <span className="hidden sm:inline">Close</span>
          </button>
        </div>
      </header>

      {statusNotice && (
        <div className="px-4 py-1.5 bg-[#EBF4FE] border-b border-[#BFDBFE] text-xs font-semibold text-[#1558B0] shrink-0 text-center">
          {statusNotice}
        </div>
      )}

      {/* VIEW 1: 4-Step Canvas Setup Wizard */}
      {view === 'setup' && (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-6">
          <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left: Steps 1 -> 4 */}
            <div className="lg:col-span-6 flex flex-col gap-3.5">
              {/* Step 1: Choose Phase */}
              <section className="bg-white border border-[#E2E8F0] rounded-2xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="flex items-center gap-2 mb-3">
                  <span className="w-6 h-6 rounded-full bg-[#181818] text-white font-mono-tabular text-xs font-bold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <h3 className="font-display font-bold text-sm text-[#0F172A]">Choose Phase</h3>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      { value: 'scrum', label: 'Scrum' },
                      { value: 'lineout', label: 'Lineout' },
                      { value: 'restart', label: 'Kick-off / Restart' },
                      { value: 'open_play', label: 'Open Play' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setPhase(opt.value);
                        if (opt.value === 'lineout' && fieldSide === 'middle') {
                          setFieldSide('left');
                        }
                        if (opt.value === 'restart' && restartVariant === 'kickoff') {
                          setZone('halfway');
                        }
                      }}
                      className={`h-11 px-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                        phase === opt.value
                          ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1] font-bold shadow-xs'
                          : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {/* Dropouts tucked cleanly under Kick-off / Restart */}
                {phase === 'restart' && (
                  <div className="mt-3 pt-3 border-t border-[#E2E8F0]">
                    <span className="block text-[11px] font-semibold text-[#64748B] mb-1.5">
                      Restart Type
                    </span>
                    <div className="grid grid-cols-1 min-[360px]:grid-cols-3 gap-1.5">
                      {(
                        [
                          { value: 'kickoff', label: 'Kick-off' },
                          { value: 'dropout_22', label: '22m Dropout' },
                          { value: 'dropout_goalline', label: 'Goal Line Dropout' },
                        ] as const
                      ).map((r) => (
                        <button
                          key={r.value}
                          type="button"
                          onClick={() => {
                            setRestartVariant(r.value);
                            if (r.value === 'kickoff') setZone('halfway');
                            if (r.value === 'dropout_22') setZone('own22');
                            if (r.value === 'dropout_goalline') setZone('own5');
                          }}
                          className={`min-h-9 py-1.5 px-2 rounded-lg text-[11px] font-semibold border leading-tight transition-colors cursor-pointer ${
                            restartVariant === r.value
                              ? 'bg-[#EBF4FE] text-[#1558B0] border-[#62A9F1]'
                              : 'bg-[#F8FAFC] text-[#475569] border-[#CBD5E1] hover:border-[#62A9F1]'
                          }`}
                        >
                          {r.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </section>

              {/* Step 2: Field Position */}
              <section className="bg-white border border-[#E2E8F0] rounded-2xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="flex items-center gap-2 mb-3">
                  <span className="w-6 h-6 rounded-full bg-[#181818] text-white font-mono-tabular text-xs font-bold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <h3 className="font-display font-bold text-sm text-[#0F172A]">
                    Where on the Field
                  </h3>
                </div>

                {(phase === 'scrum' || phase === 'lineout' || phase === 'open_play') && (
                  <div className="mb-3">
                    <span className="block text-[11px] font-semibold text-[#64748B] mb-1.5">
                      {phase === 'lineout' ? 'Touchline Side' : 'Channel'}
                    </span>
                    <div
                      className={`grid gap-2 ${
                        phase === 'lineout' ? 'grid-cols-2' : 'grid-cols-3'
                      }`}
                    >
                      {(phase === 'lineout'
                        ? ([
                            { value: 'left', label: 'Left Touchline' },
                            { value: 'right', label: 'Right Touchline' },
                          ] as const)
                        : ([
                            { value: 'left', label: 'Left' },
                            { value: 'middle', label: 'Middle' },
                            { value: 'right', label: 'Right' },
                          ] as const)
                      ).map((s) => (
                        <button
                          key={s.value}
                          type="button"
                          onClick={() => setFieldSide(s.value)}
                          className={`h-10 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                            fieldSide === s.value
                              ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1] font-bold'
                              : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC]'
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <span className="block text-[11px] font-semibold text-[#64748B] mb-1.5">
                    Field Line
                  </span>
                  <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
                    {ZONES.map((z) => {
                      const active = effectiveZone === z.value;
                      return (
                        <button
                          key={z.value}
                          type="button"
                          disabled={zoneLocked}
                          onClick={() => setZone(z.value)}
                          className={`h-9 px-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                            active
                              ? 'bg-[#EBF4FE] text-[#1558B0] border-[#62A9F1] font-bold'
                              : 'bg-white text-[#475569] border-[#CBD5E1] hover:border-[#62A9F1]'
                          }`}
                        >
                          {z.label}
                        </button>
                      );
                    })}
                  </div>
                  {zoneLocked && (
                    <p className="mt-1.5 text-[11px] text-[#64748B]">
                      Line locked to {ZONE_LABELS[effectiveZone]} for{' '}
                      {FORMATION_LABELS[activeFormation]}.
                    </p>
                  )}
                </div>
              </section>

              {/* Step 3 & Step 4 (Lineout only) */}
              {phase === 'lineout' && (
                <>
                  <section className="bg-white border border-[#E2E8F0] rounded-2xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                    <div className="flex items-center gap-2 mb-3">
                      <span className="w-6 h-6 rounded-full bg-[#181818] text-white font-mono-tabular text-xs font-bold flex items-center justify-center shrink-0">
                        3
                      </span>
                      <h3 className="font-display font-bold text-sm text-[#0F172A]">
                        Lineout Size
                      </h3>
                    </div>
                    <div className="grid grid-cols-5 gap-2">
                      {LINEOUT_SIZES.map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => handleSelectLineoutSize(sz)}
                          className={`h-10 rounded-xl font-mono-tabular text-xs font-bold border transition-colors cursor-pointer ${
                            lineoutSize === sz
                              ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1]'
                              : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1]'
                          }`}
                        >
                          {sz}-man
                        </button>
                      ))}
                    </div>
                  </section>

                  <section className="bg-white border border-[#E2E8F0] rounded-2xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded-full bg-[#181818] text-white font-mono-tabular text-xs font-bold flex items-center justify-center shrink-0">
                          4
                        </span>
                        <div>
                          <h3 className="font-display font-bold text-sm text-[#0F172A] leading-tight">
                            Lineout Setup (Front → Back)
                          </h3>
                          <p className="text-[11px] text-[#64748B]">
                            Tap {lineoutSize} forwards in sequence · #2 throws · #9 receives
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setLineoutOrder([...LINEOUT_NUMBERS[lineoutSize]])}
                        className="h-8 px-2.5 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] hover:border-[#62A9F1] text-[11px] font-semibold text-[#475569] flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Default
                      </button>
                    </div>

                    <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
                      {LINEOUT_POOL.map((num) => {
                        const orderIdx = lineoutOrder.indexOf(num);
                        const selected = orderIdx !== -1;
                        return (
                          <button
                            key={num}
                            type="button"
                            onClick={() => toggleLineoutPlayer(num)}
                            className={`relative h-12 rounded-xl border flex flex-col items-center justify-center transition-colors cursor-pointer ${
                              selected
                                ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#3D8CE0] font-bold shadow-xs'
                                : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC]'
                            }`}
                          >
                            <span className="font-mono-tabular text-sm font-bold">#{num}</span>
                            {selected && (
                              <span className="font-mono-tabular text-[10px] font-bold leading-none">
                                {orderIdx === 0
                                  ? 'Front'
                                  : orderIdx === lineoutSize - 1
                                    ? 'Back'
                                    : `#${orderIdx + 1}`}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <div className="mt-3 px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between gap-2 text-xs">
                      <span className="text-[#475569] font-medium">
                        Front → Back:{' '}
                        <span className="font-mono-tabular font-bold text-[#0F172A]">
                          {lineoutOrder.length > 0
                            ? lineoutOrder.map((n) => `#${n}`).join(' → ')
                            : 'Select players'}
                        </span>
                      </span>
                      <span className="font-mono-tabular text-[11px] font-semibold text-[#1A6FC4]">
                        {lineoutSelectedCount}/{lineoutSize}
                      </span>
                    </div>
                  </section>
                </>
              )}
            </div>

            {/* Right: Live 15-Player Attack Canvas Preview */}
            <div className="lg:col-span-6 lg:sticky lg:top-6 flex flex-col gap-3.5">
              <div className="bg-white border border-[#E2E8F0] rounded-2xl p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-display font-bold text-sm text-[#0F172A]">
                      {FORMATION_LABELS[activeFormation]} · {ZONE_LABELS[effectiveZone]}
                    </div>
                    <div className="text-[11px] text-[#64748B]">
                      Attacking Left → Right · 15 Blue players only (no defence)
                    </div>
                  </div>
                  {phase === 'lineout' && (
                    <span className="px-2.5 py-1 rounded-lg bg-[#EBF4FE] border border-[#BFDBFE] font-mono-tabular text-[11px] font-bold text-[#1558B0]">
                      {lineoutSize}-man
                    </span>
                  )}
                </div>

                <div className="w-full aspect-video rounded-xl overflow-hidden border border-[#CBD5E1] bg-[#0B3D20]">
                  <canvas ref={previewCanvasRef} className="block w-full h-full" />
                </div>

                <button
                  type="button"
                  onClick={handleConfirmCanvas}
                  className="w-full h-11 rounded-xl bg-[#62A9F1] hover:bg-[#4B97E8] text-[#0D0D0D] font-display font-bold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-xs"
                >
                  <span>Build Canvas & Design Phases</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* VIEW 2: Phase Description & Interactive Play Canvas Studio */}
      {view === 'design' && (
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3 p-3 sm:p-4 overflow-y-auto lg:overflow-hidden">
          {/* Left: Pitch Stage + Timeline + Controls */}
          <div className="shrink-0 lg:shrink lg:flex-1 lg:min-h-0 min-w-0 flex flex-col gap-2.5">
            {/* 3-Step First-Visit Onboarding Banner */}
            {showTour && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#EBF4FE] border border-[#9EC8F8] text-[11px] text-[#0F172A] shrink-0">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span className="font-display font-bold text-[#1558B0] inline-flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5" />
                    Quick Start:
                  </span>
                  <span><strong>1.</strong> Pick a starter template or speak a play</span>
                  <span className="text-[#94A3B8]">·</span>
                  <span><strong>2.</strong> Tap any jersey to spotlight</span>
                  <span className="text-[#94A3B8]">·</span>
                  <span><strong>3.</strong> Play &amp; Save</span>
                </div>
                <button
                  type="button"
                  onClick={handleDismissTour}
                  className="h-6 px-2.5 rounded-lg bg-[#1558B0] hover:bg-[#1E40AF] text-white text-[10.5px] font-bold cursor-pointer whitespace-nowrap"
                >
                  Got it
                </button>
              </div>
            )}

            {/* Play Name, Unified Mode Pill & Canvas Quick Info */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setView('setup')}
                className="h-9 px-2.5 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] text-xs font-semibold text-[#475569] flex items-center gap-1 cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Setup
              </button>
              <input
                type="text"
                aria-label="Play name"
                value={playName}
                onChange={(e) => setPlayName(e.target.value.slice(0, 48))}
                placeholder="Name your play (e.g. Scrum Unders Strike)"
                className="flex-1 min-w-[150px] h-9 px-3 rounded-lg bg-white border border-[#CBD5E1] focus:border-[#1A6FC4] focus:ring-2 focus:ring-[#62A9F1]/25 focus:outline-none text-xs font-display font-bold text-[#0F172A] placeholder:text-[#94A3B8] placeholder:font-sans placeholder:font-normal"
              />
              {/* Unified Mode Pill: Live Sim vs Step Edit */}
              <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#F1F5F9] border border-[#CBD5E1] shrink-0">
                <span
                  className={`h-7 px-2 rounded-md text-[10.5px] font-bold inline-flex items-center gap-1 whitespace-nowrap ${
                    droneTimeline
                      ? 'bg-[#1558B0] text-white'
                      : 'bg-white text-[#0F172A] shadow-xs'
                  }`}
                >
                  {droneTimeline ? 'Live Sim' : 'Step Edit'}
                </span>
                {droneTimeline && (
                  <button
                    type="button"
                    onClick={handleSwitchToStepEdit}
                    title="Convert live play into editable step keyframes"
                    className="h-7 px-2 rounded-md text-[10.5px] font-semibold text-[#475569] hover:text-[#0F172A] hover:bg-white inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <Edit3 className="w-3 h-3" />
                    Edit Steps
                  </button>
                )}
              </div>
              <span
                className="hidden sm:inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-[#F1F5F9] border border-[#CBD5E1] text-[10.5px] font-mono-tabular font-semibold text-[#0F172A] whitespace-nowrap"
                title={liveBallLocation.summary}
              >
                <span className="text-[#1558B0]">
                  {liveBallLocation.isOnLine
                    ? liveBallLocation.nearestLine.shortLabel
                    : liveBallLocation.currentZone.shortLabel}
                </span>
                <span className="text-[#64748B]">
                  {Math.round(liveBallLocation.metersFromOwnGoal)}m
                </span>
              </span>
              {showAdvancedTools && (
                <button
                  type="button"
                  onClick={() => setShowMemoryBank((v) => !v)}
                  className={`h-8 px-2.5 rounded-lg border text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors ${
                    showMemoryBank
                      ? 'bg-[#1558B0] text-white border-[#1558B0]'
                      : 'bg-white text-[#475569] border-[#CBD5E1] hover:border-[#62A9F1]'
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Memory Bank</span>
                </button>
              )}
            </div>

            {/* Collapsible Pitch Lines & App Knowledge Memory Bank */}
            {showMemoryBank && (
              <div className="bg-white border border-[#CBD5E1] rounded-xl p-3 text-[11px] text-[#0F172A] shadow-sm shrink-0 max-h-56 overflow-y-auto space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="font-display font-bold text-xs text-[#0F172A]">
                      Play Designer Memory Bank — Pitch Lines & Tactical Knowledge
                    </p>
                    <p className="text-[10.5px] text-[#64748B]">
                      Ball live position: <span className="font-semibold text-[#1558B0]">{liveBallLocation.summary}</span> · Blind: {liveBallLocation.blindside} · Open: {liveBallLocation.openside}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowMemoryBank(false)}
                    className="h-6 px-2 rounded bg-[#F1F5F9] text-[#475569] text-[10.5px] font-semibold cursor-pointer"
                  >
                    Close
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                  {DESIGNER_MEMORY_BANK.longitudinalLines.map((line) => {
                    const isNearest = liveBallLocation.nearestLine.id === line.id;
                    return (
                      <div
                        key={line.id}
                        className={`px-2 py-1.5 rounded-lg border flex items-start justify-between gap-2 ${
                          isNearest
                            ? 'bg-[#EBF4FE] border-[#62A9F1]'
                            : 'bg-[#F8FAFC] border-[#E2E8F0]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-[11px] flex items-center gap-1.5">
                            <span>{line.label}</span>
                            {isNearest && (
                              <span className="text-[9.5px] font-bold text-[#1558B0] uppercase">
                                Active
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-[#64748B] leading-snug">
                            {line.tacticalMeaning}
                          </p>
                        </div>
                        <span className="font-mono-tabular text-[10px] font-bold text-[#334155] whitespace-nowrap">
                          {line.metersFromOwnGoal}m
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div className="pt-1.5 border-t border-[#E2E8F0] grid grid-cols-1 sm:grid-cols-3 gap-2 text-[10px] text-[#475569]">
                  <div>
                    <span className="font-semibold text-[#0F172A]">Width Lines (70m):</span>{' '}
                    {DESIGNER_MEMORY_BANK.lateralLines.map((l) => `${l.shortLabel} (${l.metersFromLeftTouch}m)`).join(' · ')}
                  </div>
                  <div>
                    <span className="font-semibold text-[#0F172A]">Timing Rules:</span>{' '}
                    Depth {DESIGNER_MEMORY_BANK.knowledge.depthToPaceMeters[0]}–{DESIGNER_MEMORY_BANK.knowledge.depthToPaceMeters[1]}m · Pre-release {DESIGNER_MEMORY_BANK.knowledge.preReleaseLeadWindowSec[0]}–{DESIGNER_MEMORY_BANK.knowledge.preReleaseLeadWindowSec[1]}s · Decoy bite {DESIGNER_MEMORY_BANK.knowledge.decoyHesitationSec}s
                  </div>
                  <div>
                    <span className="font-semibold text-[#0F172A]">Core Rules:</span>{' '}
                    Scrum starts #{DESIGNER_MEMORY_BANK.knowledge.scrumStartsWithJersey} · No forward passes · Shapes: {DESIGNER_MEMORY_BANK.knowledge.attackStructures.join(' / ')} · Def: {DESIGNER_MEMORY_BANK.knowledge.defenseSystems.join(' / ')}
                  </div>
                </div>
              </div>
            )}

            {/* Pitch Canvas */}
            <div className="w-full lg:flex-1 lg:min-h-0 flex items-center justify-center">
              <div className="w-full max-w-5xl aspect-video rounded-2xl overflow-hidden border border-[#CBD5E1] bg-[#0B3D20] shadow-lg relative">
                <canvas
                  ref={designCanvasRef}
                  data-testid="designer-canvas"
                  onPointerDown={handleCanvasPointerDown}
                  onPointerMove={handleCanvasPointerMove}
                  onPointerUp={handleCanvasPointerUp}
                  onPointerCancel={handleCanvasPointerUp}
                  className={`block w-full h-full touch-gamepad ${
                    droneTimeline
                      ? 'cursor-pointer'
                      : !isPlaying
                        ? tool === 'drag'
                          ? 'cursor-grab active:cursor-grabbing'
                          : 'cursor-crosshair'
                        : 'cursor-default'
                  }`}
                />
                <div className="pointer-events-none absolute bottom-2.5 left-1/2 -translate-x-1/2 px-3.5 py-1 rounded-xl bg-white/95 border border-white/80 text-xs font-semibold text-[#0F172A] shadow-md max-w-[92%] truncate">
                  <span className="font-mono-tabular font-bold text-[#1A6FC4] mr-2">
                    {evaluatedFrame.stepIndex + 1}/{flatSteps.length}
                  </span>
                  {evaluatedFrame.label}
                </div>
              </div>
            </div>

            {/* Playback & Fine-tune Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-[#E2E8F0] rounded-xl px-3 py-2 shrink-0">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!droneTimeline && flatSteps.length <= 1}
                  onClick={() => {
                    if (isPlaying) {
                      setIsPlaying(false);
                      return;
                    }
                    if (activePhaseWindow) {
                      if (playTime < activePhaseWindow.startSec || playTime >= activePhaseWindow.endSec - 0.05) {
                        setPlayTime(activePhaseWindow.startSec);
                      }
                      setIsPlaying(true);
                    } else {
                      handleTogglePlay();
                    }
                  }}
                  className="h-9 px-3.5 rounded-lg bg-[#62A9F1] hover:bg-[#4B97E8] disabled:opacity-45 text-[#0D0D0D] text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                >
                  {isPlaying ? (
                    <>
                      <Pause className="w-3.5 h-3.5" />
                      Pause
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5 fill-current" />
                      {playTime >= totalDuration - 0.05 && (droneTimeline || flatSteps.length > 1) ? 'Replay' : 'Play'}
                    </>
                  )}
                </button>
                <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#F1F5F9] border border-[#E2E8F0]">
                  {[0.5, 0.75, 1, 1.5].map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => setSpeed(spd)}
                      className={`h-7 px-1.5 rounded-md font-mono-tabular text-[10.5px] font-semibold cursor-pointer ${
                        speed === spd
                          ? 'bg-white text-[#1558B0] shadow-xs'
                          : 'text-[#64748B] hover:text-[#0F172A]'
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
              </div>

              <input
                type="range"
                aria-label="Play timeline scrubber"
                min={0}
                max={Math.max(0.1, totalDuration)}
                step={0.05}
                value={Math.min(totalDuration, playTime)}
                disabled={!droneTimeline && flatSteps.length <= 1}
                onChange={(e) => {
                  setIsPlaying(false);
                  const t = Number(e.target.value);
                  setPlayTime(t);
                  if (!droneTimeline) {
                    const ev = evaluatePlayAtTime(flatSteps, t);
                    setActiveFlatStepIdx(ev.stepIndex);
                  }
                }}
                className="flex-1 min-w-[100px] accent-[#1A6FC4]"
              />

              {/* Undo / Redo + Progressive Disclosure Toggle */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={designerHistory.length === 0}
                  onClick={handleDesignerUndo}
                  title="Undo (Ctrl/Cmd+Z)"
                  aria-label="Undo last edit"
                  className="h-8 w-8 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] disabled:opacity-40 flex items-center justify-center cursor-pointer text-[#475569]"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={designerFuture.length === 0}
                  onClick={handleDesignerRedo}
                  title="Redo (Ctrl/Cmd+Shift+Z)"
                  aria-label="Redo last edit"
                  className="h-8 w-8 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] disabled:opacity-40 flex items-center justify-center cursor-pointer text-[#475569]"
                >
                  <Redo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowAdvancedTools((v) => !v)}
                  className={`h-8 px-2.5 rounded-lg text-[11px] font-semibold border flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors ${
                    showAdvancedTools
                      ? 'bg-[#181818] text-white border-[#181818]'
                      : 'bg-white text-[#475569] border-[#CBD5E1] hover:border-[#62A9F1]'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Tactics &amp; Tools</span>
                </button>
              </div>
            </div>

            {/* Compact Phase Filter always visible when Live Sim has multiple phases */}
            {droneTimeline && droneTimeline.phases.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 shrink-0 text-[10.5px]">
                <div className="flex items-center gap-1">
                  <span className="font-semibold text-[#64748B] mr-0.5">Phase</span>
                  <button
                    type="button"
                    onClick={() => {
                      setPhaseFilter('all');
                      setPlayTime(0);
                    }}
                    className={`h-6 px-2 rounded font-semibold cursor-pointer ${
                      phaseFilter === 'all'
                        ? 'bg-[#181818] text-white'
                        : 'bg-white border border-[#CBD5E1] text-[#475569]'
                    }`}
                  >
                    All
                  </button>
                  {droneTimeline.phases.map((ph) => (
                    <button
                      key={ph.phaseNumber}
                      type="button"
                      onClick={() => {
                        setPhaseFilter(ph.phaseNumber);
                        setPlayTime(ph.startSec);
                        setIsPlaying(false);
                      }}
                      className={`h-6 px-2 rounded font-semibold cursor-pointer ${
                        phaseFilter === ph.phaseNumber
                          ? 'bg-[#181818] text-white'
                          : 'bg-white border border-[#CBD5E1] text-[#475569]'
                      }`}
                    >
                      P{ph.phaseNumber}
                    </button>
                  ))}
                </div>
                <span className="text-[10.5px] text-[#64748B] hidden sm:inline">
                  Tap any blue jersey on the pitch to spotlight their line
                </span>
              </div>
            )}

            {/* Collapsible Tactics & Tools Drawer (Progressive Disclosure) */}
            {showAdvancedTools && (
              <div className="flex flex-col gap-2 bg-[#F8FAFC] border border-[#CBD5E1] rounded-xl p-2.5 shrink-0 text-[10.5px]">
                {/* Drawing / Step-edit Tools */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="font-semibold text-[#64748B] mr-0.5">Canvas</span>
                    <button
                      type="button"
                      onClick={() => {
                        setTool('drag');
                        setPendingFromId(null);
                      }}
                      title="Drag any player or ball"
                      className={`h-7 px-2 rounded-lg text-[11px] font-semibold border flex items-center gap-1 cursor-pointer ${
                        tool === 'drag'
                          ? 'bg-[#EBF4FE] text-[#1558B0] border-[#62A9F1]'
                          : 'bg-white text-[#475569] border-[#CBD5E1]'
                      }`}
                    >
                      <Hand className="w-3.5 h-3.5" />
                      <span>Drag</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTool('link');
                        setPendingFromId(null);
                      }}
                      title="Link ball transfer between jerseys"
                      className={`h-7 px-2 rounded-lg text-[11px] font-semibold border flex items-center gap-1 cursor-pointer ${
                        tool === 'link'
                          ? 'bg-[#FEFCE8] text-[#854D0E] border-[#EAB308]'
                          : 'bg-white text-[#475569] border-[#CBD5E1]'
                      }`}
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>Link</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTool('arrow');
                        setPendingFromId(null);
                      }}
                      title="Draw arrow"
                      className={`h-7 px-2 rounded-lg text-[11px] font-semibold border flex items-center gap-1 cursor-pointer ${
                        tool === 'arrow'
                          ? 'bg-[#EBF4FE] text-[#1558B0] border-[#62A9F1]'
                          : 'bg-white text-[#475569] border-[#CBD5E1]'
                      }`}
                    >
                      <ArrowUpRight className="w-3.5 h-3.5" />
                      <span>Arrow</span>
                    </button>
                    {tool === 'arrow' && (
                      <>
                        {DRAW_COLORS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setDrawColor(c)}
                            className={`w-5 h-5 rounded-full border cursor-pointer ${
                              drawColor === c
                                ? 'border-[#0F172A] ring-2 ring-[#62A9F1]'
                                : 'border-[#CBD5E1]'
                            }`}
                            style={{ backgroundColor: c }}
                            aria-label={`Color ${c}`}
                          />
                        ))}
                        <button
                          type="button"
                          disabled={activeStepObj.drawings.length === 0}
                          onClick={() =>
                            updateFlatStep(activeFlatStepIdx, (s) => ({
                              ...s,
                              drawings: s.drawings.slice(0, -1),
                            }))
                          }
                          aria-label="Undo arrow"
                          className="h-7 w-7 rounded-lg bg-white border border-[#CBD5E1] disabled:opacity-40 flex items-center justify-center cursor-pointer"
                        >
                          <Undo2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>

                  {!droneTimeline && (
                    <button
                      type="button"
                      onClick={() => {
                        setSpatialSimEnabled(true);
                        setLoggedSpatialEvents([]);
                        setPlayTime(0);
                        setIsPlaying(true);
                      }}
                      className="h-7 px-2.5 rounded-lg bg-[#1558B0] text-white font-semibold cursor-pointer whitespace-nowrap"
                    >
                      15v15 Spatial Sim
                    </button>
                  )}
                  {droneTimeline && droneTimeline.phases.length === 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSpatialSimEnabled(false);
                        setLoggedSpatialEvents([]);
                        setIsPlaying(false);
                        setPlayTime(0);
                      }}
                      className="h-7 px-2 rounded-lg bg-white border border-[#CBD5E1] text-[#475569] font-semibold cursor-pointer"
                    >
                      Exit Sim
                    </button>
                  )}
                </div>

                {/* 15v15 Spatial Controls */}
                {droneTimeline && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#E2E8F0]">
                    {/* Attack Pod Structure */}
                    <div className="flex items-center gap-1">
                      <span className="font-semibold text-[#64748B] mr-0.5">Shape</span>
                      {(['1-3-3-1', '2-4-2'] as const).map((shape) => (
                        <button
                          key={shape}
                          type="button"
                          onClick={() => setAttackStructure(shape)}
                          className={`h-6 px-1.5 rounded font-mono-tabular font-semibold cursor-pointer ${
                            attackStructure === shape
                              ? 'bg-[#0F172A] text-white'
                              : 'bg-white border border-[#CBD5E1] text-[#475569]'
                          }`}
                        >
                          {shape}
                        </button>
                      ))}
                    </div>

                    {/* Defence System */}
                    <div className="flex items-center gap-1">
                      <span className="font-semibold text-[#64748B] mr-0.5">Def</span>
                      {(
                        [
                          { id: 'off', label: 'Off' },
                          { id: 'hold', label: 'Hold' },
                          { id: 'drift', label: 'Drift' },
                          { id: 'blitz', label: 'Blitz' },
                        ] as const
                      ).map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => setDroneDefence(mode.id)}
                          className={`h-6 px-1.5 rounded font-semibold cursor-pointer ${
                            droneDefence === mode.id ||
                            (mode.id === 'blitz' && droneDefence === 'rush')
                              ? 'bg-[#DC2626] text-white'
                              : 'bg-white border border-[#CBD5E1] text-[#475569]'
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>

                    {/* Ruck Tempo */}
                    <div className="flex items-center gap-1">
                      <span className="font-semibold text-[#64748B] mr-0.5">Ruck</span>
                      {(
                        [
                          { id: 'quick', label: '2.0s' },
                          { id: 'normal', label: '3.0s' },
                          { id: 'slow', label: '4.5s' },
                        ] as const
                      ).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setRuckTempo(t.id)}
                          className={`h-6 px-1.5 rounded font-mono-tabular font-semibold cursor-pointer ${
                            ruckTempo === t.id
                              ? 'bg-[#1558B0] text-white'
                              : 'bg-white border border-[#CBD5E1] text-[#475569]'
                          }`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>

                    {/* Live Spatial Event Triggers */}
                    <div className="flex items-center gap-1">
                      <span className="font-semibold text-[#64748B] mr-0.5">Event</span>
                      {(
                        [
                          { type: 'RUCK', label: 'Ruck' },
                          { type: 'PASS', label: 'Pass' },
                          { type: 'LINE_BREAK', label: 'Break' },
                          { type: 'TURNOVER', label: 'Turnover' },
                        ] as const
                      ).map((ev) => (
                        <button
                          key={ev.type}
                          type="button"
                          onClick={() => {
                            const triggerTime = Math.max(0.08, playTime);
                            setLoggedSpatialEvents((prev) => [
                              ...prev,
                              {
                                id: `ev-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                                timeSec: triggerTime,
                                type: ev.type as TimedSpatialEventType,
                              },
                            ]);
                            notify(`${ev.label} triggered at ${triggerTime.toFixed(1)}s`);
                            setIsPlaying(true);
                          }}
                          className="h-6 px-1.5 rounded font-semibold cursor-pointer bg-white border border-[#CBD5E1] text-[#0F172A] hover:border-[#1558B0]"
                        >
                          {ev.label}
                        </button>
                      ))}
                      {loggedSpatialEvents.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setLoggedSpatialEvents([]);
                            setPlayTime(0);
                          }}
                          className="h-6 px-1.5 rounded font-semibold cursor-pointer text-[#DC2626] underline"
                        >
                          Reset ({loggedSpatialEvents.length})
                        </button>
                      )}
                    </div>

                    {/* Trails & Player Mode */}
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowTrails((v) => !v)}
                        className={`h-6 px-2 rounded font-semibold cursor-pointer border ${
                          showTrails
                            ? 'bg-[#EBF4FE] border-[#62A9F1] text-[#1558B0]'
                            : 'bg-white border-[#CBD5E1] text-[#64748B]'
                        }`}
                      >
                        Trails
                      </button>
                      <select
                        aria-label="Player Mode spotlight jersey"
                        value={spotlightJersey ?? ''}
                        onChange={(e) =>
                          setSpotlightJersey(e.target.value ? Number(e.target.value) : null)
                        }
                        className="h-6 px-1.5 rounded border border-[#CBD5E1] bg-white text-[10.5px] font-semibold text-[#0F172A] cursor-pointer"
                      >
                        <option value="">Player Mode: Off</option>
                        {Array.from({ length: 15 }, (_, idx) => idx + 1).map((num) => (
                          <option key={num} value={num}>
                            Spotlight #{num}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {/* Beat Strip inside Tactics & Tools */}
                <div className="flex items-center gap-1.5 overflow-x-auto pt-1.5 border-t border-[#E2E8F0]">
                  <span className="font-semibold text-[#64748B] shrink-0">Beats</span>
                  {flatSteps.map((s, idx) => {
                    const isCurrent = isPlaying
                      ? evaluatedFrame.stepIndex === idx
                      : activeFlatStepIdx === idx;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => jumpToFlatStep(idx)}
                        className={`h-7 px-2 rounded-lg border text-[10.5px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          isCurrent
                            ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1] font-bold'
                            : 'bg-white text-[#475569] border-[#CBD5E1] hover:border-[#62A9F1]'
                        }`}
                      >
                        <span className="font-mono-tabular font-bold">{idx === 0 ? 'S' : idx}</span>
                        <span className="max-w-[120px] truncate">{s.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Player Mode Timing Cue & Live Role Banner */}
            {droneFrame && spotlightJersey !== null && (() => {
              const spotP = droneFrame.players.find((p) => p.jersey === spotlightJersey);
              const roleText = spotP?.dynamicRole ? formatDynamicRole(spotP.dynamicRole) : null;
              const staminaPct = typeof spotP?.stamina === 'number' ? Math.round(spotP.stamina * 100) : null;
              if (!droneFrame.spotlightCue && !roleText) return null;
              return (
                <div className="px-3 py-1 rounded-lg bg-[#FEF9C3] border border-[#FACC15] text-[11px] font-semibold text-[#713F12] flex items-center justify-between gap-2 shrink-0">
                  <span>
                    <span className="font-mono-tabular font-bold mr-1.5">
                      #{spotlightJersey}
                      {droneFrame.spotlightCue ? ` · P${droneFrame.spotlightCue.phaseNumber}` : ''}
                    </span>
                    {droneFrame.spotlightCue
                      ? `${droneFrame.spotlightCue.label} (${droneFrame.spotlightCue.role})`
                      : 'Off-ball spatial flow'}
                    {roleText ? ` · Role: ${roleText}` : ''}
                    {staminaPct !== null ? ` · Stamina ${staminaPct}%` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSpotlightJersey(null)}
                    className="text-[10.5px] underline cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              );
            })()}

            {tool === 'link' && !droneTimeline && (
              <div className="px-3 py-1.5 rounded-lg bg-[#FEFCE8] border border-[#FDE047] text-[11px] text-[#854D0E] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <span>
                  {activeFlatStepIdx === 0
                    ? 'Tap the jersey holding the ball to start.'
                    : pendingFromId
                      ? `From ${formatPlayerTag(pendingFromId)} — tap receiver jersey.`
                      : 'Tap passer, then receiver to update ball transfer.'}
                </span>
                {activeFlatStepIdx > 0 && (
                  <div className="flex items-center gap-1">
                    {TRANSFER_OPTIONS.map((tk) => (
                      <button
                        key={tk}
                        type="button"
                        onClick={() => setTransferKind(tk)}
                        className={`px-2 py-0.5 rounded font-semibold border cursor-pointer ${
                          transferKind === tk
                            ? 'bg-white border-[#EAB308] text-[#0D0D0D]'
                            : 'border-transparent text-[#854D0E] hover:bg-white/60'
                        }`}
                      >
                        {TRANSFER_LABELS[tk]}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Phase Script & Per-Player Action Builder */}
          <aside className="w-full lg:w-[370px] shrink-0 bg-white border border-[#E2E8F0] rounded-2xl p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col gap-3 lg:overflow-y-auto lg:max-h-full">
            {/* Phase Selector Tabs */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-[#E2E8F0] shrink-0">
              {phases.map((ph, idx) => {
                const hasGenerated = ph.steps.length > 0;
                const active = idx === activePhaseIdx;
                return (
                  <button
                    key={ph.id}
                    type="button"
                    onClick={() => {
                      setActivePhaseIdx(idx);
                      setGenError(null);
                      if (ph.steps.length > 0) {
                        const startIdx = getFlatStartIdxForPhase(idx);
                        jumpToFlatStep(startIdx + ph.steps.length - 1);
                      }
                    }}
                    className={`h-8 px-2.5 rounded-lg text-xs font-semibold border flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#181818] text-white border-[#181818]'
                        : hasGenerated
                          ? 'bg-[#EBF4FE] text-[#1558B0] border-[#9EC8F8]'
                          : 'bg-white text-[#475569] border-[#CBD5E1] hover:border-[#62A9F1]'
                    }`}
                  >
                    <span>Phase {idx + 1}</span>
                    {hasGenerated && <Check className="w-3 h-3" />}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => handleAddPhase()}
                className="h-8 px-2.5 rounded-lg bg-[#EBF4FE] border border-[#9EC8F8] hover:border-[#62A9F1] text-xs font-semibold text-[#1558B0] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>

            {activePhase && (
              <>
                {/* Input Mode Toggle: Describe Phase vs Voice vs By Player */}
                <div className="flex items-center justify-between gap-2 shrink-0">
                  <div className="flex-1 grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#F1F5F9]">
                    <button
                      type="button"
                      onClick={() => {
                        if (isRecordingVoice) handleCancelVoiceRecording();
                        updateActivePhase((ph) => ({
                          ...ph,
                          mode: 'text',
                        }));
                      }}
                      className={`h-8 px-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                        activePhase.mode === 'text'
                          ? 'bg-white text-[#1558B0] shadow-xs'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      Type
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateActivePhase((ph) => ({
                          ...ph,
                          mode: 'voice',
                        }))
                      }
                      className={`h-8 px-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap ${
                        activePhase.mode === 'voice'
                          ? 'bg-white text-[#1558B0] shadow-xs'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      <Mic className="w-3 h-3 shrink-0" />
                      <span>Voice</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (isRecordingVoice) handleCancelVoiceRecording();
                        updateActivePhase((ph) => ({
                          ...ph,
                          mode: 'players',
                        }));
                      }}
                      className={`h-8 px-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                        activePhase.mode === 'players'
                          ? 'bg-white text-[#1558B0] shadow-xs'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      By Player
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (isRecordingVoice) handleCancelVoiceRecording();
                      handleRemovePhase(activePhaseIdx);
                    }}
                    title={`Delete Phase ${activePhaseIdx + 1}`}
                    aria-label={`Delete Phase ${activePhaseIdx + 1}`}
                    className="h-9 w-9 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#FCA5A5] hover:bg-[#FEF2F2] text-[#64748B] hover:text-[#DC2626] flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* One-Tap Starter Templates (shown only on blank Phase 1 so existing plays are never overwritten) */}
                {(activePhase.mode === 'text' || activePhase.mode === 'voice') &&
                  activePhaseIdx === 0 &&
                  !activePhase.description.trim() &&
                  phases.every((p) => p.steps.length === 0) && (
                  <div className="flex flex-col gap-2 shrink-0">
                    <div>
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-[#64748B] mb-1">
                        Try a Starter Play
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {STARTER_TEMPLATES.map((tpl) => (
                          <button
                            key={tpl.id}
                            type="button"
                            onClick={() => handleApplyStarterTemplate(tpl)}
                            className="h-7 px-2 rounded-lg bg-[#EBF4FE] hover:bg-[#DBEAFE] border border-[#9EC8F8] text-[10.5px] font-semibold text-[#1558B0] cursor-pointer whitespace-nowrap transition-colors"
                          >
                            {tpl.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Describe Phase Mode (Text) */}
                {activePhase.mode === 'text' ? (
                  <div className="flex flex-col gap-2">
                    <label
                      htmlFor="phase-desc-textarea"
                      className="text-xs font-semibold text-[#475569]"
                    >
                      Phase {activePhaseIdx + 1} Instructions
                    </label>
                    <textarea
                      id="phase-desc-textarea"
                      rows={4}
                      value={activePhase.description}
                      onChange={(e) =>
                        updateActivePhase((ph) => ({ ...ph, description: e.target.value }))
                      }
                      placeholder={
                        activePhaseIdx === 0
                          ? 'e.g. From the lineout, 9 receives off the top from the jumper, 9 plays 6 in the vacuum, 7 and 12 clean to create a ruck just outside the 15m.'
                          : activePhaseIdx === 1
                            ? 'e.g. 4, 5, 3 come around the corner, 5 gets the ball off 9 to set up the 2nd ruck.'
                            : 'e.g. 10, 13 and 15 sweep blind, 2 runs short off 9, 9 passes behind his back to 10, 13 runs short off 10, 10 plays 15 behind 13.'
                      }
                      className="w-full p-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] focus:bg-white focus:border-[#1A6FC4] focus:ring-2 focus:ring-[#62A9F1]/25 focus:outline-none text-xs text-[#0F172A] placeholder:text-[#94A3B8] leading-relaxed resize-y"
                    />
                    <div className="flex flex-wrap gap-1">
                      {QUICK_MOVE_CHIPS.map((chip) => (
                        <button
                          key={chip.label}
                          type="button"
                          onClick={() => handleAppendMoveChip(chip.snippet)}
                          className="h-6 px-2 rounded-md bg-white hover:bg-[#F1F5F9] border border-[#CBD5E1] text-[10px] font-semibold text-[#334155] cursor-pointer whitespace-nowrap"
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>
                    {(() => {
                      const suggestions = findRugbySuggestions(activePhase.description);
                      if (suggestions.length === 0) return null;
                      return (
                        <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#FFFBEB] border border-[#FCD34D] text-[10.5px] text-[#92400E]">
                          {suggestions.map((s) => (
                            <button
                              key={`${s.wrong}-${s.suggestion}`}
                              type="button"
                              onClick={() => {
                                const re = new RegExp(
                                  `\\b${s.wrong.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`,
                                  'i',
                                );
                                const fixed = activePhase.description.replace(re, s.suggestion);
                                updateActivePhase((ph) => ({ ...ph, description: fixed }));
                                notify(`Replaced "${s.wrong}" → "${s.suggestion}"`);
                              }}
                              className="px-1.5 py-0.5 rounded bg-white border border-[#F59E0B] font-semibold hover:bg-[#FEF3C7] cursor-pointer"
                            >
                              Did you mean &ldquo;{s.suggestion}&rdquo; for &ldquo;{s.wrong}&rdquo;?
                            </button>
                          ))}
                        </div>
                      );
                    })()}
                  </div>
                ) : activePhase.mode === 'voice' ? (
                  /* Voice Command Mode */
                  <div className="flex flex-col gap-2.5">
                    <div className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col gap-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#0F172A]">
                          Push-to-Talk Rugby Voice
                        </span>
                        {isRecordingVoice && (
                          <span className="inline-flex items-center gap-1.5 font-mono-tabular text-[11px] font-bold text-[#DC2626]">
                            <span className="w-2 h-2 rounded-full bg-[#DC2626] animate-pulse" />
                            {`${String(Math.floor(voiceSeconds / 60)).padStart(2, '0')}:${String(
                              voiceSeconds % 60,
                            ).padStart(2, '0')}`}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {isRecordingVoice ? (
                          <>
                            <button
                              type="button"
                              onClick={handleStopVoiceRecording}
                              className="flex-1 min-h-14 px-4 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-white text-sm font-display font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-sm"
                            >
                              <Square className="w-4 h-4 fill-current" />
                              <span>Stop & Build Chips</span>
                            </button>
                            <button
                              type="button"
                              onClick={handleCancelVoiceRecording}
                              className="min-h-14 px-3 rounded-xl bg-white border border-[#CBD5E1] hover:border-[#62A9F1] text-xs font-semibold text-[#475569] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={handleStartVoiceRecording}
                            className="w-full min-h-14 px-4 rounded-xl bg-[#EBF4FE] hover:bg-[#DBEAFE] border-2 border-[#62A9F1] text-[#0F172A] text-sm font-display font-bold flex items-center justify-center gap-2.5 cursor-pointer transition-colors shadow-xs"
                          >
                            <Mic className="w-5 h-5 text-[#1A6FC4]" />
                            <span>
                              {voiceParsedPlay
                                ? 'Tap to Speak Play or Live Edit'
                                : 'Push to Talk — Speak Play'}
                            </span>
                          </button>
                        )}
                      </div>

                      {isRecordingVoice && (
                        <div
                          className="flex items-center justify-center gap-1 py-1.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA]"
                          aria-live="polite"
                        >
                          {[0, 150, 300, 150, 0].map((delay, i) => (
                            <span
                              key={i}
                              className="w-1 rounded-full bg-[#DC2626] animate-pulse"
                              style={{
                                height: i === 2 ? '16px' : i === 1 || i === 3 ? '12px' : '8px',
                                animationDelay: `${delay}ms`,
                              }}
                            />
                          ))}
                          <span className="ml-1.5 text-[11px] font-semibold text-[#B91C1C]">
                            Listening locally on your device…
                          </span>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475569]">
                        <label className="flex items-center gap-1.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={autoBuildAfterVoice}
                            onChange={(e) => setAutoBuildAfterVoice(e.target.checked)}
                            className="accent-[#1A6FC4]"
                          />
                          <span>Auto-apply when I stop</span>
                        </label>
                        {activePhase.description.trim().length > 0 && (
                          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-white border border-[#E2E8F0]">
                            <button
                              type="button"
                              onClick={() => setVoiceAppendMode(false)}
                              className={`px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                                !voiceAppendMode
                                  ? 'bg-[#EBF4FE] text-[#1558B0]'
                                  : 'text-[#64748B]'
                              }`}
                            >
                              Replace
                            </button>
                            <button
                              type="button"
                              onClick={() => setVoiceAppendMode(true)}
                              className={`px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                                voiceAppendMode
                                  ? 'bg-[#EBF4FE] text-[#1558B0]'
                                  : 'text-[#64748B]'
                              }`}
                            >
                              Append
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="phase-voice-transcript"
                          className="text-[11px] font-semibold text-[#475569]"
                        >
                          Live Transcript (editable)
                        </label>
                        {activePhase.description.trim().length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const rawParsed = parseRugbyVoicePlay(activePhase.description);
                              const nextParsed = mergeParsedVoicePhase(
                                voiceParsedPlay,
                                rawParsed,
                                activePhaseIdx,
                              );
                              if (voiceParsedPlay) {
                                setVoiceHistory((h) => [...h.slice(-9), voiceParsedPlay]);
                              }
                              setVoiceParsedPlay(nextParsed);
                              setVoiceEditFeedback(null);
                              notify(
                                activePhaseIdx > 0 && voiceParsedPlay
                                  ? `Updated Phase ${activePhaseIdx + 1} (${nextParsed.phases.length} total phases)`
                                  : `Parsed ${nextParsed.phases.length} phase${
                                      nextParsed.phases.length === 1 ? '' : 's'
                                    } into chips`,
                              );
                            }}
                            className="text-[10.5px] font-bold text-[#1A6FC4] hover:underline cursor-pointer"
                          >
                            Parse to Chips
                          </button>
                        )}
                      </div>
                      <textarea
                        id="phase-voice-transcript"
                        rows={3}
                        value={activePhase.description}
                        onChange={(e) =>
                          updateActivePhase((ph) => ({ ...ph, description: e.target.value }))
                        }
                        placeholder='Speak or paste: "Scrum on the left, backline set flat, defenders drifting. 9 plays 10. 10 plays 12 who runs a short line off 10 and sets up a ruck in midfield with 6 and 8 cleaning."'
                        className="w-full p-2.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] focus:bg-white focus:border-[#1A6FC4] focus:ring-2 focus:ring-[#62A9F1]/25 focus:outline-none text-xs text-[#0F172A] placeholder:text-[#94A3B8] leading-relaxed resize-y"
                      />
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {QUICK_MOVE_CHIPS.map((chip) => (
                          <button
                            key={chip.label}
                            type="button"
                            onClick={() => handleAppendMoveChip(chip.snippet)}
                            className="h-6 px-2 rounded-md bg-white hover:bg-[#F1F5F9] border border-[#CBD5E1] text-[10px] font-semibold text-[#334155] cursor-pointer whitespace-nowrap"
                          >
                            {chip.label}
                          </button>
                        ))}
                      </div>
                      {(() => {
                        const suggestions = findRugbySuggestions(activePhase.description);
                        if (suggestions.length === 0) return null;
                        return (
                          <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#FFFBEB] border border-[#FCD34D] text-[10.5px] text-[#92400E]">
                            {suggestions.map((s) => (
                              <button
                                key={`${s.wrong}-${s.suggestion}`}
                                type="button"
                                onClick={() => {
                                  const re = new RegExp(
                                    `\\b${s.wrong.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`,
                                    'i',
                                  );
                                  const fixed = activePhase.description.replace(re, s.suggestion);
                                  updateActivePhase((ph) => ({ ...ph, description: fixed }));
                                  notify(`Replaced "${s.wrong}" → "${s.suggestion}"`);
                                }}
                                className="px-1.5 py-0.5 rounded bg-white border border-[#F59E0B] font-semibold hover:bg-[#FEF3C7] cursor-pointer"
                              >
                                Did you mean &ldquo;{s.suggestion}&rdquo; for &ldquo;{s.wrong}&rdquo;?
                              </button>
                            ))}
                          </div>
                        );
                      })()}
                    </div>

                    {voiceParsedPlay && voiceParsedPlay.phases.length > 0 && (
                      <>
                        <VoiceActionChips
                          play={voiceParsedPlay}
                          canUndo={voiceHistory.length > 0}
                          editFeedback={voiceEditFeedback}
                          onUpdatePlay={(next, summary) => {
                            setVoiceHistory((h) => [...h.slice(-9), voiceParsedPlay]);
                            setVoiceParsedPlay(next);
                            setVoiceEditFeedback(summary);
                          }}
                          onRunVoiceEdit={handleRunVoiceEdit}
                          onUndo={() => {
                            if (voiceHistory.length === 0) return;
                            const prev = voiceHistory[voiceHistory.length - 1];
                            setVoiceHistory((h) => h.slice(0, -1));
                            setVoiceParsedPlay(prev);
                            setVoiceEditFeedback('Undid last change.');
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => handleApplyVoiceChipsToPitch()}
                          className="w-full h-10 rounded-xl bg-[#1A6FC4] hover:bg-[#1558B0] text-white text-xs font-display font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-xs"
                        >
                          <Check className="w-4 h-4" />
                          <span>Apply Chips to Pitch</span>
                        </button>
                      </>
                    )}
                  </div>
                ) : (
                  /* Per-Player Boxes Mode */
                  <div className="flex flex-col gap-2">
                    <input
                      type="text"
                      value={activePhase.description}
                      onChange={(e) =>
                        updateActivePhase((ph) => ({ ...ph, description: e.target.value }))
                      }
                      placeholder="Optional overall phase cue (e.g. Quick ruck ball blind)"
                      aria-label="Optional overall phase cue"
                      className="h-9 px-2.5 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] focus:bg-white focus:border-[#1A6FC4] focus:outline-none text-xs text-[#0F172A] placeholder:text-[#94A3B8]"
                    />
                    <p className="text-[11px] text-[#64748B]">
                      Write each player’s role or cue for this phase. Leave blank if no specific note
                      is needed.
                    </p>
                    <div className="flex flex-col gap-1.5 max-h-[280px] overflow-y-auto pr-1">
                      {Array.from({ length: 15 }, (_, idx) => idx + 1).map((jersey) => (
                        <div key={jersey} className="flex items-center gap-2">
                          <span
                            title={POSITION_NAMES[jersey]}
                            className="w-8 h-8 rounded-lg bg-[#62A9F1]/20 border border-[#62A9F1]/50 font-mono-tabular text-xs font-bold text-[#0F172A] flex items-center justify-center shrink-0"
                          >
                            #{jersey}
                          </span>
                          <input
                            type="text"
                            value={activePhase.playerInstructions[String(jersey)] ?? ''}
                            onChange={(e) =>
                              updateActivePhase((ph) => ({
                                ...ph,
                                playerInstructions: {
                                  ...ph.playerInstructions,
                                  [String(jersey)]: e.target.value,
                                },
                              }))
                            }
                            placeholder={`${POSITION_NAMES[jersey]} — optional note`}
                            aria-label={`Player ${jersey} instruction`}
                            className="flex-1 h-8 px-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] focus:bg-white focus:border-[#1A6FC4] focus:outline-none text-xs text-[#0F172A] placeholder:text-[#94A3B8]"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Manual Phase Action Button */}
                <div className="flex flex-col gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={isRecordingVoice}
                    onClick={() => handleSaveManualPhase()}
                    className="w-full h-10 rounded-xl bg-[#181818] hover:bg-[#0D0D0D] disabled:opacity-60 text-white text-xs font-display font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-xs"
                  >
                    {activePhase.steps.length > 0 ? (
                      <>
                        <Check className="w-4 h-4 text-[#62A9F1]" />
                        <span>Apply Instructions to Phase {activePhaseIdx + 1}</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-4 h-4 text-[#62A9F1]" />
                        <span>
                          {activePhase.description.trim().length > 0 ||
                          Object.values(activePhase.playerInstructions).some(
                            (v) => v.trim().length > 0,
                          )
                            ? `Apply & Add Phase ${activePhaseIdx + 1}`
                            : `Add Phase ${activePhaseIdx + 1} to Pitch`}
                        </span>
                      </>
                    )}
                  </button>

                  {activePhase.lastSummary && (
                    <div className="px-3 py-2 rounded-xl bg-[#EBF4FE] border border-[#BFDBFE] text-[11px] text-[#1E3A5F] leading-snug">
                      {activePhase.lastSummary}
                    </div>
                  )}

                  {activePhase.lastVoiceCorrections && activePhase.lastVoiceCorrections.length > 0 && (
                    <div className="px-3 py-1.5 rounded-xl bg-[#F0F9FF] border border-[#BAE6FD] text-[10.5px] text-[#0C4A6E] leading-snug">
                      <span className="font-semibold">Voice cleaned:</span>{' '}
                      {activePhase.lastVoiceCorrections.join(' · ')}
                    </div>
                  )}

                  {activePhase.lastWarning && (
                    <div className="px-3 py-2 rounded-xl bg-[#FEFCE8] border border-[#FDE047] text-[11px] text-[#854D0E] leading-snug">
                      {activePhase.lastWarning}
                    </div>
                  )}

                  {activePhase.lastClauses && activePhase.lastClauses.length > 0 && (
                    <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] divide-y divide-[#E2E8F0] overflow-hidden">
                      <div className="px-3 py-1.5 bg-white text-[10px] font-bold uppercase tracking-wider text-[#64748B] flex items-center justify-between">
                        <span>Phrase breakdown</span>
                        <span>
                          {activePhase.lastClauses.filter((c) => c.status === 'understood').length}/
                          {activePhase.lastClauses.length} matched
                        </span>
                      </div>
                      <ul className="max-h-40 overflow-y-auto divide-y divide-[#E2E8F0]">
                        {activePhase.lastClauses.map((clause, cIdx) => {
                          const ok = clause.status === 'understood';
                          return (
                            <li
                              key={`${cIdx}-${clause.raw.slice(0, 12)}`}
                              className={`px-3 py-1.5 text-[11px] leading-snug flex items-start gap-2 ${
                                ok ? 'text-[#0F172A]' : 'bg-[#FEFCE8]/70 text-[#854D0E]'
                              }`}
                            >
                              <span
                                className={`mt-0.5 w-3.5 h-3.5 rounded-full shrink-0 flex items-center justify-center text-[9px] font-bold ${
                                  ok
                                    ? 'bg-[#DCFCE7] text-[#15803D]'
                                    : 'bg-[#FEF08A] text-[#854D0E]'
                                }`}
                                aria-hidden="true"
                              >
                                {ok ? '✓' : '!'}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="font-medium break-words">“{clause.raw}”</div>
                                <div
                                  className={`text-[10.5px] ${
                                    ok ? 'text-[#475569]' : 'text-[#A16207]'
                                  }`}
                                >
                                  {clause.note}
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}

                  {!activePhase.lastSummary && (
                    <p className="px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-[11px] text-[#475569] leading-snug">
                      Speak or type normal rugby phrases — units (<strong className="text-[#0F172A]">locks</strong>,{' '}
                      <strong className="text-[#0F172A]">back row</strong>, <strong className="text-[#0F172A]">midfield</strong>),{' '}
                      <strong className="text-[#0F172A]">blindside / openside</strong>,{' '}
                      <strong className="text-[#0F172A]">skip / screen passes</strong>, and{' '}
                      <strong className="text-[#0F172A]">ruck cleanouts</strong>. You’ll see a phrase-by-phrase check after applying, and can always fine-tune with <strong className="text-[#0F172A]">Drag</strong>, <strong className="text-[#0F172A]">Link</strong>, or <strong className="text-[#0F172A]">Arrows</strong>.
                    </p>
                  )}

                  {activePhase.mode === 'voice' && activePhase.steps.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleAddPhase('voice')}
                      className="w-full h-9 rounded-xl bg-[#EBF4FE] hover:bg-[#DBEAFE] border border-[#9EC8F8] text-[#1558B0] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Mic className="w-3.5 h-3.5" />
                      <span>+ Record Phase {phases.length + 1}</span>
                    </button>
                  )}
                </div>

                {genError && (
                  <p
                    role="alert"
                    className="px-3 py-2 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs font-medium text-[#DC2626]"
                  >
                    {genError}
                  </p>
                )}

                {/* Overall Coaching Notes */}
                <div className="mt-auto pt-2 border-t border-[#E2E8F0]">
                  <label
                    htmlFor="designer-notes"
                    className="block text-[11px] font-semibold text-[#64748B] mb-1"
                  >
                    Play Summary Notes
                  </label>
                  <textarea
                    id="designer-notes"
                    rows={2}
                    value={playNotes}
                    onChange={(e) => setPlayNotes(e.target.value.slice(0, 180))}
                    placeholder="Key timing cues or reminders for players..."
                    className="w-full p-2 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] focus:bg-white focus:border-[#1A6FC4] focus:outline-none text-xs text-[#0F172A] placeholder:text-[#94A3B8] resize-none"
                  />
                </div>
              </>
            )}
          </aside>
        </div>
      )}

      {/* VIEW 3: Saved Custom Plays Library */}
      {view === 'saved' && (
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
          <div className="max-w-5xl mx-auto">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="font-display font-bold text-sm text-[#0F172A]">
                Saved Plays ({customPlays.length})
              </h3>
              <span className="text-[11px] text-[#64748B]">
                Saved on this device · export Video or Run Live to share with your squad
              </span>
            </div>
            {customPlays.length === 0 ? (
              <div className="py-16 px-4 text-center bg-white border border-[#E2E8F0] rounded-2xl flex flex-col items-center gap-3">
                <p className="font-display font-bold text-base text-[#0F172A]">
                  No designed plays saved yet
                </p>
                <p className="text-xs text-[#64748B] max-w-sm">
                  Set up your canvas in Step 1, add your own phase notes via text or voice, drag
                  players into place, and save it here to load onto the live board anytime.
                </p>
                <button
                  type="button"
                  onClick={() => setView('setup')}
                  className="h-10 px-4 rounded-xl bg-[#62A9F1] hover:bg-[#4B97E8] text-[#0D0D0D] text-xs font-bold cursor-pointer"
                >
                  Create Your First Play
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {customPlays.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-2xl bg-white border border-[#E2E8F0] p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col gap-3"
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-32 shrink-0">
                        <MiniPlayPreview play={p} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <h3 className="font-display font-bold text-sm text-[#0F172A] truncate">
                          {p.name}
                        </h3>
                        <p className="text-[11px] text-[#64748B] mt-0.5">
                          {FORMATION_LABELS[p.anchorConfig.formation]} ·{' '}
                          {ZONE_LABELS[p.anchorConfig.zone]} ·{' '}
                          <span className="font-mono-tabular">{p.steps.length} steps</span>
                        </p>
                        {p.notes && (
                          <p className="text-[11px] text-[#475569] mt-1 line-clamp-2">{p.notes}</p>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => handleOpenSavedPlay(p)}
                        className="h-9 px-3 rounded-lg bg-[#62A9F1] hover:bg-[#4B97E8] text-[#0D0D0D] text-xs font-bold cursor-pointer"
                      >
                        Edit in Designer
                      </button>
                      <button
                        type="button"
                        onClick={() => setReviewModalPlay(p)}
                        className="h-9 px-3 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] text-xs font-semibold text-[#0F172A] flex items-center gap-1 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 text-[#1A6FC4]" />
                        Watch
                      </button>
                      {onLoadToPitch && (
                        <button
                          type="button"
                          onClick={() => onLoadToPitch(p, true)}
                          className="h-9 px-3 rounded-lg bg-[#EBF4FE] border border-[#9EC8F8] text-xs font-semibold text-[#1558B0] flex items-center gap-1 cursor-pointer"
                        >
                          <Radio className="w-3.5 h-3.5" />
                          Run Live
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(p)}
                        aria-label={`Delete ${p.name}`}
                        className="ml-auto h-9 w-9 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#FCA5A5] hover:bg-[#FEF2F2] text-[#64748B] hover:text-[#DC2626] flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {reviewModalPlay && (
        <PlaySequenceModal
          play={reviewModalPlay}
          mode="review"
          onClose={() => setReviewModalPlay(null)}
        />
      )}

      {deleteTarget && (
        <PlayConfirmDialog
          title={`Delete "${deleteTarget.name}"?`}
          description="This permanently removes this play from your device."
          confirmLabel="Delete Play"
          destructive
          onConfirm={() => {
            const next = customPlays.filter((p) => p.id !== deleteTarget.id);
            saveLocalCustomPlays(next);
            setCustomPlays(next);
            if (editingPlayId === deleteTarget.id) setEditingPlayId(null);
            setDeleteTarget(null);
            notify(`Deleted "${deleteTarget.name}"`);
          }}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
};
