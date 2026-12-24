export const ROOM_PIN_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const PITCH_BOUNDS = {
  MIN_X: 0.04,
  MAX_X: 0.96,
  MIN_Y: 0.04,
  MAX_Y: 0.96,
  DEAD_BALL_LEFT: 0.03,
  DEAD_BALL_RIGHT: 0.97,
  TOUCH_TOP: 0.05,
  TOUCH_BOTTOM: 0.95,
  TRY_LEFT: 0.10,
  TRY_RIGHT: 0.90,
  FIVE_M_LEFT: 0.14,
  FIVE_M_RIGHT: 0.86,
  TWENTY_TWO_LEFT: 0.276,
  TWENTY_TWO_RIGHT: 0.724,
  TEN_M_LEFT: 0.42,
  TEN_M_RIGHT: 0.58,
  HALFWAY: 0.50,
  TRAM_TOP_5: 0.12,
  TRAM_TOP_15: 0.26,
  TRAM_BOTTOM_15: 0.74,
  TRAM_BOTTOM_5: 0.88,
  GOALPOST_TOP_Y: 0.45,
  GOALPOST_BOTTOM_Y: 0.55,
} as const;

export const COLORS = {
  BLACK_DEEP: '#0D0D0D',
  BLACK_CARD: '#181818',
  BLACK_SURFACE: '#222222',
  BLACK_BORDER: '#2E2E2E',
  BLACK_BORDER_BRIGHT: '#424242',
  LOGO_BLUE: '#62A9F1',
  LOGO_BLUE_LIGHT: '#85BEFA',
  LOGO_BLUE_MUTED: '#BFDBFE',
  TEXT: '#FFFFFF',
  TEXT_SUBTLE: '#E4E4E7',
  ALERT: '#F87171',
  TURF_SURROUND: '#0B3D20',
  TURF_STRIPE_LIGHT: '#15803D',
  TURF_STRIPE_DARK: '#166534',
  HOME_JERSEY: '#62A9F1',
  HOME_NUMBER: '#0D0D0D',
  AWAY_JERSEY: '#EF4444',
  AWAY_NUMBER: '#FFFFFF',
  GOLD: '#FACC15',
} as const;

export type TeamSide = 'home' | 'away';
export type UserRole = 'player' | 'coach';
export type RoomMode = 'LIVE' | 'PAUSED' | 'REPLAY';

export type FormationType =
  | 'kickoff'
  | 'scrum_center'
  | 'scrum_left'
  | 'scrum_right'
  | 'lineout_left'
  | 'lineout_right'
  | 'dropout_22'
  | 'dropout_goalline'
  | 'open_play_left'
  | 'open_play_center'
  | 'open_play_right';

export type FieldZone =
  | 'own5'
  | 'own22'
  | 'own10'
  | 'halfway'
  | 'opp10'
  | 'opp22'
  | 'opp5';
export type LineoutSize = 3 | 4 | 5 | 6 | 7;
export type DrawingColor = '#FACC15' | '#62A9F1' | '#EF4444' | '#FFFFFF';

export interface PitchPlayer {
  id: string; // e.g. 'home-10' or 'away-7'
  team: TeamSide;
  jersey: number; // 1..15
  x: number;
  y: number;
  vx: number;
  vy: number;
  controlledByClientId: string | null;
  controllerName: string | null;
}

export interface BallState {
  x: number;
  y: number;
  z: number; // 0 = ground, >0 = airborne arc height (0..1)
  carrierId: string | null;
  flight: {
    kind: 'pass' | 'kick';
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    progress: number; // 0..1
    durationSec: number;
    peakZ: number;
    throwerId: string | null;
    targetId?: string | null;
  } | null;
}

export interface ArrowDrawing {
  id: string;
  kind: 'arrow';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: DrawingColor;
}

export interface StrokeDrawing {
  id: string;
  kind: 'stroke';
  points: Array<{ x: number; y: number }>;
  color: DrawingColor;
}

export type TelestratorDrawing = ArrowDrawing | StrokeDrawing;

export interface ConnectedMember {
  clientId: string;
  name: string;
  role: UserRole;
  team: TeamSide | null;
  jersey: number | null; // null = Observer
  micOn: boolean;
  soundOn: boolean;
}

export interface ReplaySnapshot {
  tick: number;
  timestampMs: number;
  players: PitchPlayer[];
  ball: BallState;
  drawings: TelestratorDrawing[];
}

export interface RoomConfig {
  twoTeams: boolean;
  playersPerTeam: number; // 1..15
  formation: FormationType;
  zone: FieldZone;
  lineoutSize: LineoutSize;
  customLineoutNumbers?: number[]; // front-to-back sequence from [1,3,4,5,6,7,8]
}

