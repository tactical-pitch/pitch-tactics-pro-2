import type { PlayStep, PlayStepPlayer } from './types';
import {
  buildLineBezier,
  buildSmoothArcBezier,
  clamp,
  clampToPitch,
  computeDecoyHesitationFactor,
  computeLeadIntercept,
  computePassFlightDuration,
  depthAttackEase,
  distMeters,
  evalCubicBezier,
  evaluateBallArcZ,
  evaluateGrubberProgress,
  getPlayerSpeedProfile,
  KICK_PROFILES,
  kinematicEase,
  metersToNormX,
  metersToNormY,
  NORM_PER_METER_X,
  NORM_PER_METER_Y,
  PRE_RELEASE_DEFAULT_SEC,
  RUCK_CLEANER_MIN_SEC,
  RUCK_LEG_DRIVE_SEC,
  RUCK_TEMPO_SECONDS,
  type BallFlightPhysicsKind,
  type CubicBezier2D,
  type KickPhysicsKind,
  type PassPhysicsKind,
  type RuckTempoMode,
  type Vec2,
  DEFENDER_DECOY_HESITATION_SEC,
} from './rugbyPhysics';
import {
  applyUserLoggedEvent,
  createSpatialMatchState,
  normToSpatial,
  spatialToNorm,
  spatialVelToNorm,
  stepSimulationTick,
  updateTacticalAnchors,
  type AttackStructure,
  type DefenseSystem,
  type DynamicRole,
  type GamePhase,
  type MatchState,
} from './rugbySpatialEngine';
import {
  getPitchLocationContext,
  type PitchLocationContext,
} from './pitchMemoryBank';
import type { RugbyAction, RuckAnchor, VoiceParsedPlay } from './rugbyVoiceParser';

export type DroneDefenceMode = 'off' | 'hold' | 'drift' | 'rush' | 'blitz';

export type TimedSpatialEventType = 'RUCK' | 'PASS' | 'LINE_BREAK' | 'TURNOVER';

export interface TimedSpatialEvent {
  id: string;
  timeSec: number;
  type: TimedSpatialEventType;
}

export interface SpatialAgentSnapshot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  speedMps: number;
  headingRad: number;
  dynamicRole: DynamicRole;
  stamina: number;
  isLocked: boolean;
  isHesitating: boolean;
  userLocked: boolean;
}

export interface SpatialTimelineSnapshot {
  timeSec: number;
  phase: GamePhase;
  possession: 'A' | 'B';
  gainlineX: number; // normalized app pitch x
  ballX: number;
  ballY: number;
  ballCarrierId: string | null;
  ruckPos: Vec2 | null;
  home: Record<number, SpatialAgentSnapshot>;
  away: Record<number, SpatialAgentSnapshot>;
}

export interface PlayerMotionSegment {
  startSec: number;
  endSec: number;
  bezier: CubicBezier2D;
  ease: 'kinematic' | 'depth' | 'sprint' | 'jog';
  role: string;
  isDecoy?: boolean;
  /** Optional explicit facing override (e.g. facing passer while drifting onto pass) */
  faceTarget?: Vec2;
}

export interface DroneBallEvent {
  kind: 'hold' | 'flight' | 'ruck';
  startSec: number;
  endSec: number;
  carrierJersey?: number;
  fromJersey?: number;
  toJersey?: number;
  flightKind?: BallFlightPhysicsKind;
  bezier?: CubicBezier2D;
  peakZ?: number;
  /** Metadata verifying dummy passed BEHIND decoy or screen passed IN FRONT */
  passRelation?: 'behind_decoy' | 'in_front_of_runner';
  refJersey?: number;
}

export interface DroneRuckEvent {
  ruckIndex: number;
  phaseNumber: number;
  x: number;
  y: number;
  contactSec: number;
  legDriveEndSec: number;
  cleanArrivalSec: number;
  clearSec: number;
  cleanerJerseys: number[];
}

export interface DroneDecoyWindow {
  phaseNumber: number;
  kind: 'dummy_behind_back' | 'screen_skip_pass';
  decoyJersey: number;
  realTargetJersey: number;
  commitSec: number;
  launchSec: number;
  catchSec: number;
  hesitationStartSec: number;
  hesitationEndSec: number;
  decoyPos: Vec2;
}

export interface DronePreReleaseEvent {
  phaseNumber: number;
  fromJersey: number;
  toJersey: number;
  receiverStartSec: number;
  passLaunchSec: number;
  catchSec: number;
  leadSec: number;
  depthMeters: number;
  actionType: RugbyAction['type'];
}

export interface DronePhaseWindow {
  phaseNumber: number;
  label: string;
  startSec: number;
  endSec: number;
  startRuck: RuckAnchor;
  endRuck: RuckAnchor;
}

export interface DronePlayerCue {
  jersey: number;
  phaseNumber: number;
  startSec: number;
  endSec: number;
  label: string;
  role: string;
}

export interface DroneDefenderSpec {
  id: string;
  label: string;
  role: 'pillar' | 'post' | 'guard' | 'midfield' | 'edge' | 'backfield';
  baseLateralOffsetMeters: number;
  startPos: Vec2;
}

export interface DroneCallout {
  startSec: number;
  endSec: number;
  phaseNumber: number;
  text: string;
}

export interface DronePlayTimeline {
  totalDurationSec: number;
  ruckTempo: RuckTempoMode;
  defenceMode: DroneDefenceMode;
  attackStructure: AttackStructure;
  initialPlayers: PlayStepPlayer[];
  tracks: Record<number, PlayerMotionSegment[]>;
  ballEvents: DroneBallEvent[];
  ruckEvents: DroneRuckEvent[];
  decoyWindows: DroneDecoyWindow[];
  preReleaseEvents: DronePreReleaseEvent[];
  phases: DronePhaseWindow[];
  playerCues: DronePlayerCue[];
  defenders: DroneDefenderSpec[];
  callouts: DroneCallout[];
  spatialDtSec: number;
  spatialSnapshots: SpatialTimelineSnapshot[];
}

export interface DroneTrailPoint {
  x: number;
  y: number;
  alpha: number;
}

export interface DronePlayerFrame extends PlayStepPlayer {
  vx: number;
  vy: number;
  speedMps: number;
  headingRad: number;
  role: string;
  dynamicRole?: DynamicRole;
  stamina?: number;
  isLocked?: boolean;
  userLocked?: boolean;
  isDecoy: boolean;
  isHesitating: boolean;
  isSpotlight: boolean;
  isDimmed: boolean;
  trail?: DroneTrailPoint[];
}

export interface DroneBallFrame {
  x: number;
  y: number;
  z: number;
  carrierId: string | null;
  inFlight: boolean;
  flightKind: BallFlightPhysicsKind | null;
  shadowOffsetX: number;
  shadowOffsetY: number;
}

export interface DroneEvaluatedFrame {
  timeSec: number;
  phaseNumber: number;
  label: string;
  gamePhase?: GamePhase;
  possession?: 'A' | 'B';
  gainlineX?: number;
  ballLocation?: PitchLocationContext;
  gainlineLocation?: PitchLocationContext;
  players: DronePlayerFrame[];
  defenders: DronePlayerFrame[];
  ball: DroneBallFrame;
  activeRuck: DroneRuckEvent | null;
  activeDecoy: DroneDecoyWindow | null;
  spotlightCurve?: Vec2[];
  spotlightCue?: DronePlayerCue | null;
  totalDurationSec: number;
}

export interface BuildDroneOptions {
  ruckTempo?: RuckTempoMode;
  defenceMode?: DroneDefenceMode;
  attackStructure?: AttackStructure;
  loggedEvents?: TimedSpatialEvent[];
}

export interface EvaluateDroneOptions {
  showTrails?: boolean;
  defenceMode?: DroneDefenceMode;
  spotlightJersey?: number | null;
}

function toDefenseSystem(mode: DroneDefenceMode): DefenseSystem {
  if (mode === 'rush' || mode === 'blitz') return 'BLITZ';
  if (mode === 'hold') return 'HOLD';
  return 'DRIFT';
}

const GENERIC_FILL_ROLES = new Set([
  'Live reload',
  'Hold depth / drift',
  'Live drift',
  'Fold / reload',
  'Track ball (#9)',
  'Pendulum cover',
  'Track ball width',
  'Reload',
  'Set deep',
  'Set flat',
]);

function isUserLockedSegment(
  tracks: Record<number, PlayerMotionSegment[]>,
  jersey: number,
  tSec: number,
): boolean {
  const segs = tracks[jersey];
  if (!segs || segs.length === 0) return false;
  for (const s of segs) {
    if (tSec >= s.startSec && tSec <= s.endSec) {
      return !GENERIC_FILL_ROLES.has(s.role);
    }
  }
  return false;
}

function bakeSpatialTimeline(params: {
  initialPlayers: PlayStepPlayer[];
  startBallNorm: Vec2;
  startCarrierJersey: number;
  totalDurationSec: number;
  attackStructure: AttackStructure;
  defenseSystem: DefenseSystem;
  tracks: Record<number, PlayerMotionSegment[]>;
  ballEvents: DroneBallEvent[];
  ruckEvents: DroneRuckEvent[];
  decoyWindows: DroneDecoyWindow[];
  loggedEvents: TimedSpatialEvent[];
  freeMode?: boolean;
}): { dt: number; snapshots: SpatialTimelineSnapshot[] } {
  const dt = 0.08;
  const state: MatchState = createSpatialMatchState({
    homePlayers: params.initialPlayers,
    ballNorm: params.startBallNorm,
    carrierJersey: params.startCarrierJersey,
    attackStructure: params.attackStructure,
    defenseSystem: params.defenseSystem,
    phase: params.freeMode ? 'PHASE_PLAY' : 'SET_PIECE',
  });

  const sortedLogged = [...params.loggedEvents].sort((a, b) => a.timeSec - b.timeSec);
  let nextLoggedIdx = 0;
  let lastAnchorRefresh = -1;
  let lastRuckStartedIdx = -1;
  let lastRuckClearedIdx = -1;
  let lastBallEventKey = '';
  let manualOverridePhase = false;

  const getHomeBase = (j: number): Vec2 => {
    const p = params.initialPlayers.find((pl) => pl.team === 'home' && pl.jersey === j);
    return p ? { x: p.x, y: p.y } : { x: 0.45, y: 0.5 };
  };

  const sampleScriptedBall = (tSec: number): { pos: Vec2; carrierJersey: number | null; inRuck: boolean } => {
    for (const ev of params.ballEvents) {
      if (tSec >= ev.startSec && tSec <= ev.endSec) {
        if (ev.kind === 'hold' && ev.carrierJersey !== undefined) {
          return {
            pos: sampleTrackAt(params.tracks, ev.carrierJersey, tSec, getHomeBase(ev.carrierJersey)).pos,
            carrierJersey: ev.carrierJersey,
            inRuck: false,
          };
        }
        if (ev.kind === 'flight' && ev.bezier && ev.flightKind) {
          const u = (tSec - ev.startSec) / Math.max(0.01, ev.endSec - ev.startSec);
          const pos = evalCubicBezier(ev.bezier, ev.flightKind === 'grubber' ? evaluateGrubberProgress(u) : u);
          return { pos, carrierJersey: null, inRuck: false };
        }
        if (ev.kind === 'ruck') {
          const rk = params.ruckEvents.find((r) => tSec >= r.legDriveEndSec && tSec <= r.clearSec);
          return {
            pos: rk ? { x: rk.x, y: rk.y } : params.startBallNorm,
            carrierJersey: null,
            inRuck: true,
          };
        }
      }
    }
    return { pos: params.startBallNorm, carrierJersey: params.startCarrierJersey, inRuck: false };
  };

  const snapshots: SpatialTimelineSnapshot[] = [];
  const totalSteps = Math.max(1, Math.ceil(params.totalDurationSec / dt));

  for (let step = 0; step <= totalSteps; step++) {
    const tSec = Math.min(params.totalDurationSec, step * dt);
    const activeDecoy =
      params.decoyWindows.find((d) => tSec >= d.hesitationStartSec && tSec <= d.catchSec + 0.15) ?? null;
    const isHesitationWindow =
      activeDecoy !== null &&
      tSec >= activeDecoy.hesitationStartSec &&
      tSec <= activeDecoy.hesitationEndSec;

    // 1. Update ball & automatic timeline events (when not overridden by a manual turnover/break)
    if (!params.freeMode && !manualOverridePhase) {
      const b = sampleScriptedBall(tSec);
      const ballSpatial = normToSpatial(b.pos);
      state.ballPos = ballSpatial;
      const carrierId = b.carrierJersey ? `home-${b.carrierJersey}` : null;
      const evKey = `${b.inRuck ? 'R' : 'O'}-${carrierId ?? 'none'}`;

      // Trigger RUCK event cleanly once when entering each scripted ruck
      const activeRuckIdx = params.ruckEvents.findIndex(
        (r) => tSec >= r.contactSec && tSec <= r.clearSec,
      );
      if (activeRuckIdx >= 0 && activeRuckIdx !== lastRuckStartedIdx) {
        lastRuckStartedIdx = activeRuckIdx;
        const rk = params.ruckEvents[activeRuckIdx];
        const rkSpatial = normToSpatial({ x: rk.x, y: rk.y });
        const nearestDef = state.players
          .filter((p) => p.team === 'B')
          .sort(
            (a, c) =>
              Math.hypot(a.pos.x - rkSpatial.x, a.pos.y - rkSpatial.y) -
              Math.hypot(c.pos.x - rkSpatial.x, c.pos.y - rkSpatial.y),
          )[0];
        applyUserLoggedEvent(state, {
          type: 'RUCK',
          pos: rkSpatial,
          carrierId: state.ballCarrierId ?? `home-${params.startCarrierJersey}`,
          tacklerId: nearestDef?.id ?? 'away-7',
        });
        // Keep attacking carrier controlled by timeline leg-drive/present roll so no attacker freezes
        const attCarrier = state.players.find((p) => p.team === 'A' && p.lockTimer > 0);
        if (attCarrier) attCarrier.lockTimer = 0;
        lastAnchorRefresh = tSec;
      } else if (
        lastRuckStartedIdx >= 0 &&
        lastRuckClearedIdx !== lastRuckStartedIdx &&
        tSec > params.ruckEvents[lastRuckStartedIdx].clearSec
      ) {
        lastRuckClearedIdx = lastRuckStartedIdx;
        applyUserLoggedEvent(state, {
          type: 'PASS',
          fromId: 'home-9',
          toId: carrierId ?? 'home-9',
          ballPos: ballSpatial,
        });
        lastAnchorRefresh = tSec;
      } else if (evKey !== lastBallEventKey && !b.inRuck && carrierId) {
        state.ballCarrierId = carrierId;
        state.phase = 'PHASE_PLAY';
        state.ruckPos = null;
        if (ballSpatial.y > state.gainlineY + 0.4) {
          state.gainlineY = ballSpatial.y;
        }
        updateTacticalAnchors(state);
        lastAnchorRefresh = tSec;
      }
      lastBallEventKey = evKey;
    } else if (state.ballCarrierId) {
      // In free mode or after manual override, ball follows active carrier
      const carrier = state.players.find((p) => p.id === state.ballCarrierId);
      if (carrier) {
        state.ballPos = { ...carrier.pos };
        if (state.phase === 'LINE_BREAK') {
          // Carrier surges aggressively toward opponent tryline during line break
          const advance = state.attackDir * 7.8 * dt;
          carrier.pos.y = clamp(carrier.pos.y + advance, 1.5, 98.5);
          carrier.vel = { x: 0, y: state.attackDir * 7.8 };
          state.ballPos = { ...carrier.pos };
          state.gainlineY = carrier.pos.y;
        }
      }
    }

    // 2. Apply any user-logged spatial events (RUCK / PASS / LINE_BREAK / TURNOVER)
    while (nextLoggedIdx < sortedLogged.length && sortedLogged[nextLoggedIdx].timeSec <= tSec + 0.001) {
      const ev = sortedLogged[nextLoggedIdx++];
      const attTeam = state.possession;
      const defTeam = attTeam === 'A' ? 'B' : 'A';
      const carrier =
        state.players.find((p) => p.id === state.ballCarrierId) ??
        state.players.find((p) => p.team === attTeam && p.jersey === 10) ??
        state.players.find((p) => p.team === attTeam)!;

      if (ev.type === 'RUCK') {
        const nearestDef = state.players
          .filter((p) => p.team === defTeam)
          .sort(
            (a, c) =>
              Math.hypot(a.pos.x - state.ballPos.x, a.pos.y - state.ballPos.y) -
              Math.hypot(c.pos.x - state.ballPos.x, c.pos.y - state.ballPos.y),
          )[0];
        applyUserLoggedEvent(state, {
          type: 'RUCK',
          pos: { ...state.ballPos },
          carrierId: carrier.id,
          tacklerId: nearestDef?.id ?? `${defTeam === 'B' ? 'away' : 'home'}-7`,
        });
        manualOverridePhase = true;
      } else if (ev.type === 'PASS') {
        const nextReceiver = state.players
          .filter((p) => p.team === attTeam && p.id !== carrier.id && p.lockTimer <= 0)
          .sort(
            (a, c) =>
              Math.hypot(a.pos.x - state.ballPos.x, a.pos.y - state.ballPos.y) -
              Math.hypot(c.pos.x - state.ballPos.x, c.pos.y - state.ballPos.y),
          )[0];
        if (nextReceiver) {
          applyUserLoggedEvent(state, {
            type: 'PASS',
            fromId: carrier.id,
            toId: nextReceiver.id,
            ballPos: { ...nextReceiver.pos },
          });
          manualOverridePhase = true;
        }
      } else if (ev.type === 'LINE_BREAK') {
        applyUserLoggedEvent(state, {
          type: 'LINE_BREAK',
          carrierId: carrier.id,
          ballPos: { ...state.ballPos },
        });
        manualOverridePhase = true;
      } else if (ev.type === 'TURNOVER') {
        const newPoss = attTeam === 'A' ? 'B' : 'A';
        applyUserLoggedEvent(state, {
          type: 'TURNOVER',
          newPossession: newPoss,
          ballPos: { ...state.ballPos },
        });
        const newCarrier = state.players
          .filter((p) => p.team === newPoss)
          .sort(
            (a, c) =>
              Math.hypot(a.pos.x - state.ballPos.x, a.pos.y - state.ballPos.y) -
              Math.hypot(c.pos.x - state.ballPos.x, c.pos.y - state.ballPos.y),
          )[0];
        if (newCarrier) state.ballCarrierId = newCarrier.id;
        manualOverridePhase = true;
      }
      lastAnchorRefresh = tSec;
    }

    // 3. Respect user-logged / voice-parsed attacking trajectories (`userLocked`)
    for (const agent of state.players) {
      if (agent.team === 'A' && !params.freeMode && !manualOverridePhase) {
        const locked = isUserLockedSegment(params.tracks, agent.jersey, tSec);
        agent.userLocked = locked;
        if (locked) {
          const sample = sampleTrackAt(params.tracks, agent.jersey, tSec, getHomeBase(agent.jersey));
          agent.pos = normToSpatial(sample.pos);
          // Convert horizontal norm velocity -> spatial m/s
          agent.vel = {
            x: (sample.velNorm.y / 0.9) * 70,
            y: (sample.velNorm.x / 0.8) * 100,
          };
        }
      } else {
        agent.userLocked = false;
      }
    }

    // Refresh tactical anchors every ~0.5s in open play
    if (tSec - lastAnchorRefresh >= 0.48) {
      updateTacticalAnchors(state);
      lastAnchorRefresh = tSec;
    }

    // 4. Advance all unlocked players via kinematic steering + separation + stamina
    if (step > 0) {
      stepSimulationTick(state, dt);
    }

    // 5. Realistic 0.25s defender hesitation/bite on dummy_behind_back / screen_skip_pass
    const decoyNorm = activeDecoy ? activeDecoy.decoyPos : null;
    const decoySpatial = decoyNorm ? normToSpatial(decoyNorm) : null;
    const homeSnap: Record<number, SpatialAgentSnapshot> = {};
    const awaySnap: Record<number, SpatialAgentSnapshot> = {};

    for (const agent of state.players) {
      const posNorm = spatialToNorm(agent.pos);
      const velNorm = spatialVelToNorm(agent.vel);
      let isHesitating = false;

      if (agent.team === 'B' && activeDecoy && decoySpatial && agent.dynamicRole !== 'DEF_PENDULUM_DEEP') {
        const distM = Math.hypot(agent.pos.x - decoySpatial.x, agent.pos.y - decoySpatial.y);
        if (distM < 18) {
          const factor = computeDecoyHesitationFactor(
            tSec - activeDecoy.hesitationStartSec,
            DEFENDER_DECOY_HESITATION_SEC,
          );
          if (isHesitationWindow) {
            isHesitating = true;
            // Subtle visible bite pull toward decoy runner during the 0.25s window
            agent.pos.x += (decoySpatial.x - agent.pos.x) * 0.14;
            agent.pos.y += (decoySpatial.y - agent.pos.y) * 0.14;
          } else if (factor < 1) {
            agent.pos.x += (decoySpatial.x - agent.pos.x) * (1 - factor) * 0.05;
            agent.pos.y += (decoySpatial.y - agent.pos.y) * (1 - factor) * 0.05;
          }
        }
      }

      const speedMps = isHesitating ? 0.6 : Math.hypot(agent.vel.x, agent.vel.y);
      const ballNormNow = spatialToNorm(state.ballPos);
      const headingRad =
        Math.hypot(velNorm.x, velNorm.y) > 0.004
          ? Math.atan2(velNorm.y, velNorm.x)
          : Math.atan2(ballNormNow.y - posNorm.y, ballNormNow.x - posNorm.x);

      const snap: SpatialAgentSnapshot = {
        x: posNorm.x,
        y: posNorm.y,
        vx: velNorm.x,
        vy: velNorm.y,
        speedMps,
        headingRad,
        dynamicRole: agent.dynamicRole,
        stamina: agent.stamina,
        isLocked: agent.lockTimer > 0,
        isHesitating,
        userLocked: agent.userLocked,
      };
      if (agent.team === 'A') homeSnap[agent.jersey] = snap;
      else awaySnap[agent.jersey] = snap;
    }

    const gainlineNorm = spatialToNorm({ x: 35, y: state.gainlineY }).x;
    const ballNormFinal = spatialToNorm(state.ballPos);

    snapshots.push({
      timeSec: tSec,
      phase: state.phase,
      possession: state.possession,
      gainlineX: gainlineNorm,
      ballX: ballNormFinal.x,
      ballY: ballNormFinal.y,
      ballCarrierId: state.ballCarrierId,
      ruckPos: state.ruckPos ? spatialToNorm(state.ruckPos) : null,
      home: homeSnap,
      away: awaySnap,
    });
  }

  return { dt, snapshots };
}

function interpolateAgentSnap(
  a: SpatialAgentSnapshot,
  b: SpatialAgentSnapshot,
  alpha: number,
): SpatialAgentSnapshot {
  // Shortest-angle heading interpolation
  let dHead = b.headingRad - a.headingRad;
  while (dHead > Math.PI) dHead -= Math.PI * 2;
  while (dHead < -Math.PI) dHead += Math.PI * 2;
  return {
    x: a.x + (b.x - a.x) * alpha,
    y: a.y + (b.y - a.y) * alpha,
    vx: a.vx + (b.vx - a.vx) * alpha,
    vy: a.vy + (b.vy - a.vy) * alpha,
    speedMps: a.speedMps + (b.speedMps - a.speedMps) * alpha,
    headingRad: a.headingRad + dHead * alpha,
    dynamicRole: alpha < 0.5 ? a.dynamicRole : b.dynamicRole,
    stamina: a.stamina + (b.stamina - a.stamina) * alpha,
    isLocked: a.isLocked || b.isLocked,
    isHesitating: a.isHesitating || b.isHesitating,
    userLocked: a.userLocked || b.userLocked,
  };
}