export interface RoomStatePayload {
  pin: string;
  mode: RoomMode;
  muteAll: boolean;
  recording: boolean;
  recordFrameCount: number;
  maxRecordFrames: number;
  replayIndex: number;
  replayPlaying: boolean;
  config: RoomConfig;
  players: PitchPlayer[];
  ball: BallState;
  drawings: TelestratorDrawing[];
  members: ConnectedMember[];
  tvAudioListeners?: number;
  lastSoundEvent?: {
    id: number;
    type: 'whistle' | 'pass' | 'kick' | 'pickup';
  } | null;
}

export type PlayCategory =
  | 'scrum'
  | 'lineout'
  | 'kickoff'
  | 'dropout_22'
  | 'dropout_goalline'
  | 'open_play';

export type BallTransferKind =
  | 'none'
  | 'carry'
  | 'pass'
  | 'throw'
  | 'kick'
  | 'ruck_recycle';

export interface BallTransfer {
  kind: BallTransferKind;
  fromPlayerId: string | null;
  toPlayerId: string | null;
  peakZ: number;
}

export interface PlayStepPlayer {
  id: string; // e.g. 'home-7'
  team: TeamSide;
  jersey: number;
  x: number;
  y: number;
  /** Optional curved run shape for this step transition ('corner' arcs deep, then straightens onto the ball). */
  pathStyle?: 'corner';
}

export interface PlayStepBall {
  x: number;
  y: number;
  carrierId: string | null;
}

export interface PlayStep {
  id: string;
  label: string;
  durationSec: number; // 0.4..5.0
  players: PlayStepPlayer[];
  ball: PlayStepBall;
  ballTransfer: BallTransfer | null;
  drawings: TelestratorDrawing[];
  notes?: string;
  playerNotes?: Record<string, string>;
}

export interface TacticalPlay {
  id: string;
  name: string;
  category: PlayCategory;
  notes: string;
  source: 'builtin' | 'custom';
  createdAt: string;
  updatedAt: string;
  anchorConfig: RoomConfig;
  steps: PlayStep[];
}

export interface PlaybookEnvelope {
  version: 2;
  updatedAt: string;
  plays: TacticalPlay[];
}

// Client -> Server WebSocket messages
export type ClientMessage =
  | { type: 'host:create_or_attach'; pin?: string }
  | {
      type: 'member:join';
      pin: string;
      createRoom?: boolean;
      name: string;
      role: UserRole;
      passcode?: string;
      team: TeamSide | null;
      jersey: number | null;
    }
  | {
      type: 'member:select_jersey';
      team: TeamSide | null;
      jersey: number | null;
    }
  | { type: 'member:audio_state'; micOn: boolean; soundOn: boolean }
  | { type: 'host:sound_state'; soundOn: boolean }
  | { type: 'member:voice_chunk'; sampleRate: number; pcmBase64: string }
  | { type: 'player:move'; vx: number; vy: number }
  | { type: 'player:pass'; direction: 'left' | 'right' }
  | { type: 'player:kick'; aimX: number; aimY: number }
  | { type: 'player:tap_pitch'; x: number; y: number }
  | { type: 'coach:set_paused'; paused: boolean }
  | { type: 'coach:set_mute_all'; muteAll: boolean }
  | { type: 'coach:drag_entity'; entityType: 'player' | 'ball'; id?: string; x: number; y: number }
  | { type: 'coach:add_drawing'; drawing: TelestratorDrawing }
  | { type: 'coach:undo_drawing' }
  | { type: 'coach:clear_drawings' }
  | { type: 'coach:update_config'; config: Partial<RoomConfig>; resetPositions?: boolean }
  | { type: 'coach:reset_formation' }
  | {
      type: 'coach:load_play';
      config: RoomConfig;
      players: PlayStepPlayer[];
      ball: PlayStepBall;
      drawings: TelestratorDrawing[];
      sequenceFrames?: Array<{
        players: PlayStepPlayer[];
        ball: PlayStepBall & { z: number };
        drawings: TelestratorDrawing[];
      }>;
      autoPlay?: boolean;
    }
  | { type: 'coach:record_start' }
  | { type: 'coach:record_stop' }
  | { type: 'coach:replay_enter' }
  | { type: 'coach:replay_exit' }
  | { type: 'coach:replay_toggle_play'; playing: boolean }
  | { type: 'coach:replay_scrub'; index: number }
  | { type: 'rtc:signal'; targetClientId: string; signal: unknown }
  | { type: 'ping' };

// Server -> Client WebSocket messages
export type ServerMessage =
  | {
      type: 'room:attached';
      pin: string;
      clientId: string;
      isHost: boolean;
      role: UserRole | 'host';
    }
  | { type: 'room:state'; state: RoomStatePayload }
  | { type: 'room:error'; message: string; code?: string }
  | { type: 'rtc:signal'; fromClientId: string; signal: unknown }
  | { type: 'member:voice_chunk'; fromClientId: string; sampleRate: number; pcmBase64: string }
  | { type: 'pong' };