function sampleSpatialSnapshot(
  timeline: DronePlayTimeline,
  tSec: number,
): SpatialTimelineSnapshot | null {
  const snaps = timeline.spatialSnapshots;
  if (!snaps || snaps.length === 0) return null;
  if (snaps.length === 1 || tSec <= 0) return snaps[0];
  const lastIdx = snaps.length - 1;
  if (tSec >= snaps[lastIdx].timeSec) return snaps[lastIdx];
  const rawIdx = tSec / Math.max(0.001, timeline.spatialDtSec);
  const idx0 = clamp(Math.floor(rawIdx), 0, lastIdx - 1);
  const idx1 = idx0 + 1;
  const s0 = snaps[idx0];
  const s1 = snaps[idx1];
  const alpha = clamp((tSec - s0.timeSec) / Math.max(0.001, s1.timeSec - s0.timeSec), 0, 1);

  const home: Record<number, SpatialAgentSnapshot> = {};
  const away: Record<number, SpatialAgentSnapshot> = {};
  for (let j = 1; j <= 15; j++) {
    if (s0.home[j] && s1.home[j]) home[j] = interpolateAgentSnap(s0.home[j], s1.home[j], alpha);
    if (s0.away[j] && s1.away[j]) away[j] = interpolateAgentSnap(s0.away[j], s1.away[j], alpha);
  }
  return {
    timeSec: tSec,
    phase: alpha < 0.5 ? s0.phase : s1.phase,
    possession: alpha < 0.5 ? s0.possession : s1.possession,
    gainlineX: s0.gainlineX + (s1.gainlineX - s0.gainlineX) * alpha,
    ballX: s0.ballX + (s1.ballX - s0.ballX) * alpha,
    ballY: s0.ballY + (s1.ballY - s0.ballY) * alpha,
    ballCarrierId: alpha < 0.5 ? s0.ballCarrierId : s1.ballCarrierId,
    ruckPos: alpha < 0.5 ? s0.ruckPos : s1.ruckPos,
    home,
    away,
  };
}

/**
 * Builds a live 15v15 spatial simulation timeline straight from any starting setup
 * (scrum, lineout, kickoff, open play) — even with no voice play loaded yet.
 */
export function buildFreeSpatialTimeline(
  startStep: PlayStep,
  opts: BuildDroneOptions = {},
): DronePlayTimeline {
  const ruckTempo: RuckTempoMode = opts.ruckTempo ?? 'normal';
  const defenceMode: DroneDefenceMode = opts.defenceMode ?? 'drift';
  const attackStructure: AttackStructure = opts.attackStructure ?? '1-3-3-1';
  const totalDurationSec = 10.0;
  const initialPlayers: PlayStepPlayer[] = startStep.players.map((p) => ({ ...p }));
  const startCarrierJersey =
    startStep.ball.carrierId && startStep.ball.carrierId.startsWith('home-')
      ? Number(startStep.ball.carrierId.replace('home-', ''))
      : 9;

  const baked = bakeSpatialTimeline({
    initialPlayers,
    startBallNorm: { x: startStep.ball.x, y: startStep.ball.y },
    startCarrierJersey,
    totalDurationSec,
    attackStructure,
    defenseSystem: toDefenseSystem(defenceMode),
    tracks: {},
    ballEvents: [],
    ruckEvents: [],
    decoyWindows: [],
    loggedEvents: opts.loggedEvents ?? [],
    freeMode: true,
  });

  return {
    totalDurationSec,
    ruckTempo,
    defenceMode,
    attackStructure,
    initialPlayers,
    tracks: {},
    ballEvents: [],
    ruckEvents: [],
    decoyWindows: [],
    preReleaseEvents: [],
    phases: [],
    playerCues: [],
    defenders: [],
    callouts: [],
    spatialDtSec: baked.dt,
    spatialSnapshots: baked.snapshots,
  };
}

function getCursorPos(
  tracks: Record<number, PlayerMotionSegment[]>,
  jersey: number,
  tSec: number,
  fallback: Vec2,
): Vec2 {
  const segs = tracks[jersey];
  if (!segs || segs.length === 0) return fallback;
  // Find segment covering tSec
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i];
    if (tSec >= s.startSec && tSec <= s.endSec) {
      const span = Math.max(0.001, s.endSec - s.startSec);
      const uRaw = (tSec - s.startSec) / span;
      const u =
        s.ease === 'depth'
          ? depthAttackEase(uRaw)
          : s.ease === 'sprint'
            ? kinematicEase(uRaw, 0.9, 1.0)
            : kinematicEase(uRaw, 1.15, 1.0);
      return evalCubicBezier(s.bezier, u);
    }
  }
  // If after last segment, return last endpoint
  const last = segs[segs.length - 1];
  if (tSec > last.endSec) return last.bezier.p3;
  // If before first segment, return first startpoint
  return segs[0].bezier.p0;
}

function getLastEndPos(
  tracks: Record<number, PlayerMotionSegment[]>,
  jersey: number,
  fallback: Vec2,
): { pos: Vec2; endSec: number } {
  const segs = tracks[jersey];
  if (!segs || segs.length === 0) return { pos: fallback, endSec: 0 };
  const last = segs[segs.length - 1];
  return { pos: last.bezier.p3, endSec: last.endSec };
}

function appendSegment(
  tracks: Record<number, PlayerMotionSegment[]>,
  jersey: number,
  seg: PlayerMotionSegment,
): void {
  if (!tracks[jersey]) tracks[jersey] = [];
  const list = tracks[jersey];
  // Maintain chronological order and prevent overlap jumps by trimming earlier tail slightly
  const startSec = Math.max(0, seg.startSec);
  const endSec = Math.max(startSec + 0.08, seg.endSec);

  // If inserting after existing segments with a gap, bridge smoothly first
  if (list.length > 0) {
    const prev = list[list.length - 1];
    if (startSec > prev.endSec + 0.02) {
      const gapSpan = startSec - prev.endSec;
      if (gapSpan > 0.05) {
        const p0 = prev.bezier.p3;
        const p3 = seg.bezier.p0;
        const bridgeDist = distMeters(p0, p3);
        const bridgeMid = clampToPitch({
          x: (p0.x + p3.x) * 0.5,
          y: (p0.y + p3.y) * 0.5,
        });
        const needArc = bridgeDist < Math.max(0.8, gapSpan * 1.45);
        const driftX = needArc ? metersToNormX(Math.min(2.4, gapSpan * 1.4)) : 0;
        const driftY = needArc ? metersToNormY((jersey % 2 === 0 ? 1 : -1) * Math.min(1.8, gapSpan * 1.1)) : 0;
        list.push({
          startSec: prev.endSec,
          endSec: startSec,
          bezier: {
            p0,
            p1: clampToPitch({
              x: p0.x + (bridgeMid.x - p0.x) * 0.6 + driftX,
              y: p0.y + (bridgeMid.y - p0.y) * 0.6 + driftY,
            }),
            p2: clampToPitch({
              x: p3.x + (bridgeMid.x - p3.x) * 0.6 + driftX * 0.55,
              y: p3.y + (bridgeMid.y - p3.y) * 0.6 - driftY * 0.45,
            }),
            p3,
          },
          ease: 'jog',
          role: 'Reload',
        });
      }
    } else if (startSec < prev.endSec) {
      // Clip prior segment end cleanly at the exact moment this action takes over
      const span = Math.max(0.01, prev.endSec - prev.startSec);
      const cutU = clamp((startSec - prev.startSec) / span, 0, 1);
      const cutPos = evalCubicBezier(prev.bezier, cutU);
      if (startSec > prev.startSec + 0.04) {
        prev.endSec = startSec;
        prev.bezier = buildLineBezier(prev.bezier.p0, cutPos);
      } else {
        list.pop();
      }
      seg = { ...seg, bezier: { ...seg.bezier, p0: cutPos } };
    } else {
      seg = { ...seg, bezier: { ...seg.bezier, p0: prev.bezier.p3 } };
    }
  }

  list.push({
    ...seg,
    startSec,
    endSec,
  });
}

function sampleTrackAt(
  tracks: Record<number, PlayerMotionSegment[]>,
  jersey: number,
  tSec: number,
  fallback: Vec2,
): { pos: Vec2; velNorm: Vec2; speedMps: number; role: string; isDecoy: boolean; faceTarget?: Vec2 } {
  const segs = tracks[jersey];
  if (!segs || segs.length === 0) {
    return { pos: fallback, velNorm: { x: 0, y: 0 }, speedMps: 0, role: 'Support', isDecoy: false };
  }
  let active: PlayerMotionSegment = segs[segs.length - 1];
  for (let i = 0; i < segs.length; i++) {
    if (tSec >= segs[i].startSec && tSec <= segs[i].endSec) {
      active = segs[i];
      break;
    }
    if (tSec < segs[i].startSec) {
      active = segs[i];
      break;
    }
  }
  const span = Math.max(0.001, active.endSec - active.startSec);
  const uRaw = clamp((tSec - active.startSec) / span, 0, 1);
  const u =
    active.ease === 'depth'
      ? depthAttackEase(uRaw)
      : active.ease === 'sprint'
        ? kinematicEase(uRaw, 0.9, 1.0)
        : kinematicEase(uRaw, 1.15, 1.0);
  const pos = evalCubicBezier(active.bezier, u);

  // Finite difference tangent for accurate real m/s velocity
  const dt = 0.04;
  const uNextRaw = clamp(uRaw + dt / span, 0, 1);
  const uPrevRaw = clamp(uRaw - dt / span, 0, 1);
  const uNext =
    active.ease === 'depth'
      ? depthAttackEase(uNextRaw)
      : active.ease === 'sprint'
        ? kinematicEase(uNextRaw, 0.9, 1.0)
        : kinematicEase(uNextRaw, 1.15, 1.0);
  const uPrev =
    active.ease === 'depth'
      ? depthAttackEase(uPrevRaw)
      : active.ease === 'sprint'
        ? kinematicEase(uPrevRaw, 0.9, 1.0)
        : kinematicEase(uPrevRaw, 1.15, 1.0);
  const pNext = evalCubicBezier(active.bezier, uNext);
  const pPrev = evalCubicBezier(active.bezier, uPrev);
  const actualDt = Math.max(0.001, (uNextRaw - uPrevRaw) * span);
  const vx = (pNext.x - pPrev.x) / actualDt;
  const vy = (pNext.y - pPrev.y) / actualDt;
  const speedMps = Math.hypot(vx / NORM_PER_METER_X, vy / NORM_PER_METER_Y);

  return {
    pos,
    velNorm: { x: vx, y: vy },
    speedMps,
    role: active.role,
    isDecoy: Boolean(active.isDecoy),
    faceTarget: active.faceTarget,
  };
}

function getSideSign(fieldSide?: 'left' | 'right' | 'middle'): -1 | 1 {
  return fieldSide === 'left' ? -1 : 1;
}

/**
 * Compiles a structured `VoiceParsedPlay` + `startStep` into a continuous, physics-accurate
 * top-down drone simulation timeline with zero phase resets and zero static players.
 */
export function buildDronePlayTimeline(
  parsed: VoiceParsedPlay,
  startStep: PlayStep,
  opts: BuildDroneOptions = {},
): DronePlayTimeline {
  const ruckTempo: RuckTempoMode = opts.ruckTempo ?? 'normal';
  const defenceMode: DroneDefenceMode = opts.defenceMode ?? 'drift';
  const attackStructure: AttackStructure = opts.attackStructure ?? '1-3-3-1';
  const ruckClearDuration = RUCK_TEMPO_SECONDS[ruckTempo];

  const initialPlayers: PlayStepPlayer[] = startStep.players.map((p) => ({ ...p }));
  const basePosMap = new Map<number, Vec2>();
  for (const p of initialPlayers) {
    if (p.team === 'home') basePosMap.set(p.jersey, { x: p.x, y: p.y });
  }
  const getBase = (j: number): Vec2 => basePosMap.get(j) ?? { x: 0.45, y: 0.5 };

  const tracks: Record<number, PlayerMotionSegment[]> = {};
  const ballEvents: DroneBallEvent[] = [];
  const ruckEvents: DroneRuckEvent[] = [];
  const decoyWindows: DroneDecoyWindow[] = [];
  const preReleaseEvents: DronePreReleaseEvent[] = [];
  const phases: DronePhaseWindow[] = [];
  const playerCues: DronePlayerCue[] = [];
  const callouts: DroneCallout[] = [];

  // Initialize continuous timeline starting at t = 0 with a living-pitch micro-motion
  let tCursor = 0.0;
  let carrierJersey: number =
    startStep.ball.carrierId && startStep.ball.carrierId.startsWith('home-')
      ? Number(startStep.ball.carrierId.replace('home-', ''))
      : 9;
  let lastBallPos: Vec2 = { x: startStep.ball.x, y: startStep.ball.y };
  let lastRuckAnchor: RuckAnchor = parsed.phases[0]?.startRuck ?? {
    pitchX: startStep.ball.x,
    lateralX: startStep.ball.y,
    zone: 'left',
    blindsideResolved: startStep.ball.y <= 0.5 ? 'left' : 'right',
    opensideResolved: startStep.ball.y <= 0.5 ? 'right' : 'left',
  };
  let lastHoldStart = 0.0;

  // Apply opening depth shift seamlessly (never teleporting)
  if (parsed.phases[0]) {
    const depth = parsed.phases[0].backlineDepth;
    const shiftM = depth === 'set_deep' ? -3.8 : 1.4;
    for (let j = 10; j <= 15; j++) {
      const start = getBase(j);
      const end = clampToPitch({ x: start.x + metersToNormX(shiftM), y: start.y });
      appendSegment(tracks, j, {
        startSec: 0,
        endSec: 0.48,
        bezier: buildLineBezier(start, end),
        ease: 'kinematic',
        role: depth === 'set_deep' ? 'Set deep' : 'Set flat',
      });
    }
  }

  // Push small opening settle so #9 is actively poised to clear
  const p9Start = getBase(9);
  appendSegment(tracks, 9, {
    startSec: 0,
    endSec: 0.32,
    bezier: buildSmoothArcBezier(
      p9Start,
      clampToPitch({ x: p9Start.x + metersToNormX(0.45), y: p9Start.y }),
      0.3,
    ),
    ease: 'kinematic',
    role: 'Clear base',
  });
  tCursor = 0.25;

  const pushHoldBall = (endSec: number, jersey: number) => {
    if (endSec > lastHoldStart + 0.01) {
      ballEvents.push({
        kind: 'hold',
        startSec: lastHoldStart,
        endSec,
        carrierJersey: jersey,
      });
    }
    lastHoldStart = endSec;
  };

  const addCue = (
    jersey: number,
    phaseNumber: number,
    startSec: number,
    endSec: number,
    label: string,
    role: string,
  ) => {
    playerCues.push({ jersey, phaseNumber, startSec, endSec, label, role });
  };

  // Helper: schedule a pass with REAL pre-release acceleration, depth-to-pace, and lead-intercept
  const scheduleTimedPass = (params: {
    phaseNumber: number;
    from: number;
    to: number;
    passKind: PassPhysicsKind;
    actionType: RugbyAction['type'];
    receiverTarget: Vec2;
    receiverArcBendMeters?: number;
    depthMeters?: number;
    preReleaseLeadSec?: number;
    label: string;
    role: string;
    passerFollowThroughRole?: string;
    customPassBezier?: (fromPos: Vec2, targetPos: Vec2) => CubicBezier2D;
    passRelation?: 'behind_decoy' | 'in_front_of_runner';
    refJersey?: number;
    isSkip?: boolean;
  }): { launchSec: number; catchSec: number; targetPos: Vec2 } => {
    const {
      phaseNumber,
      from,
      to,
      passKind,
      actionType,
      receiverTarget,
      receiverArcBendMeters = 0,
      depthMeters = 3.8,
      preReleaseLeadSec = PRE_RELEASE_DEFAULT_SEC,
      label,
      role,
      passerFollowThroughRole = 'Support',
      customPassBezier,
      passRelation,
      refJersey,
    } = params;

    const leadSec = clamp(preReleaseLeadSec, 0.35, 0.65);
    const launchSec = tCursor;
    const recStartSec = Math.max(0, launchSec - leadSec);

    // Get receiver's natural depth start point (3–5m behind catch plane)
    const currRecPos = getCursorPos(tracks, to, recStartSec, getBase(to));
    const depthStartPos = clampToPitch({
      x: Math.min(currRecPos.x, receiverTarget.x - metersToNormX(depthMeters)),
      y: currRecPos.y,
    });

    // Receiver starts accelerating BEFORE ball leaves passer's hands
    const profTo = getPlayerSpeedProfile(to);
    const roughDistM = Math.max(2.5, distMeters(depthStartPos, receiverTarget));
    const recDuration = clamp(roughDistM / (profTo.maxSpeedMps * 0.85), 0.72, 1.85);
    const recEndSec = Math.max(launchSec + 0.45, recStartSec + recDuration);

    // If receiver was ahead of depthStart, pull them gently back beforehand on an arc
    const prevRec = getLastEndPos(tracks, to, getBase(to));
    if (recStartSec > prevRec.endSec + 0.05 && distMeters(prevRec.pos, depthStartPos) > 0.6) {
      appendSegment(tracks, to, {
        startSec: prevRec.endSec,
        endSec: recStartSec,
        bezier: buildSmoothArcBezier(prevRec.pos, depthStartPos, receiverArcBendMeters * 0.25),
        ease: 'jog',
        role: 'Depth align',
      });
    }

    const recStartActual = getCursorPos(tracks, to, recStartSec, depthStartPos);
    const recBezier = buildSmoothArcBezier(recStartActual, receiverTarget, receiverArcBendMeters);

    appendSegment(tracks, to, {
      startSec: recStartSec,
      endSec: recEndSec,
      bezier: recBezier,
      ease: 'depth',
      role,
    });

    // Solve lead-intercept pass from passer's moving hands to receiver's stride
    const passerPosAtLaunch = getCursorPos(tracks, from, launchSec, getBase(from));
    const sampleReceiver = (t: number) => sampleTrackAt(tracks, to, t, receiverTarget).pos;
    const intercept = computeLeadIntercept(
      passerPosAtLaunch,
      sampleReceiver,
      launchSec,
      passKind,
      0.55,
    );

    const passBezier = customPassBezier
      ? customPassBezier(passerPosAtLaunch, intercept.targetPos)
      : buildSmoothArcBezier(
          passerPosAtLaunch,
          intercept.targetPos,
          passKind === 'skip_pass' || passKind === 'screen_pass' ? 0.6 : 0.2,
        );

    pushHoldBall(launchSec, from);
    ballEvents.push({
      kind: 'flight',
      startSec: launchSec,
      endSec: intercept.catchTimeSec,
      fromJersey: from,
      toJersey: to,
      flightKind: passKind,
      bezier: passBezier,
      peakZ:
        passKind === 'skip_pass' || passKind === 'screen_pass'
          ? 0.22
          : passKind === 'spin_pass'
            ? 0.16
            : passKind === 'dummy_pullback'
              ? 0.15
              : 0.1,
      passRelation,
      refJersey,
    });
    lastHoldStart = intercept.catchTimeSec;

    // Natural passer follow-through: 2–3 decel steps forward into support (never freezing)
    const passerEnd = getLastEndPos(tracks, from, passerPosAtLaunch);
    if (passerEnd.endSec <= launchSec + 0.02) {
      const followTarget = clampToPitch({
        x: passerPosAtLaunch.x + metersToNormX(2.4),
        y: passerPosAtLaunch.y + (intercept.targetPos.y >= passerPosAtLaunch.y ? 1 : -1) * metersToNormY(1.1),
      });
      appendSegment(tracks, from, {
        startSec: launchSec,
        endSec: launchSec + 0.72,
        bezier: buildSmoothArcBezier(passerPosAtLaunch, followTarget, 0.35),
        ease: 'kinematic',
        role: passerFollowThroughRole,
      });
    }

    // Record pre-release verification event
    preReleaseEvents.push({
      phaseNumber,
      fromJersey: from,
      toJersey: to,
      receiverStartSec: recStartSec,
      passLaunchSec: launchSec,
      catchSec: intercept.catchTimeSec,
      leadSec: launchSec - recStartSec,
      depthMeters,
      actionType,
    });

    addCue(to, phaseNumber, recStartSec, recEndSec, label, role);
    carrierJersey = to;
    lastBallPos = intercept.targetPos;
    tCursor = intercept.catchTimeSec + 0.06;
    return {
      launchSec,
      catchSec: intercept.catchTimeSec,
      targetPos: intercept.targetPos,
    };
  };

  // Iterate through every phase continuously (zero resets!)
  let pendingCornerPod: number[] = [];
  let pendingCornerStartT = 0;

  for (let pIdx = 0; pIdx < parsed.phases.length; pIdx++) {
    const phase = parsed.phases[pIdx];
    const phaseStartSec = tCursor;
    const phaseNumber = phase.phaseNumber;

    // Look ahead: if next phase has around_the_corner, start those forwards folding EARLY during this phase!
    const nextPhase = parsed.phases[pIdx + 1];
    const nextCornerAct = nextPhase?.actions.find((a) => a.type === 'around_the_corner');
    if (nextCornerAct && nextCornerAct.players && nextCornerAct.players.length > 0) {
      pendingCornerPod = [...nextCornerAct.players];
      pendingCornerStartT = phaseStartSec + 0.4;
      const openSign = getSideSign(nextCornerAct.fieldSide === 'left' ? 'left' : 'right');
      const targetRuck = phase.endRuck;
      pendingCornerPod.forEach((j, idx) => {
        const startPos = getLastEndPos(tracks, j, getBase(j));
        const foldTarget = clampToPitch({
          x: targetRuck.pitchX - metersToNormX(3.8 - idx * 0.8),
          y: targetRuck.lateralX + openSign * metersToNormY(4.0 + idx * 2.5),
        });
        const foldDuration = clamp(distMeters(startPos.pos, foldTarget) / 5.0, 1.4, 2.8);
        const beginSec = Math.max(startPos.endSec, pendingCornerStartT + idx * 0.08);
        appendSegment(tracks, j, {
          startSec: beginSec,
          endSec: beginSec + foldDuration,
          bezier: buildSmoothArcBezier(startPos.pos, foldTarget, openSign * -2.2),
          ease: 'jog',
          role: 'Fold early (pod)',
        });
        addCue(
          j,
          phaseNumber,
          beginSec,
          beginSec + foldDuration,
          `Early fold toward P${phaseNumber + 1} corner`,
          'Corner pod',
        );
      });
    }

    for (let aIdx = 0; aIdx < phase.actions.length; aIdx++) {
      const action = phase.actions[aIdx];
      if (action.optional) continue;
      if (action.type === 'set_piece' || action.type === 'def_hold' || action.type === 'def_drift' || action.type === 'def_rush') {
        continue;
      }

      const nextAction = phase.actions[aIdx + 1];

      switch (action.type) {
        case 'set_deep':
        case 'set_flat': {
          const shiftM = action.type === 'set_deep' ? -3.5 : 2.2;
          for (let j = 10; j <= 15; j++) {
            const cur = getLastEndPos(tracks, j, getBase(j));
            if (cur.endSec <= tCursor + 0.25) {
              const target = clampToPitch({ x: cur.pos.x + metersToNormX(shiftM), y: cur.pos.y });
              appendSegment(tracks, j, {
                startSec: Math.max(cur.endSec, tCursor - 0.1),
                endSec: tCursor + 0.55,
                bezier: buildLineBezier(cur.pos, target),
                ease: 'jog',
                role: action.type === 'set_deep' ? 'Set deep' : 'Set flat',
              });
            }
          }
          break;
        }

        case 'pass': {
          const from = action.from ?? carrierJersey;
          const to = action.to ?? 10;
          // Check if the immediately following action is unders_line / overs_line / sweep_back for this receiver
          const isUnders =
            nextAction?.type === 'unders_line' && (nextAction.to === to || nextAction.players?.[0] === to);
          const isOvers =
            nextAction?.type === 'overs_line' && (nextAction.to === to || nextAction.players?.[0] === to);
          const isSweep =
            nextAction?.type === 'sweep_back' && (nextAction.to === to || nextAction.players?.includes(to));

          const fromPos = getCursorPos(tracks, from, tCursor, getBase(from));
          const currTo = getCursorPos(tracks, to, tCursor, getBase(to));
          const lateralSign = currTo.y >= fromPos.y ? 1 : -1;

          let targetPos: Vec2 = clampToPitch({
            x: fromPos.x - metersToNormX(0.9),
            y: currTo.y,
          });
          let bendM = 0;
          let passKind: PassPhysicsKind = 'spin_pass';
          let role = `Receive off #${from}`;

          if (isUnders) {
            // Unders line cuts sharply BACK INSIDE off passer's near shoulder onto short hard line
            targetPos = clampToPitch({
              x: fromPos.x + metersToNormX(1.2),
              y: fromPos.y + lateralSign * metersToNormY(4.2),
            });
            bendM = lateralSign * -2.0;
            role = `Unders off #${from}`;
            passKind = 'spin_pass';
          } else if (isOvers) {
            // Overs line arcs OUTWARD off passer's outside shoulder into wide space
            targetPos = clampToPitch({
              x: fromPos.x + metersToNormX(0.8),
              y: currTo.y + lateralSign * metersToNormY(4.8),
            });
            bendM = lateralSign * 2.4;
            role = `Overs off #${from}`;
          } else if (isSweep) {
            // Sweep back curves behind the ruck across to the dynamically resolved side
            const sweepSign = getSideSign(nextAction.fieldSide === 'left' ? 'left' : 'right');
            targetPos = clampToPitch({
              x: fromPos.x - metersToNormX(2.4),
              y: lastRuckAnchor.lateralX + sweepSign * metersToNormY(7.8),
            });
            bendM = sweepSign * -3.6;
            role = `Sweep back (${nextAction.relativeSide ?? 'blind'})`;
          }

          // Advance other uninvolved backs subtly forward so whole backline breathes forward
          for (let j = 10; j <= 15; j++) {
            if (j === from || j === to) continue;
            const cur = getLastEndPos(tracks, j, getBase(j));
            if (cur.endSec <= tCursor + 0.05) {
              const target = clampToPitch({
                x: cur.pos.x + metersToNormX(2.6),
                y: cur.pos.y,
              });
              appendSegment(tracks, j, {
                startSec: cur.endSec,
                endSec: tCursor + 0.9,
                bezier: buildLineBezier(cur.pos, target),
                ease: 'jog',
                role: 'Hold depth / drift',
              });
            }
          }

          scheduleTimedPass({
            phaseNumber,
            from,
            to,
            passKind,
            actionType: isUnders ? 'unders_line' : isOvers ? 'overs_line' : isSweep ? 'sweep_back' : 'pass',
            receiverTarget: targetPos,
            receiverArcBendMeters: bendM,
            depthMeters: isUnders ? 4.2 : 3.8,
            preReleaseLeadSec: isUnders ? 0.55 : 0.48,
            label: `P${phaseNumber}: ${action.label}`,
            role,
          });
          callouts.push({
            startSec: tCursor - 0.7,
            endSec: tCursor + 0.4,
            phaseNumber,
            text: `P${phaseNumber} · ${action.label}`,
          });
          if (isUnders || isOvers || isSweep) {
            // Skip duplicate standalone beat since it was fused cleanly with the pass timing
            aIdx++;
          }
          break;
        }

        case 'unders_line':
        case 'overs_line': {
          const runner = action.to ?? action.players?.[0] ?? carrierJersey;
          const refJ = action.refPlayer ?? 10;
          const refPos = getCursorPos(tracks, refJ, tCursor, getBase(refJ));
          const rPos = getCursorPos(tracks, runner, tCursor, getBase(runner));
          const insideSign = refPos.y >= rPos.y ? 1 : -1;
          const target =
            action.type === 'unders_line'
              ? clampToPitch({
                  x: rPos.x + metersToNormX(4.8),
                  y: rPos.y + insideSign * metersToNormY(3.4),
                })
              : clampToPitch({
                  x: rPos.x + metersToNormX(5.2),
                  y: rPos.y - insideSign * metersToNormY(5.6),
                });
          appendSegment(tracks, runner, {
            startSec: tCursor,
            endSec: tCursor + 0.75,
            bezier: buildSmoothArcBezier(
              rPos,
              target,
              action.type === 'unders_line' ? insideSign * -1.8 : insideSign * 2.1,
            ),
            ease: 'sprint',
            role: action.type === 'unders_line' ? 'Unders burst' : 'Overs arc',
          });
          addCue(runner, phaseNumber, tCursor, tCursor + 0.75, `P${phaseNumber}: ${action.label}`, 'Cut line');
          tCursor += 0.65;
          break;
        }

        case 'pop_pass':
        case 'tip_on': {
          const from = action.from ?? carrierJersey;
          const to = action.to ?? 5;
          const fromPos = getCursorPos(tracks, from, tCursor, getBase(from));
          const currTo = getCursorPos(tracks, to, tCursor, getBase(to));
          const sideSign = currTo.y >= fromPos.y ? 1 : -1;
          const target = clampToPitch({
            x: fromPos.x + metersToNormX(action.type === 'tip_on' ? 1.8 : 0.9),
            y: fromPos.y + sideSign * metersToNormY(action.type === 'tip_on' ? 3.2 : 2.1),
          });
          scheduleTimedPass({
            phaseNumber,
            from,
            to,
            passKind: action.type === 'tip_on' ? 'tip_on' : 'pop_pass',
            actionType: action.type,
            receiverTarget: target,
            receiverArcBendMeters: sideSign * -0.9,
            depthMeters: 3.1,
            preReleaseLeadSec: 0.42,
            label: `P${phaseNumber}: ${action.label}`,
            role: action.type === 'tip_on' ? 'Tip-on shoulder' : 'Pop hip support',
          });
          break;
        }

        case 'dummy_behind_back':
        case 'screen_skip_pass': {
          const from = action.from ?? carrierJersey;
          const to = action.to ?? 15;
          const refJ = action.refPlayer ?? (lastRuckAnchor.blindsideResolved === 'left' ? 11 : 14);
          const isDummy = action.type === 'dummy_behind_back';

          const fromPos = getCursorPos(tracks, from, tCursor, getBase(from));
          const currTo = getCursorPos(tracks, to, tCursor, getBase(to));
          const targetSide =
            currTo.y < fromPos.y ? -1 : currTo.y > fromPos.y ? 1 : lastRuckAnchor.blindsideResolved === 'left' ? -1 : 1;

          // Position decoy/screen runner right between passer & wider receiver running hard FLAT at gainline
          const decoyStart = clampToPitch({
            x: fromPos.x - metersToNormX(2.4),
            y: fromPos.y + targetSide * metersToNormY(6.2),
          });
          const decoyEnd = clampToPitch({
            x: fromPos.x + metersToNormX(5.8),
            y: decoyStart.y + targetSide * metersToNormY(0.8),
          });
          const decoyCommitSec = Math.max(0, tCursor - 0.55);
          const prevRef = getLastEndPos(tracks, refJ, getBase(refJ));
          if (decoyCommitSec > prevRef.endSec + 0.04) {
            appendSegment(tracks, refJ, {
              startSec: prevRef.endSec,
              endSec: decoyCommitSec,
              bezier: buildSmoothArcBezier(prevRef.pos, decoyStart, targetSide * 0.8),
              ease: 'jog',
              role: 'Align decoy',
            });
          }
          appendSegment(tracks, refJ, {
            startSec: decoyCommitSec,
            endSec: tCursor + 0.95,
            bezier: buildLineBezier(getCursorPos(tracks, refJ, decoyCommitSec, decoyStart), decoyEnd),
            ease: 'sprint',
            role: isDummy ? 'Dummy decoy line' : 'Screen hard line',
            isDecoy: true,
          });
          addCue(
            refJ,
            phaseNumber,
            decoyCommitSec,
            tCursor + 0.95,
            isDummy ? 'Run hard flat dummy line' : 'Run hard flat screen line',
            'Decoy',
          );

          const decoyPosAtLaunch = getCursorPos(tracks, refJ, tCursor + 0.16, decoyStart);
          // Wider receiver (#15) accelerates flat and wide toward touchline from depth
          const receiverCatch = clampToPitch({
            x: fromPos.x - metersToNormX(isDummy ? 2.1 : 0.7),
            y: clamp(fromPos.y + targetSide * metersToNormY(15.5), 0.1, 0.9),
          });

          const customPassBezier = (pStart: Vec2, pEnd: Vec2): CubicBezier2D => {
            // Visually unmistakable geometry:
            // dummy_behind_back bends BEHIND the decoy's X coordinate
            // screen_skip_pass bends IN FRONT OF the runner's X coordinate
            const offsetM = isDummy ? -2.8 : 2.8;
            const bendX = clamp(decoyPosAtLaunch.x + metersToNormX(offsetM), 0.06, 0.94);
            const midY1 = pStart.y + (pEnd.y - pStart.y) * 0.36;
            const midY2 = pStart.y + (pEnd.y - pStart.y) * 0.68;
            return {
              p0: pStart,
              p1: { x: bendX, y: midY1 },
              p2: { x: bendX, y: midY2 },
              p3: pEnd,
            };
          };

          const passRes = scheduleTimedPass({
            phaseNumber,
            from,
            to,
            passKind: isDummy ? 'dummy_pullback' : 'screen_pass',
            actionType: action.type,
            receiverTarget: receiverCatch,
            receiverArcBendMeters: targetSide * -1.4,
            depthMeters: 4.5,
            preReleaseLeadSec: 0.58,
            label: `P${phaseNumber}: ${action.label}`,
            role: isDummy ? 'Strike off dummy' : 'Wide off screen',
            customPassBezier,
            passRelation: isDummy ? 'behind_decoy' : 'in_front_of_runner',
            refJersey: refJ,
          });

          // Register 0.25s defender hesitation/bite window
          decoyWindows.push({
            phaseNumber,
            kind: action.type,
            decoyJersey: refJ,
            realTargetJersey: to,
            commitSec: decoyCommitSec,
            launchSec: passRes.launchSec,
            catchSec: passRes.catchSec,
            hesitationStartSec: passRes.launchSec - 0.08,
            hesitationEndSec: passRes.launchSec - 0.08 + DEFENDER_DECOY_HESITATION_SEC,
            decoyPos: decoyPosAtLaunch,
          });

          callouts.push({
            startSec: passRes.launchSec - 0.2,
            endSec: passRes.catchSec + 0.8,
            phaseNumber,
            text: isDummy
              ? `P${phaseNumber} · Dummy behind #${refJ} → #${to}`
              : `P${phaseNumber} · Screen past #${refJ} → #${to}`,
          });
          break;
        }

        case 'switch': {
          const a = action.from ?? carrierJersey;
          const b = action.to ?? 12;
          const pa = getCursorPos(tracks, a, tCursor, getBase(a));
          const openSign = pa.y <= 0.5 ? 1 : -1;
          const angleOut = clampToPitch({
            x: pa.x + metersToNormX(3.0),
            y: pa.y + openSign * metersToNormY(3.8),
          });
          appendSegment(tracks, a, {
            startSec: tCursor - 0.15,
            endSec: tCursor + 0.55,
            bezier: buildSmoothArcBezier(pa, angleOut, openSign * 1.4),
            ease: 'sprint',
            role: 'Angle out & pop',
          });
          const cutTarget = clampToPitch({
            x: pa.x + metersToNormX(1.6),
            y: pa.y + openSign * metersToNormY(2.2),
          });
          scheduleTimedPass({
            phaseNumber,
            from: a,
            to: b,
            passKind: 'pop_pass',
            actionType: 'switch',
            receiverTarget: cutTarget,
            receiverArcBendMeters: openSign * -2.6,
            depthMeters: 3.6,
            preReleaseLeadSec: 0.48,
            label: `P${phaseNumber}: ${action.label}`,
            role: 'Switch cutter',
          });
          break;
        }

        case 'loop_wrap': {
          const looper = action.from ?? carrierJersey;
          const pivot = action.to ?? action.refPlayer ?? 12;
          const pPivot = getCursorPos(tracks, pivot, tCursor, getBase(pivot));
          const firstPass = scheduleTimedPass({
            phaseNumber,
            from: looper,
            to: pivot,
            passKind: 'spin_pass',
            actionType: 'loop_wrap',
            receiverTarget: clampToPitch({ x: pPivot.x + metersToNormX(1.2), y: pPivot.y }),
            label: `P${phaseNumber}: #${looper} → #${pivot}`,
            role: 'Loop pivot',
            passerFollowThroughRole: 'Wrap curve',
          });
          const openSign = pPivot.y <= 0.5 ? 1 : -1;
          const wrapEnd = clampToPitch({
            x: firstPass.targetPos.x + metersToNormX(1.4),
            y: firstPass.targetPos.y + openSign * metersToNormY(7.8),
          });
          // Looper arcs smoothly BEHIND the pivot for outside return pass
          const lStart = getCursorPos(tracks, looper, firstPass.launchSec + 0.05, getBase(looper));
          appendSegment(tracks, looper, {
            startSec: firstPass.launchSec + 0.05,
            endSec: tCursor + 0.72,
            bezier: buildSmoothArcBezier(lStart, wrapEnd, openSign * -3.5),
            ease: 'sprint',
            role: 'Loop around',
          });
          scheduleTimedPass({
            phaseNumber,
            from: pivot,
            to: looper,
            passKind: 'spin_pass',
            actionType: 'loop_wrap',
            receiverTarget: wrapEnd,
            receiverArcBendMeters: openSign * -2.2,
            depthMeters: 3.0,
            preReleaseLeadSec: 0.45,
            label: `P${phaseNumber}: Return to #${looper}`,
            role: 'Loop receiver',
          });
          break;
        }

        case 'around_the_corner': {
          const pod = action.players && action.players.length > 0 ? action.players : [4, 5, 7];
          const openSign = getSideSign(action.fieldSide === 'left' ? 'left' : 'right');
          const ruckPos = { x: lastRuckAnchor.pitchX, y: lastRuckAnchor.lateralX };

          // Pod connects tightly as lead carrier + two hip supports curving around breakdown
          const podStartSec = tCursor - 0.15;
          pod.forEach((j, idx) => {
            const pNow = getCursorPos(tracks, j, podStartSec, getBase(j));
            const target = clampToPitch({
              x: ruckPos.x + metersToNormX(0.4 - idx * 0.9),
              y: ruckPos.y + openSign * metersToNormY(6.2 + idx * 2.2),
            });
            // Already folding early if scheduled in prior phase!
            if (distMeters(pNow, target) > 0.8) {
              appendSegment(tracks, j, {
                startSec: podStartSec,
                endSec: tCursor + 0.95,
                bezier: buildSmoothArcBezier(pNow, target, openSign * -1.8),
                ease: 'depth',
                role: idx === 0 ? 'Pod lead' : 'Pod hip support',
              });
            }
          });
          callouts.push({
            startSec: tCursor,
            endSec: tCursor + 1.1,
            phaseNumber,
            text: `P${phaseNumber} · Pod ${pod.map((n) => `#${n}`).join('/')} around corner`,
          });
          tCursor += 0.35;
          break;
        }

        case 'sweep_back': {
          const sweepSign = getSideSign(action.fieldSide === 'left' ? 'left' : 'right');
          const runners = action.players ?? [action.to ?? 10];
          runners.forEach((j, idx) => {
            const start = getCursorPos(tracks, j, tCursor, getBase(j));
            const end = clampToPitch({
              x: lastRuckAnchor.pitchX - metersToNormX(2.6 + idx * 0.6),
              y: lastRuckAnchor.lateralX + sweepSign * metersToNormY(7.8 + idx * 3.8),
            });
            appendSegment(tracks, j, {
              startSec: tCursor - 0.25,
              endSec: tCursor + 0.95,
              bezier: buildSmoothArcBezier(start, end, sweepSign * -3.5),
              ease: 'sprint',
              role: 'Sweep back',
            });
          });
          tCursor += 0.45;
          break;
        }

        case 'flat_and_wide': {
          const runner = action.to ?? action.players?.[0] ?? 15;
          const targetY =
            action.fieldSide === 'left' ? 0.1 : action.fieldSide === 'right' ? 0.9 : getBase(runner).y;
          const start = getCursorPos(tracks, runner, tCursor, getBase(runner));
          const end = clampToPitch({
            x: start.x + metersToNormX(12.5),
            y: targetY,
          });
          appendSegment(tracks, runner, {
            startSec: tCursor,
            endSec: tCursor + 1.45,
            bezier: buildSmoothArcBezier(start, end, action.fieldSide === 'left' ? 1.5 : -1.5),
            ease: 'sprint',
            role: 'Flat & wide sprint',
          });
          pushHoldBall(tCursor + 1.45, runner);
          addCue(runner, phaseNumber, tCursor, tCursor + 1.45, `P${phaseNumber}: Hit flat & wide`, 'Touchline finish');
          callouts.push({
            startSec: tCursor,
            endSec: tCursor + 1.45,
            phaseNumber,
            text: `P${phaseNumber} · #${runner} flat & wide at full pace`,
          });
          tCursor += 1.45;
          lastBallPos = end;
          break;
        }

        case 'crash_carry': {
          const runner = action.from ?? action.players?.[0] ?? carrierJersey;
          const start = getCursorPos(tracks, runner, tCursor, getBase(runner));
          const end = clampToPitch({ x: start.x + metersToNormX(5.2), y: start.y });
          appendSegment(tracks, runner, {
            startSec: tCursor,
            endSec: tCursor + 0.85,
            bezier: buildLineBezier(start, end),
            ease: 'sprint',
            role: 'Crash carry',
          });
          pushHoldBall(tCursor + 0.85, runner);
          lastBallPos = end;
          carrierJersey = runner;
          tCursor += 0.85;
          break;
        }

        case 'drift': {
          const players = action.players && action.players.length > 0 ? action.players : [10, 12, 13];
          const openSign = lastRuckAnchor.opensideResolved === 'left' ? -1 : 1;
          players.forEach((j) => {
            const start = getCursorPos(tracks, j, tCursor, getBase(j));
            const end = clampToPitch({
              x: start.x + metersToNormX(2.6),
              y: start.y + openSign * metersToNormY(4.2),
            });
            appendSegment(tracks, j, {
              startSec: tCursor,
              endSec: tCursor + 0.75,
              bezier: buildSmoothArcBezier(start, end, openSign * 0.6),
              ease: 'kinematic',
              role: 'Drift laterally',
            });
          });
          tCursor += 0.65;
          break;
        }

        case 'play_wide': {
          const openSign = action.fieldSide === 'left' ? -1 : 1;
          const runners = action.players && action.players.length > 0 ? action.players : [13, 14];
          runners.forEach((j, idx) => {
            const start = getCursorPos(tracks, j, tCursor, getBase(j));
            const end = clampToPitch({
              x: start.x + metersToNormX(4.2),
              y: clamp(start.y + openSign * metersToNormY(7.0 + idx * 3.0), 0.1, 0.9),
            });
            appendSegment(tracks, j, {
              startSec: tCursor,
              endSec: tCursor + 0.95,
              bezier: buildSmoothArcBezier(start, end, openSign * 1.4),
              ease: 'sprint',
              role: 'Play wide',
            });
          });
          tCursor += 0.75;
          break;
        }

        case 'ruck': {
          const contactPos = clampToPitch({
            x: phase.endRuck.pitchX,
            y: phase.endRuck.lateralX,
          });
          const carrierStart = getCursorPos(tracks, carrierJersey, tCursor, lastBallPos);
          const legDriveEnd = clampToPitch({
            x: contactPos.x + metersToNormX(1.5), // Realistic 1–2m leg drive past contact
            y: contactPos.y,
          });

          const contactSec = tCursor + 0.25;
          const legDriveEndSec = contactSec + RUCK_LEG_DRIVE_SEC;
          const clearSec = contactSec + ruckClearDuration;
          const cleanArrivalSec = contactSec + Math.min(RUCK_CLEANER_MIN_SEC + 0.25, ruckClearDuration * 0.52);

          appendSegment(tracks, carrierJersey, {
            startSec: tCursor,
            endSec: legDriveEndSec,
            bezier: buildLineBezier(carrierStart, legDriveEnd),
            ease: 'sprint',
            role: 'Leg drive & present',
          });
          pushHoldBall(legDriveEndSec, carrierJersey);

          // Find explicit cleaners from clean_ruck action in this phase or 2 nearest forwards
          const cleanAct = phase.actions.find((a) => a.type === 'clean_ruck');
          const cleaners: number[] =
            cleanAct && cleanAct.players && cleanAct.players.length > 0
              ? cleanAct.players
              : [1, 2, 3, 4, 5, 6, 7, 8]
                  .filter((j) => j !== carrierJersey)
                  .sort(
                    (a, b) =>
                      distMeters(getCursorPos(tracks, a, contactSec, getBase(a)), legDriveEnd) -
                      distMeters(getCursorPos(tracks, b, contactSec, getBase(b)), legDriveEnd),
                  )
                  .slice(0, 2);

          // Cleaners sprint in through gate within 0.6s–1.1s
          cleaners.forEach((cj, idx) => {
            const cStart = getCursorPos(tracks, cj, contactSec - 0.15, getBase(cj));
            const side = idx % 2 === 0 ? -1 : 1;
            const cTarget = clampToPitch({
              x: legDriveEnd.x - metersToNormX(1.2),
              y: legDriveEnd.y + side * metersToNormY(1.4),
            });
            const cArrival = clamp(
              contactSec + 0.6 + idx * 0.16,
              contactSec + 0.55,
              Math.max(contactSec + 0.7, clearSec - 0.3),
            );
            appendSegment(tracks, cj, {
              startSec: contactSec - 0.15,
              endSec: cArrival,
              bezier: buildSmoothArcBezier(cStart, cTarget, side * 0.9),
              ease: 'sprint',
              role: 'Clean ruck',
            });
            addCue(cj, phaseNumber, contactSec - 0.15, cArrival, `Clean P${phaseNumber} ruck`, 'Cleaner');
          });

          // #9 arrives at base ready to clear smoothly on tempo
          const p9Cur = getCursorPos(tracks, 9, contactSec, getBase(9));
          const p9Target = clampToPitch({
            x: legDriveEnd.x - metersToNormX(1.8),
            y: legDriveEnd.y + (legDriveEnd.y <= 0.5 ? 0.01 : -0.01),
          });
          appendSegment(tracks, 9, {
            startSec: contactSec,
            endSec: Math.max(contactSec + 0.5, clearSec - 0.15),
            bezier: buildSmoothArcBezier(p9Cur, p9Target, 0.7),
            ease: 'sprint',
            role: 'Arrive base (#9)',
          });

          ballEvents.push({
            kind: 'ruck',
            startSec: legDriveEndSec,
            endSec: clearSec,
          });
          lastHoldStart = clearSec;

          ruckEvents.push({
            ruckIndex: action.ruckIndex ?? ruckEvents.length + 1,
            phaseNumber,
            x: legDriveEnd.x,
            y: legDriveEnd.y,
            contactSec,
            legDriveEndSec,
            cleanArrivalSec,
            clearSec,
            cleanerJerseys: cleaners,
          });

          callouts.push({
            startSec: contactSec,
            endSec: clearSec,
            phaseNumber,
            text: `P${phaseNumber} · Ruck (${ruckTempo === 'quick' ? '2.0s' : ruckTempo === 'normal' ? '3.0s' : '4.5s'}) · Clean ${cleaners.map((c) => `#${c}`).join('&')}`,
          });

          lastRuckAnchor = {
            ...phase.endRuck,
            pitchX: legDriveEnd.x,
            lateralX: legDriveEnd.y,
          };
          lastBallPos = legDriveEnd;
          carrierJersey = 9;
          tCursor = clearSec;
          break;
        }

        case 'clean_ruck':
          // Handled seamlessly inside `ruck` event above
          break;

        case 'box_kick':
        case 'cross_kick':
        case 'chip_kick':
        case 'grubber': {
          const kickType = action.type as KickPhysicsKind;
          const kicker = action.kicker ?? carrierJersey;
          const kp = getCursorPos(tracks, kicker, tCursor, getBase(kicker));
          const prof = KICK_PROFILES[kickType];
          const targetP = action.to ? getCursorPos(tracks, action.to, tCursor, getBase(action.to)) : null;
          const landing = targetP
            ? clampToPitch({ x: targetP.x + metersToNormX(8.5), y: targetP.y })
            : clampToPitch({
                x: kp.x + metersToNormX(kickType === 'grubber' ? 14 : 22),
                y: action.fieldSide === 'left' ? 0.14 : action.fieldSide === 'right' ? 0.86 : kp.y,
              });

          const launchSec = tCursor;
          const landSec = launchSec + prof.hangTimeSec;
          pushHoldBall(launchSec, kicker);
          ballEvents.push({
            kind: 'flight',
            startSec: launchSec,
            endSec: landSec,
            fromJersey: kicker,
            toJersey: action.to,
            flightKind: kickType,
            bezier: buildSmoothArcBezier(kp, landing, kickType === 'cross_kick' ? 1.4 : 0.4),
            peakZ: prof.peakZ,
          });
          lastHoldStart = landSec;

          // Chasers sprint onto landing zone
          (action.chaserIds ?? [11, 14, 15]).forEach((cj) => {
            const cs = getCursorPos(tracks, cj, launchSec, getBase(cj));
            const ct = clampToPitch({
              x: Math.min(landing.x, cs.x + metersToNormX(prof.hangTimeSec * 7.5)),
              y: cs.y + (landing.y - cs.y) * 0.45,
            });
            appendSegment(tracks, cj, {
              startSec: launchSec,
              endSec: landSec,
              bezier: buildLineBezier(cs, ct),
              ease: 'sprint',
              role: 'Kick chase',
            });
          });
          lastBallPos = landing;
          carrierJersey = action.to ?? kicker;
          tCursor = landSec;
          break;
        }
      }
    }

    phases.push({
      phaseNumber,
      label: `Phase ${phaseNumber}`,
      startSec: phaseStartSec,
      endSec: tCursor,
      startRuck: phase.startRuck,
      endRuck: lastRuckAnchor,
    });
  }

  const totalDurationSec = Math.max(tCursor + 0.65, 2.5);
  pushHoldBall(totalDurationSec, carrierJersey);

  // Sample ball helper for living-pitch off-the-ball AI
  const sampleBallQuick = (tSec: number): Vec2 => {
    for (const ev of ballEvents) {
      if (tSec >= ev.startSec && tSec <= ev.endSec) {
        if (ev.kind === 'flight' && ev.bezier) {
          const u = (tSec - ev.startSec) / Math.max(0.01, ev.endSec - ev.startSec);
          return evalCubicBezier(ev.bezier, ev.flightKind === 'grubber' ? evaluateGrubberProgress(u) : u);
        }
        if (ev.kind === 'hold' && ev.carrierJersey) {
          return getCursorPos(tracks, ev.carrierJersey, tSec, lastBallPos);
        }
        return lastBallPos;
      }
    }
    return lastBallPos;
  };

  // LIVING-PITCH AI GAP FILLER: Guarantee ZERO frozen players anywhere across [0, totalDurationSec]!
  for (let j = 1; j <= 15; j++) {
    const existing = (tracks[j] ?? []).sort((a, b) => a.startSec - b.startSec);
    const filled: PlayerMotionSegment[] = [];
    const base = getBase(j);

    const makeLivingSegment = (startSec: number, endSec: number, startPos: Vec2, endPosOverride?: Vec2): PlayerMotionSegment => {
      const dur = Math.max(0.08, endSec - startSec);
      const ballMid = sampleBallQuick(startSec + dur * 0.5);
      const prof = getPlayerSpeedProfile(j);

      let target = endPosOverride;
      let role = 'Live reload';

      if (!target) {
        if (j === 15 || j === 11 || j === 14) {
          // Backfield pendulum tracking ball X/lateral position
          const wingOffset = j === 11 ? -0.28 : j === 14 ? 0.28 : 0.0;
          const desiredY = clamp(ballMid.y + wingOffset, 0.1, 0.9);
          const desiredX = j === 15 ? ballMid.x - metersToNormX(14) : ballMid.x - metersToNormX(4.5);
          const dx = desiredX - startPos.x;
          const dy = desiredY - startPos.y;
          const moveScale = clamp((dur * prof.foldSpeedMps) / Math.max(0.5, distMeters(startPos, { x: desiredX, y: desiredY })), 0.18, 0.72);
          target = clampToPitch({ x: startPos.x + dx * moveScale, y: startPos.y + dy * moveScale });
          role = j === 15 ? 'Pendulum cover' : 'Track ball width';
        } else if (j === 9) {
          // #9 always shadows active carrier / next breakdown
          const desiredX = ballMid.x - metersToNormX(2.4);
          const desiredY = ballMid.y + 0.01;
          target = clampToPitch({
            x: startPos.x + (desiredX - startPos.x) * 0.55,
            y: startPos.y + (desiredY - startPos.y) * 0.55,
          });
          role = 'Track ball (#9)';
        } else if (j <= 8) {
          // Uninvolved forwards fold/jog steadily at 4.5–5.5 m/s toward active breakdown/openside corner
          const openSign = ballMid.y <= 0.5 ? 1 : -1;
          const desiredX = ballMid.x - metersToNormX(3.5 + (j % 3) * 1.4);
          const desiredY = ballMid.y + openSign * metersToNormY(4 + (j % 4) * 2.2);
          const maxStepM = dur * clamp(prof.foldSpeedMps, 4.5, 5.5) * 0.55;
          const dM = Math.max(0.1, distMeters(startPos, { x: desiredX, y: desiredY }));
          const frac = clamp(maxStepM / dM, 0.15, 0.85);
          target = clampToPitch({
            x: startPos.x + (desiredX - startPos.x) * frac,
            y: startPos.y + (desiredY - startPos.y) * frac,
          });
          role = 'Fold / reload';
        } else {
          // Backs maintain subtle forward depth glide & lateral tracking
          target = clampToPitch({
            x: startPos.x + metersToNormX(dur * 1.4),
            y: startPos.y + (ballMid.y - startPos.y) * 0.16,
          });
          role = 'Live drift';
        }
      }

      // Ensure non-zero flowing movement (never static 0.0 m/s!)
      if (distMeters(startPos, target) < dur * 1.15) {
        const driftSign = j % 2 === 0 ? 1 : -1;
        target = clampToPitch({
          x: startPos.x + metersToNormX(dur * 1.45),
          y: startPos.y + metersToNormY(driftSign * dur * 0.55),
        });
      }

      return {
        startSec,
        endSec,
        bezier: buildSmoothArcBezier(startPos, target, (j % 2 === 0 ? 1 : -1) * 0.45),
        ease: 'jog',
        role,
      };
    };

    if (existing.length === 0) {
      // Split into gentle multi-arc segments across the whole timeline so player constantly adjusts with ball
      let c = 0;
      let curPos = base;
      while (c < totalDurationSec - 0.05) {
        const segEnd = Math.min(totalDurationSec, c + 1.8);
        const seg = makeLivingSegment(c, segEnd, curPos);
        filled.push(seg);
        curPos = seg.bezier.p3;
        c = segEnd;
      }
    } else {
      // Fill before first segment
      if (existing[0].startSec > 0.04) {
        filled.push(makeLivingSegment(0, existing[0].startSec, base, existing[0].bezier.p0));
      }
      for (let i = 0; i < existing.length; i++) {
        filled.push(existing[i]);
        const next = existing[i + 1];
        if (next && next.startSec > existing[i].endSec + 0.04) {
          filled.push(
            makeLivingSegment(existing[i].endSec, next.startSec, existing[i].bezier.p3, next.bezier.p0),
          );
        }
      }
      // Fill after last segment until totalDurationSec
      const last = existing[existing.length - 1];
      if (totalDurationSec > last.endSec + 0.04) {
        filled.push(makeLivingSegment(last.endSec, totalDurationSec, last.bezier.p3));
      }
    }

    // Safeguard: ensure zero segments degenerate to p0 === p3 (living-pitch continuity)
    for (let i = 0; i < filled.length; i++) {
      const s = filled[i];
      const dur = Math.max(0.08, s.endSec - s.startSec);
      const chordM = distMeters(s.bezier.p0, s.bezier.p3);
      const ctrlSpanM =
        distMeters(s.bezier.p0, s.bezier.p1) +
        distMeters(s.bezier.p1, s.bezier.p2) +
        distMeters(s.bezier.p2, s.bezier.p3);
      if (chordM < 0.4 && ctrlSpanM < 0.8) {
        const dx = metersToNormX(Math.min(2.6, dur * 1.4));
        const dy = metersToNormY((j % 2 === 0 ? 1 : -1) * Math.min(2.0, dur * 1.1));
        filled[i] = {
          ...s,
          bezier: {
            p0: s.bezier.p0,
            p1: clampToPitch({ x: s.bezier.p0.x + dx, y: s.bezier.p0.y + dy }),
            p2: clampToPitch({ x: s.bezier.p3.x + dx * 0.55, y: s.bezier.p3.y - dy * 0.45 }),
            p3: s.bezier.p3,
          },
        };
      }
    }

    tracks[j] = filled;
  }

  // Build full 15v15 spatial simulation timeline using rugbySpatialEngine
  const startCarrierJersey =
    startStep.ball.carrierId && startStep.ball.carrierId.startsWith('home-')
      ? Number(startStep.ball.carrierId.replace('home-', ''))
      : 9;
  const bakedSpatial = bakeSpatialTimeline({
    initialPlayers,
    startBallNorm: { x: startStep.ball.x, y: startStep.ball.y },
    startCarrierJersey,
    totalDurationSec,
    attackStructure,
    defenseSystem: toDefenseSystem(defenceMode),
    tracks,
    ballEvents,
    ruckEvents,
    decoyWindows,
    loggedEvents: opts.loggedEvents ?? [],
    freeMode: false,
  });

  // Build legacy defender specs list for metadata compatibility
  const attackLineX = getBase(10).x + metersToNormX(6.5);
  const startY = startStep.ball.y;
  const openSign = startY <= 0.5 ? 1 : -1;
  const defenders: DroneDefenderSpec[] = [
    { id: 'def-1', label: 'P', role: 'pillar', baseLateralOffsetMeters: -2.5 * openSign, startPos: clampToPitch({ x: attackLineX, y: startY - openSign * metersToNormY(2.5) }) },
    { id: 'def-2', label: '2', role: 'post', baseLateralOffsetMeters: 2.5 * openSign, startPos: clampToPitch({ x: attackLineX, y: startY + openSign * metersToNormY(2.5) }) },
    { id: 'def-3', label: '3', role: 'guard', baseLateralOffsetMeters: 8.5 * openSign, startPos: clampToPitch({ x: attackLineX + metersToNormX(1), y: startY + openSign * metersToNormY(8.5) }) },
    { id: 'def-4', label: '4', role: 'midfield', baseLateralOffsetMeters: 15.5 * openSign, startPos: clampToPitch({ x: attackLineX + metersToNormX(1.5), y: startY + openSign * metersToNormY(15.5) }) },
    { id: 'def-5', label: '5', role: 'edge', baseLateralOffsetMeters: 23.0 * openSign, startPos: clampToPitch({ x: attackLineX + metersToNormX(2.2), y: startY + openSign * metersToNormY(23.0) }) },
    { id: 'def-6', label: 'F', role: 'backfield', baseLateralOffsetMeters: 0, startPos: clampToPitch({ x: attackLineX + metersToNormX(18), y: 0.5 }) },
  ];

  return {
    totalDurationSec,
    ruckTempo,
    defenceMode,
    attackStructure,
    initialPlayers,
    tracks,
    ballEvents,
    ruckEvents,
    decoyWindows,
    preReleaseEvents,
    phases,
    playerCues,
    defenders,
    callouts,
    spatialDtSec: bakedSpatial.dt,
    spatialSnapshots: bakedSpatial.snapshots,
  };
}

/**
 * Evaluate the continuous drone timeline at any exact timestamp `timeSec`.
 */
export function evaluateDroneTimelineAtTime(
  timeline: DronePlayTimeline,
  rawTimeSec: number,
  opts: EvaluateDroneOptions = {},
): DroneEvaluatedFrame {
  const timeSec = clamp(rawTimeSec, 0, timeline.totalDurationSec);
  const defenceMode = opts.defenceMode ?? timeline.defenceMode;
  const showTrails = Boolean(opts.showTrails);
  const spotlightJersey = opts.spotlightJersey ?? null;

  const basePosMap = new Map<number, Vec2>();
  for (const p of timeline.initialPlayers) {
    if (p.team === 'home') basePosMap.set(p.jersey, { x: p.x, y: p.y });
  }
  const getBase = (j: number): Vec2 => basePosMap.get(j) ?? { x: 0.45, y: 0.5 };

  // Sample 15v15 spatial simulation snapshot at current timestamp
  const spatialSnap = sampleSpatialSnapshot(timeline, timeSec);
  const isFreeSpatial = timeline.ballEvents.length === 0 && spatialSnap !== null;

  // 1. Evaluate ball state
  let ballX = spatialSnap?.ballX ?? (timeline.initialPlayers[0]?.x ?? 0.5);
  let ballY = spatialSnap?.ballY ?? (timeline.initialPlayers[0]?.y ?? 0.5);
  let ballZ = 0;
  let carrierId: string | null = spatialSnap?.ballCarrierId ?? null;
  let inFlight = false;
  let flightKind: BallFlightPhysicsKind | null = null;

  if (!isFreeSpatial) {
    for (const ev of timeline.ballEvents) {
      if (timeSec >= ev.startSec && timeSec <= ev.endSec) {
        if (ev.kind === 'hold' && ev.carrierJersey !== undefined) {
          const p = sampleTrackAt(timeline.tracks, ev.carrierJersey, timeSec, getBase(ev.carrierJersey));
          ballX = clamp(p.pos.x + 0.011, 0.04, 0.96);
          ballY = clamp(p.pos.y + 0.005, 0.04, 0.96);
          ballZ = 0;
          carrierId = `home-${ev.carrierJersey}`;
        } else if (ev.kind === 'flight' && ev.bezier && ev.flightKind) {
          const span = Math.max(0.01, ev.endSec - ev.startSec);
          const uRaw = clamp((timeSec - ev.startSec) / span, 0, 1);
          const uPos = ev.flightKind === 'grubber' ? evaluateGrubberProgress(uRaw) : uRaw;
          const pos = evalCubicBezier(ev.bezier, uPos);
          ballX = pos.x;
          ballY = pos.y;
          ballZ = evaluateBallArcZ(uRaw, ev.flightKind, ev.peakZ);
          carrierId = null;
          inFlight = true;
          flightKind = ev.flightKind;
        } else if (ev.kind === 'ruck') {
          const r = timeline.ruckEvents.find((rk) => timeSec >= rk.legDriveEndSec && timeSec <= rk.clearSec);
          ballX = r ? r.x : ballX;
          ballY = r ? r.y : ballY;
          ballZ = 0;
          carrierId = null;
        }
        break;
      }
    }
  }

  // If spatial engine triggered a manual TURNOVER/RUCK/LINE_BREAK, prefer its live ball state
  if (
    spatialSnap &&
    (spatialSnap.phase === 'TURNOVER' ||
      spatialSnap.phase === 'LINE_BREAK' ||
      (spatialSnap.phase === 'RUCK_FORMING' && !timeline.ruckEvents.some((r) => timeSec >= r.contactSec && timeSec <= r.clearSec)))
  ) {
    ballX = spatialSnap.ballX;
    ballY = spatialSnap.ballY;
    ballZ = 0;
    carrierId = spatialSnap.ballCarrierId;
    inFlight = false;
    flightKind = null;
  }

  // 2. Active phase, ruck, decoy, callout
  const activePhase =
    timeline.phases.find((ph) => timeSec >= ph.startSec && timeSec <= ph.endSec) ??
    timeline.phases[timeline.phases.length - 1];
  const activeRuck: DroneRuckEvent | null =
    timeline.ruckEvents.find((r) => timeSec >= r.contactSec && timeSec <= r.clearSec) ??
    (spatialSnap?.phase === 'RUCK_FORMING' && spatialSnap.ruckPos
      ? {
          ruckIndex: 0,
          phaseNumber: activePhase?.phaseNumber ?? 1,
          x: spatialSnap.ruckPos.x,
          y: spatialSnap.ruckPos.y,
          contactSec: timeSec,
          legDriveEndSec: timeSec,
          cleanArrivalSec: timeSec,
          clearSec: timeSec + 2.0,
          cleanerJerseys: [],
        }
      : null);
  const activeDecoy =
    timeline.decoyWindows.find((d) => timeSec >= d.hesitationStartSec && timeSec <= d.catchSec + 0.15) ??
    null;
  const activeCallout =
    timeline.callouts.find((c) => timeSec >= c.startSec && timeSec <= c.endSec) ?? null;

  // 3. Evaluate all 15 attacking players (respecting userLocked voice trajectories + live spatial roles)
  const players: DronePlayerFrame[] = [];
  for (let j = 1; j <= 15; j++) {
    const sp = spatialSnap?.home[j];
    const hasTrack = Boolean(timeline.tracks[j] && timeline.tracks[j].length > 0);
    const sample = hasTrack
      ? sampleTrackAt(timeline.tracks, j, timeSec, getBase(j))
      : null;
    const useSpatialPos =
      Boolean(sp) &&
      (isFreeSpatial ||
        spatialSnap?.phase === 'TURNOVER' ||
        spatialSnap?.phase === 'LINE_BREAK' ||
        !sample);

    const px = useSpatialPos && sp ? sp.x : (sample?.pos.x ?? getBase(j).x);
    const py = useSpatialPos && sp ? sp.y : (sample?.pos.y ?? getBase(j).y);
    const vx = useSpatialPos && sp ? sp.vx : (sample?.velNorm.x ?? 0);
    const vy = useSpatialPos && sp ? sp.vy : (sample?.velNorm.y ?? 0);
    const speedMps = useSpatialPos && sp ? sp.speedMps : (sample?.speedMps ?? 0);

    const speedMag = Math.hypot(vx, vy);
    let headingRad =
      useSpatialPos && sp
        ? sp.headingRad
        : speedMag > 0.004
          ? Math.atan2(vy, vx)
          : 0;

    if (inFlight && speedMag < 0.008) {
      headingRad = Math.atan2(ballY - py, ballX - px);
    }

    const isSpotlight = spotlightJersey === j;
    const isDimmed = spotlightJersey !== null && spotlightJersey !== j;

    let trail: DroneTrailPoint[] | undefined;
    if (showTrails || isSpotlight) {
      const lookback = isSpotlight ? 2.4 : 1.3;
      const steps = isSpotlight ? 18 : 10;
      trail = [];
      for (let i = steps; i >= 1; i--) {
        const ts = Math.max(0, timeSec - (lookback * i) / steps);
        const pt =
          useSpatialPos
            ? (() => {
                const sPt = sampleSpatialSnapshot(timeline, ts)?.home[j];
                return sPt ? { x: sPt.x, y: sPt.y } : getBase(j);
              })()
            : sampleTrackAt(timeline.tracks, j, ts, getBase(j)).pos;
        trail.push({
          x: pt.x,
          y: pt.y,
          alpha: (1 - i / (steps + 1)) * (isSpotlight ? 0.92 : 0.45),
        });
      }
    }

    players.push({
      id: `home-${j}`,
      team: 'home',
      jersey: j,
      x: px,
      y: py,
      vx,
      vy,
      speedMps,
      headingRad,
      role: sample?.role ?? (sp ? sp.dynamicRole : 'Support'),
      dynamicRole: sp?.dynamicRole,
      stamina: sp?.stamina,
      isLocked: sp?.isLocked ?? false,
      userLocked: sp?.userLocked ?? false,
      isDecoy: sample?.isDecoy ?? false,
      isHesitating: false,
      isSpotlight,
      isDimmed,
      trail,
    });
  }

  // 4. Evaluate all 15 defenders from the spatial engine (backfield pendulum, pillar/post, jackal, drift/blitz)
  const defenders: DronePlayerFrame[] = [];
  if (defenceMode !== 'off' && spatialSnap) {
    for (let j = 1; j <= 15; j++) {
      const sp = spatialSnap.away[j];
      if (!sp) continue;

      let trail: DroneTrailPoint[] | undefined;
      if (showTrails) {
        const lookback = 0.9;
        const steps = 6;
        trail = [];
        for (let i = steps; i >= 1; i--) {
          const ts = Math.max(0, timeSec - (lookback * i) / steps);
          const sPt = sampleSpatialSnapshot(timeline, ts)?.away[j];
          if (sPt) {
            trail.push({
              x: sPt.x,
              y: sPt.y,
              alpha: (1 - i / (steps + 1)) * 0.28,
            });
          }
        }
      }

      defenders.push({
        id: `away-${j}`,
        team: 'away',
        jersey: j,
        x: clamp(sp.x, 0.04, 0.96),
        y: clamp(sp.y, 0.04, 0.96),
        vx: sp.vx,
        vy: sp.vy,
        speedMps: sp.speedMps,
        headingRad: sp.headingRad,
        role: sp.dynamicRole,
        dynamicRole: sp.dynamicRole,
        stamina: sp.stamina,
        isLocked: sp.isLocked,
        isDecoy: false,
        isHesitating: sp.isHesitating,
        isSpotlight: false,
        isDimmed: spotlightJersey !== null,
        trail,
      });
    }
  }

  // 5. Player Mode spotlight curve across the full play
  let spotlightCurve: Vec2[] | undefined;
  let spotlightCue: DronePlayerCue | null = null;
  if (spotlightJersey !== null) {
    spotlightCurve = [];
    const samples = 48;
    const hasTrack = Boolean(timeline.tracks[spotlightJersey]?.length);
    for (let i = 0; i <= samples; i++) {
      const ts = (timeline.totalDurationSec * i) / samples;
      if (hasTrack && !isFreeSpatial) {
        spotlightCurve.push(sampleTrackAt(timeline.tracks, spotlightJersey, ts, getBase(spotlightJersey)).pos);
      } else {
        const sPt = sampleSpatialSnapshot(timeline, ts)?.home[spotlightJersey];
        if (sPt) spotlightCurve.push({ x: sPt.x, y: sPt.y });
      }
    }
    spotlightCue =
      timeline.playerCues.find(
        (c) => c.jersey === spotlightJersey && timeSec >= c.startSec - 0.3 && timeSec <= c.endSec + 0.5,
      ) ??
      timeline.playerCues.find((c) => c.jersey === spotlightJersey) ??
      null;
  }

  const phaseLabel =
    spatialSnap?.phase === 'LINE_BREAK'
      ? 'LINE BREAK · Intercept Pursuit'
      : spatialSnap?.phase === 'TURNOVER'
        ? `TURNOVER · ${spatialSnap.possession === 'B' ? 'Defence Counter' : 'Attack Regained'}`
        : activeCallout?.text ?? activePhase?.label ?? `${timeline.attackStructure} Spatial Sim`;

  const ballLocation = getPitchLocationContext(ballX, ballY);
  const gainlineLocation =
    typeof spatialSnap?.gainlineX === 'number'
      ? getPitchLocationContext(spatialSnap.gainlineX, ballY)
      : undefined;

  return {
    timeSec,
    phaseNumber: activePhase?.phaseNumber ?? 1,
    label: phaseLabel,
    gamePhase: spatialSnap?.phase,
    possession: spatialSnap?.possession,
    gainlineX: spatialSnap?.gainlineX,
    ballLocation,
    gainlineLocation,
    players,
    defenders,
    ball: {
      x: ballX,
      y: ballY,
      z: ballZ,
      carrierId,
      inFlight,
      flightKind,
      shadowOffsetX: ballZ * 4,
      shadowOffsetY: ballZ * 10,
    },
    activeRuck,
    activeDecoy,
    spotlightCurve,
    spotlightCue,
    totalDurationSec: timeline.totalDurationSec,
  };
}
