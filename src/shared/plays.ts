import { generateFormationPositions, ZONE_X } from './formations';
import {
  type BallTransfer,
  type BallTransferKind,
  type DrawingColor,
  type FieldZone,
  type FormationType,
  type LineoutSize,
  type PitchPlayer,
  type PlayCategory,
  type PlayStep,
  type PlayStepBall,
  type PlayStepPlayer,
  type RoomConfig,
  type TacticalPlay,
  type TeamSide,
  type TelestratorDrawing,
  PITCH_BOUNDS,
} from './types';

export const PLAY_CATEGORIES: Array<{ value: PlayCategory; label: string }> = [
  { value: 'scrum', label: 'Scrum' },
  { value: 'lineout', label: 'Lineout' },
  { value: 'kickoff', label: 'Kick-off / Restart' },
  { value: 'open_play', label: 'Open Play' },
  { value: 'dropout_22', label: '22m Dropout' },
  { value: 'dropout_goalline', label: 'Goal Line' },
];

export const FORMATION_LABELS: Record<FormationType, string> = {
  kickoff: 'Kick-off',
  scrum_center: 'Scrum Center',
  scrum_left: 'Scrum Left 15m',
  scrum_right: 'Scrum Right 15m',
  lineout_left: 'Lineout Left',
  lineout_right: 'Lineout Right',
  dropout_22: '22m Dropout',
  dropout_goalline: 'Goal Line Dropout',
  open_play_left: 'Open Play Left',
  open_play_center: 'Open Play Middle',
  open_play_right: 'Open Play Right',
};

export const ZONE_LABELS: Record<FieldZone, string> = {
  own5: 'Own 5m',
  own22: 'Own 22m',
  own10: 'Own 10m',
  halfway: '50m',
  opp10: 'Opp 10m',
  opp22: 'Opp 22m',
  opp5: 'Opp 5m',
};

export const TRANSFER_LABELS: Record<BallTransferKind, string> = {
  none: 'Hold',
  carry: 'Carry',
  pass: 'Pass',
  throw: 'Throw',
  kick: 'Kick',
  ruck_recycle: 'Ruck Recycle',
};

export const DEFAULT_TRANSFER_PEAK_Z: Record<BallTransferKind, number> = {
  none: 0,
  carry: 0,
  pass: 0.22,
  throw: 0.42,
  kick: 0.92,
  ruck_recycle: 0.14,
};

export function clampPitchX(x: number): number {
  return Math.max(PITCH_BOUNDS.MIN_X, Math.min(PITCH_BOUNDS.MAX_X, x));
}

export function clampPitchY(y: number): number {
  return Math.max(PITCH_BOUNDS.MIN_Y, Math.min(PITCH_BOUNDS.MAX_Y, y));
}

export function getCategoryFromFormation(formation: FormationType): PlayCategory {
  if (formation === 'scrum_left' || formation === 'scrum_center' || formation === 'scrum_right') {
    return 'scrum';
  }
  if (formation === 'lineout_left' || formation === 'lineout_right') {
    return 'lineout';
  }
  if (
    formation === 'open_play_left' ||
    formation === 'open_play_center' ||
    formation === 'open_play_right'
  ) {
    return 'open_play';
  }
  if (formation === 'dropout_22') return 'dropout_22';
  if (formation === 'dropout_goalline') return 'dropout_goalline';
  return 'kickoff';
}

export function getFormationAnchorY(formation: FormationType): number {
  if (formation === 'scrum_left' || formation === 'open_play_left') return PITCH_BOUNDS.TRAM_TOP_15;
  if (formation === 'scrum_right' || formation === 'open_play_right') {
    return PITCH_BOUNDS.TRAM_BOTTOM_15;
  }
  if (formation === 'lineout_left') return 0.055;
  if (formation === 'lineout_right') return 0.945;
  return 0.5;
}

export function isFormationLineout(formation: FormationType): boolean {
  return formation === 'lineout_left' || formation === 'lineout_right';
}

export function isFormationScrum(formation: FormationType): boolean {
  return (
    formation === 'scrum_left' ||
    formation === 'scrum_center' ||
    formation === 'scrum_right'
  );
}

export function isFormationOpenPlay(formation: FormationType): boolean {
  return (
    formation === 'open_play_left' ||
    formation === 'open_play_center' ||
    formation === 'open_play_right'
  );
}

export function getDefaultAnchorForZone(
  formation: FormationType,
  zone: FieldZone,
): FieldZone {
  if (formation === 'dropout_22') return 'own22';
  if (formation === 'dropout_goalline') return 'own5';
  return zone;
}

export function getTotalPlayDuration(steps: PlayStep[]): number {
  if (steps.length === 0) return 0;
  // Step 0 is the starting set-piece snapshot; animation transitions run Steps 1..N-1.
  // If a play has only 1 step, treat its duration as a short preview hold.
  if (steps.length === 1) return Math.max(0.8, steps[0].durationSec);
  let total = 0;
  for (let i = 1; i < steps.length; i++) {
    total += Math.max(0.4, steps[i].durationSec);
  }
  return total;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function getCarrierBallOffset(team: TeamSide): { dx: number; dy: number } {
  return { dx: team === 'home' ? 0.015 : -0.015, dy: 0.007 };
}

/**
 * Interpolates a player between two step positions.
 * When `tp.pathStyle === 'corner'`, the runner first sweeps in a smooth rounded arc
 * slightly deeper behind the breakdown/corner, then turns square and runs straight
 * forward onto the pass/catch spot (C1-continuous join into the straight finish).
 */
export function interpolatePlayerPosition(
  fp: PlayStepPlayer,
  tp: PlayStepPlayer,
  t: number,
): { x: number; y: number } {
  if (tp.pathStyle !== 'corner') {
    return {
      x: fp.x + (tp.x - fp.x) * t,
      y: fp.y + (tp.y - fp.y) * t,
    };
  }

  const dx = tp.x - fp.x;
  const dy = tp.y - fp.y;
  const absDy = Math.abs(dy);
  const dist = Math.hypot(dx, dy);

  if (dist <= 0.025 || absDy <= 0.02) {
    return {
      x: fp.x + dx * t,
      y: fp.y + dy * t,
    };
  }

  const attackDir = tp.team === 'home' ? 1 : -1;
  const straightLen = Math.min(0.055, Math.max(0.024, dist * 0.25));
  const midX = clampPitchX(tp.x - attackDir * straightLen);
  const mid = { x: midX, y: tp.y };

  // Drop slightly deeper behind the corner line so the runner curls square before accelerating.
  const baseBackX = attackDir === 1 ? Math.min(fp.x, midX) : Math.max(fp.x, midX);
  const backBow = Math.min(0.065, Math.max(0.032, absDy * 0.26));
  const ctrlX = clampPitchX(baseBackX - attackDir * backBow);
  const ctrl = { x: ctrlX, y: tp.y };

  const polyArcLen =
    Math.hypot(ctrl.x - fp.x, ctrl.y - fp.y) + Math.hypot(mid.x - ctrl.x, mid.y - ctrl.y);
  const approxArcLen = 0.5 * (Math.hypot(mid.x - fp.x, mid.y - fp.y) + polyArcLen);
  const actualStraightLen = Math.abs(tp.x - mid.x);
  const totalLen = approxArcLen + actualStraightLen;
  const arcFrac =
    totalLen > 0.0001 ? Math.min(0.76, Math.max(0.55, approxArcLen / totalLen)) : 0.65;

  if (t <= arcFrac) {
    const s = arcFrac > 0.0001 ? t / arcFrac : 1;
    const om = 1 - s;
    return {
      x: clampPitchX(om * om * fp.x + 2 * om * s * ctrl.x + s * s * mid.x),
      y: clampPitchY(om * om * fp.y + 2 * om * s * ctrl.y + s * s * mid.y),
    };
  }

  const r = (t - arcFrac) / Math.max(0.0001, 1 - arcFrac);
  return {
    x: clampPitchX(mid.x + (tp.x - mid.x) * r),
    y: tp.y,
  };
}

export interface EvaluatedPlayFrame {
  stepIndex: number; // active destination step index (0 for single-step)
  prevStepIndex: number;
  localProgress: number; // 0..1 within current step transition
  players: PlayStepPlayer[];
  ball: { x: number; y: number; z: number; carrierId: string | null };
  activeTransfer: BallTransfer | null;
  label: string;
  drawings: TelestratorDrawing[];
  totalDurationSec: number;
}

export function evaluatePlayAtTime(
  steps: PlayStep[],
  timeSec: number,
): EvaluatedPlayFrame {
  if (steps.length === 0) {
    return {
      stepIndex: 0,
      prevStepIndex: 0,
      localProgress: 0,
      players: [],
      ball: { x: 0.5, y: 0.5, z: 0, carrierId: null },
      activeTransfer: null,
      label: '',
      drawings: [],
      totalDurationSec: 0,
    };
  }

  const totalDurationSec = getTotalPlayDuration(steps);

  if (steps.length === 1) {
    const s = steps[0];
    return {
      stepIndex: 0,
      prevStepIndex: 0,
      localProgress: Math.min(1, Math.max(0, timeSec / Math.max(0.8, s.durationSec))),
      players: s.players.map((p) => ({ ...p })),
      ball: { x: s.ball.x, y: s.ball.y, z: 0, carrierId: s.ball.carrierId },
      activeTransfer: s.ballTransfer,
      label: s.label,
      drawings: s.drawings,
      totalDurationSec,
    };
  }

  const clampedTime = Math.max(0, Math.min(totalDurationSec, timeSec));
  let elapsed = 0;
  let stepIndex = 1;
  let stepDuration = Math.max(0.4, steps[1].durationSec);

  for (let i = 1; i < steps.length; i++) {
    const dur = Math.max(0.4, steps[i].durationSec);
    if (clampedTime <= elapsed + dur || i === steps.length - 1) {
      stepIndex = i;
      stepDuration = dur;
      break;
    }
    elapsed += dur;
  }

  const prevStepIndex = stepIndex - 1;
  const fromStep = steps[prevStepIndex];
  const toStep = steps[stepIndex];
  const u = Math.max(0, Math.min(1, (clampedTime - elapsed) / stepDuration));
  const eased = easeInOutCubic(u);

  const fromMap = new Map<string, PlayStepPlayer>();
  for (const p of fromStep.players) fromMap.set(p.id, p);

  const players: PlayStepPlayer[] = toStep.players.map((tp) => {
    const fp = fromMap.get(tp.id) ?? tp;
    const pos = interpolatePlayerPosition(fp, tp, eased);
    return {
      id: tp.id,
      team: tp.team,
      jersey: tp.jersey,
      x: pos.x,
      y: pos.y,
    };
  });

  const playerMap = new Map<string, PlayStepPlayer>();
  for (const p of players) playerMap.set(p.id, p);

  const transfer = toStep.ballTransfer;
  let ballX = fromStep.ball.x + (toStep.ball.x - fromStep.ball.x) * eased;
  let ballY = fromStep.ball.y + (toStep.ball.y - fromStep.ball.y) * eased;
  let ballZ = 0;
  let carrierId: string | null = u >= 0.99 ? toStep.ball.carrierId : fromStep.ball.carrierId;

  if (transfer && transfer.kind !== 'none') {
    const fromPlayer =
      (transfer.fromPlayerId ? playerMap.get(transfer.fromPlayerId) : null) ??
      (fromStep.ball.carrierId ? playerMap.get(fromStep.ball.carrierId) : null);
    const toPlayer =
      (transfer.toPlayerId ? playerMap.get(transfer.toPlayerId) : null) ??
      (toStep.ball.carrierId ? playerMap.get(toStep.ball.carrierId) : null);

    if (transfer.kind === 'carry') {
      const holder = toPlayer ?? fromPlayer;
      if (holder) {
        const off = getCarrierBallOffset(holder.team);
        ballX = clampPitchX(holder.x + off.dx);
        ballY = clampPitchY(holder.y + off.dy);
        carrierId = holder.id;
      }
      ballZ = 0;
    } else if (transfer.kind === 'ruck_recycle') {
      // First 35%: ball sits in breakdown spot; next 65%: zips cleanly to receiver (e.g. #9)
      if (u < 0.35) {
        ballX = fromStep.ball.x;
        ballY = fromStep.ball.y;
        ballZ = 0;
        carrierId = null;
      } else {
        const ru = (u - 0.35) / 0.65;
        const rEase = easeInOutCubic(ru);
        const startX = fromStep.ball.x;
        const startY = fromStep.ball.y;
        const endOff = toPlayer ? getCarrierBallOffset(toPlayer.team) : { dx: 0, dy: 0 };
        const endX = toPlayer ? clampPitchX(toPlayer.x + endOff.dx) : toStep.ball.x;
        const endY = toPlayer ? clampPitchY(toPlayer.y + endOff.dy) : toStep.ball.y;
        ballX = startX + (endX - startX) * rEase;
        ballY = startY + (endY - startY) * rEase;
        ballZ = 4 * (transfer.peakZ || 0.14) * ru * (1 - ru);
        carrierId = ru >= 0.96 ? (toPlayer?.id ?? toStep.ball.carrierId) : null;
      }
    } else {
      // 'pass' | 'throw' | 'kick'
      // Compute the passer's exact moving hand position at release (launchU) and
      // the receiver's exact moving hand position at catch (catchU) so advancing
      // players never cause the ball to snap backward on release or wobble in flight.
      const isCrispAir = transfer.kind === 'pass' || transfer.kind === 'throw';
      const launchU = isCrispAir ? 0.1 : 0.01;
      const catchU = isCrispAir ? 0.78 : 0.99;
      const launchEased = easeInOutCubic(launchU);
      const catchEased = easeInOutCubic(catchU);

      const toStepPlayerMap = new Map<string, PlayStepPlayer>();
      for (const tp of toStep.players) toStepPlayerMap.set(tp.id, tp);

      const fromId = transfer.fromPlayerId ?? fromStep.ball.carrierId;
      const toId = transfer.toPlayerId ?? toStep.ball.carrierId;
      const fromStart = fromId ? fromMap.get(fromId) : null;
      const fromEnd = fromId ? toStepPlayerMap.get(fromId) : null;
      const toStart = toId ? fromMap.get(toId) : null;
      const toEnd = toId ? toStepPlayerMap.get(toId) : null;

      const releasePos =
        fromStart && fromEnd
          ? interpolatePlayerPosition(fromStart, fromEnd, launchEased)
          : fromStart ?? null;
      const releaseTeam = fromEnd?.team ?? fromStart?.team ?? 'home';
      const startOff = releasePos ? getCarrierBallOffset(releaseTeam) : { dx: 0, dy: 0 };
      const startX = releasePos ? clampPitchX(releasePos.x + startOff.dx) : fromStep.ball.x;
      const startY = releasePos ? clampPitchY(releasePos.y + startOff.dy) : fromStep.ball.y;

      const catchPos =
        toStart && toEnd
          ? interpolatePlayerPosition(toStart, toEnd, catchEased)
          : toEnd ?? toPlayer ?? null;
      const catchTeam = toEnd?.team ?? toStart?.team ?? 'home';
      const endOff = catchPos ? getCarrierBallOffset(catchTeam) : { dx: 0, dy: 0 };
      const endX = catchPos ? clampPitchX(catchPos.x + endOff.dx) : toStep.ball.x;
      const endY = catchPos ? clampPitchY(catchPos.y + endOff.dy) : toStep.ball.y;

      const localAirU = isCrispAir
        ? Math.max(0, Math.min(1, (u - launchU) / (catchU - launchU)))
        : u;
      const flightU = transfer.kind === 'kick' ? u : easeInOutCubic(localAirU);
      const peak = transfer.peakZ > 0 ? transfer.peakZ : DEFAULT_TRANSFER_PEAK_Z[transfer.kind];

      if (u <= launchU && fromPlayer) {
        const fromOff = getCarrierBallOffset(fromPlayer.team);
        ballX = clampPitchX(fromPlayer.x + fromOff.dx);
        ballY = clampPitchY(fromPlayer.y + fromOff.dy);
        ballZ = 0;
        carrierId = fromPlayer.id;
      } else if (u >= catchU) {
        if (toPlayer) {
          const liveOff = getCarrierBallOffset(toPlayer.team);
          ballX = clampPitchX(toPlayer.x + liveOff.dx);
          ballY = clampPitchY(toPlayer.y + liveOff.dy);
        } else {
          ballX = endX;
          ballY = endY;
        }
        ballZ = 0;
        carrierId = toPlayer?.id ?? toStep.ball.carrierId;
      } else {
        ballX = startX + (endX - startX) * flightU;
        ballY = startY + (endY - startY) * flightU;
        ballZ = 4 * peak * localAirU * (1 - localAirU);
        carrierId = null;
      }
    }
  } else if (toStep.ball.carrierId && u >= 0.99) {
    const holder = playerMap.get(toStep.ball.carrierId);
    if (holder) {
      const off = getCarrierBallOffset(holder.team);
      ballX = clampPitchX(holder.x + off.dx);
      ballY = clampPitchY(holder.y + off.dy);
      carrierId = holder.id;
    }
  }

  return {
    stepIndex,
    prevStepIndex,
    localProgress: u,
    players,
    ball: { x: ballX, y: ballY, z: ballZ, carrierId },
    activeTransfer: transfer,
    label: toStep.label || fromStep.label,
    drawings: toStep.drawings.length > 0 ? toStep.drawings : fromStep.drawings,
    totalDurationSec,
  };
}

function transformPoint(
  x: number,
  y: number,
  sourceConfig: RoomConfig,
  targetConfig: RoomConfig,
): { x: number; y: number } {
  const srcX =
    sourceConfig.formation === 'dropout_22'
      ? PITCH_BOUNDS.TWENTY_TWO_LEFT
      : sourceConfig.formation === 'dropout_goalline'
        ? PITCH_BOUNDS.TRY_LEFT
        : ZONE_X[sourceConfig.zone];
  const dstX =
    targetConfig.formation === 'dropout_22'
      ? PITCH_BOUNDS.TWENTY_TWO_LEFT
      : targetConfig.formation === 'dropout_goalline'
        ? PITCH_BOUNDS.TRY_LEFT
        : ZONE_X[targetConfig.zone];

  const nx = clampPitchX(x + (dstX - srcX));

  const srcLineout = isFormationLineout(sourceConfig.formation);
  const dstLineout = isFormationLineout(targetConfig.formation);
  const srcScrum = isFormationScrum(sourceConfig.formation);
  const dstScrum = isFormationScrum(targetConfig.formation);

  let ny = y;

  // Flip vertically when moving between Left (top) and Right (bottom) touchline lineouts
  if (srcLineout && dstLineout && sourceConfig.formation !== targetConfig.formation) {
    ny = 1 - y;
  } else if (srcScrum && dstScrum && sourceConfig.formation !== targetConfig.formation) {
    const srcY = getFormationAnchorY(sourceConfig.formation);
    const dstY = getFormationAnchorY(targetConfig.formation);
    // Mirror vertically when switching left <-> right scrum sides so blind/open channels make sense
    if (
      (sourceConfig.formation === 'scrum_left' && targetConfig.formation === 'scrum_right') ||
      (sourceConfig.formation === 'scrum_right' && targetConfig.formation === 'scrum_left')
    ) {
      ny = 1 - y;
    } else {
      ny = y + (dstY - srcY);
    }
  } else if (sourceConfig.formation !== targetConfig.formation) {
    const srcY = getFormationAnchorY(sourceConfig.formation);
    const dstY = getFormationAnchorY(targetConfig.formation);
    ny = y + (dstY - srcY) * 0.5;
  }

  return { x: nx, y: clampPitchY(ny) };
}

function transformDrawing(
  drawing: TelestratorDrawing,
  sourceConfig: RoomConfig,
  targetConfig: RoomConfig,
): TelestratorDrawing {
  if (drawing.kind === 'arrow') {
    const p1 = transformPoint(drawing.x1, drawing.y1, sourceConfig, targetConfig);
    const p2 = transformPoint(drawing.x2, drawing.y2, sourceConfig, targetConfig);
    return { ...drawing, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
  }
  return {
    ...drawing,
    points: drawing.points.map((pt) => transformPoint(pt.x, pt.y, sourceConfig, targetConfig)),
  };
}

export function remapPlayToAnchor(
  play: TacticalPlay,
  targetAnchor: Partial<RoomConfig> | null,
  includeDrawings = true,
): TacticalPlay {
  const effectiveConfig: RoomConfig = targetAnchor
    ? {
        twoTeams: targetAnchor.twoTeams ?? play.anchorConfig.twoTeams,
        playersPerTeam: targetAnchor.playersPerTeam ?? play.anchorConfig.playersPerTeam,
        formation: targetAnchor.formation ?? play.anchorConfig.formation,
        zone: targetAnchor.zone ?? play.anchorConfig.zone,
        lineoutSize: targetAnchor.lineoutSize ?? play.anchorConfig.lineoutSize,
        customLineoutNumbers:
          targetAnchor.customLineoutNumbers ?? play.anchorConfig.customLineoutNumbers,
      }
    : { ...play.anchorConfig };

  const sameAnchor =
    effectiveConfig.formation === play.anchorConfig.formation &&
    effectiveConfig.zone === play.anchorConfig.zone &&
    effectiveConfig.lineoutSize === play.anchorConfig.lineoutSize &&
    JSON.stringify(effectiveConfig.customLineoutNumbers ?? []) ===
      JSON.stringify(play.anchorConfig.customLineoutNumbers ?? []);

  const remappedSteps: PlayStep[] = play.steps.map((step) => {
    const players = sameAnchor
      ? step.players.map((p) => ({ ...p }))
      : step.players.map((p) => {
          const pt = transformPoint(p.x, p.y, play.anchorConfig, effectiveConfig);
          return { ...p, x: pt.x, y: pt.y };
        });

    const ballPt = sameAnchor
      ? { x: step.ball.x, y: step.ball.y }
      : transformPoint(step.ball.x, step.ball.y, play.anchorConfig, effectiveConfig);

    const drawings = !includeDrawings
      ? []
      : sameAnchor
        ? step.drawings.map((d) =>
            d.kind === 'stroke'
              ? { ...d, points: d.points.map((pt) => ({ ...pt })) }
              : { ...d },
          )
        : step.drawings.map((d) => transformDrawing(d, play.anchorConfig, effectiveConfig));

    return {
      ...step,
      players,
      ball: { x: ballPt.x, y: ballPt.y, carrierId: step.ball.carrierId },
      ballTransfer: step.ballTransfer ? { ...step.ballTransfer } : null,
      drawings,
    };
  });

  return {
    ...play,
    anchorConfig: effectiveConfig,
    steps: remappedSteps,
  };
}

export function buildReplayFramesFromPlay(
  play: TacticalPlay,
  fps = 30,
): Array<{
  players: PlayStepPlayer[];
  ball: PlayStepBall & { z: number };
  drawings: TelestratorDrawing[];
}> {
  const total = getTotalPlayDuration(play.steps);
  if (total <= 0) return [];
  const totalFrames = Math.min(540, Math.max(1, Math.round(total * fps)));
  const frames: Array<{
    players: PlayStepPlayer[];
    ball: PlayStepBall & { z: number };
    drawings: TelestratorDrawing[];
  }> = [];

  for (let f = 0; f <= totalFrames; f++) {
    const t = (f / totalFrames) * total;
    const ev = evaluatePlayAtTime(play.steps, t);
    frames.push({
      players: ev.players,
      ball: {
        x: ev.ball.x,
        y: ev.ball.y,
        z: ev.ball.z,
        carrierId: ev.ball.carrierId,
      },
      drawings: ev.drawings,
    });
  }
  return frames;
}

export function createPlayFromRoomState(params: {
  name: string;
  category?: PlayCategory;
  notes?: string;
  config: RoomConfig;
  players: PitchPlayer[];
  ball: PlayStepBall;
  drawings: TelestratorDrawing[];
}): TacticalPlay {
  const now = new Date().toISOString();
  const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const step: PlayStep = {
    id: `step-${Date.now()}-0`,
    label: 'Starting shape',
    durationSec: 1.2,
    players: params.players.map((p) => ({
      id: p.id,
      team: p.team,
      jersey: p.jersey,
      x: clampPitchX(p.x),
      y: clampPitchY(p.y),
    })),
    ball: {
      x: clampPitchX(params.ball.x),
      y: clampPitchY(params.ball.y),
      carrierId: params.ball.carrierId,
    },
    ballTransfer: null,
    drawings: params.drawings.map((d) =>
      d.kind === 'stroke' ? { ...d, points: d.points.map((pt) => ({ ...pt })) } : { ...d },
    ),
  };

  return {
    id,
    name: params.name.trim().slice(0, 48) || 'Untitled Play',
    category: params.category ?? getCategoryFromFormation(params.config.formation),
    notes: (params.notes ?? '').trim().slice(0, 180),
    source: 'custom',
    createdAt: now,
    updatedAt: now,
    anchorConfig: { ...params.config },
    steps: [step],
  };
}

export function mergePlaybooks(
  localPlays: TacticalPlay[],
  cloudPlays: TacticalPlay[],
): TacticalPlay[] {
  const map = new Map<string, TacticalPlay>();
  for (const p of localPlays) {
    if (p.source === 'custom') map.set(p.id, p);
  }
  for (const p of cloudPlays) {
    if (p.source !== 'custom') continue;
    const existing = map.get(p.id);
    if (!existing) {
      map.set(p.id, p);
    } else {
      const localTs = Date.parse(existing.updatedAt || existing.createdAt || '0') || 0;
      const cloudTs = Date.parse(p.updatedAt || p.createdAt || '0') || 0;
      if (cloudTs >= localTs) {
        map.set(p.id, p);
      }
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => Date.parse(b.updatedAt || '0') - Date.parse(a.updatedAt || '0'),
  );
}

const VALID_DRAW_COLORS = new Set<DrawingColor>(['#FACC15', '#62A9F1', '#EF4444', '#FFFFFF']);
const VALID_FORMATIONS = new Set<FormationType>([
  'kickoff',
  'scrum_center',
  'scrum_left',
  'scrum_right',
  'lineout_left',
  'lineout_right',
  'dropout_22',
  'dropout_goalline',
  'open_play_left',
  'open_play_center',
  'open_play_right',
]);
const VALID_ZONES = new Set<FieldZone>([
  'own5',
  'own22',
  'own10',
  'halfway',
  'opp10',
  'opp22',
  'opp5',
]);
const VALID_TRANSFERS = new Set<BallTransferKind>([
  'none',
  'carry',
  'pass',
  'throw',
  'kick',
  'ruck_recycle',
]);

export function sanitizeTacticalPlay(raw: unknown): TacticalPlay | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || typeof obj.name !== 'string') return null;

  const anchorRaw = obj.anchorConfig as Record<string, unknown> | undefined;
  const formation =
    anchorRaw && VALID_FORMATIONS.has(anchorRaw.formation as FormationType)
      ? (anchorRaw.formation as FormationType)
      : 'scrum_center';
  const zone =
    anchorRaw && VALID_ZONES.has(anchorRaw.zone as FieldZone)
      ? (anchorRaw.zone as FieldZone)
      : 'halfway';
  const lineoutSize =
    anchorRaw && [3, 4, 5, 6, 7].includes(Number(anchorRaw.lineoutSize))
      ? (Number(anchorRaw.lineoutSize) as LineoutSize)
      : 5;
  const twoTeams = anchorRaw ? anchorRaw.twoTeams !== false : true;
  const playersPerTeam =
    anchorRaw && Number.isFinite(Number(anchorRaw.playersPerTeam))
      ? Math.max(1, Math.min(15, Math.round(Number(anchorRaw.playersPerTeam))))
      : 15;

  const customLineoutNumbers = Array.isArray(anchorRaw?.customLineoutNumbers)
    ? Array.from(
        new Set(
          anchorRaw.customLineoutNumbers
            .map((n) => Math.round(Number(n)))
            .filter((n) => [1, 3, 4, 5, 6, 7, 8].includes(n)),
        ),
      ).slice(0, lineoutSize)
    : undefined;

  const anchorConfig: RoomConfig = {
    twoTeams,
    playersPerTeam,
    formation,
    zone,
    lineoutSize,
    ...(customLineoutNumbers && customLineoutNumbers.length > 0 ? { customLineoutNumbers } : {}),
  };

  if (!Array.isArray(obj.steps) || obj.steps.length === 0) return null;

  const steps: PlayStep[] = [];
  for (let i = 0; i < obj.steps.length; i++) {
    const s = obj.steps[i] as Record<string, unknown>;
    if (!s || !Array.isArray(s.players)) continue;

    const players: PlayStepPlayer[] = s.players
      .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
      .slice(0, 30)
      .map((p) => {
        const team: TeamSide = p.team === 'away' ? 'away' : 'home';
        const jersey = Math.max(1, Math.min(15, Math.round(Number(p.jersey) || 1)));
        const player: PlayStepPlayer = {
          id: typeof p.id === 'string' ? p.id : `${team}-${jersey}`,
          team,
          jersey,
          x: clampPitchX(Number(p.x) || 0.5),
          y: clampPitchY(Number(p.y) || 0.5),
        };
        if (p.pathStyle === 'corner') {
          player.pathStyle = 'corner';
        }
        return player;
      });

    const ballRaw = (s.ball ?? {}) as Record<string, unknown>;
    const ball: PlayStepBall = {
      x: clampPitchX(Number(ballRaw.x) || 0.5),
      y: clampPitchY(Number(ballRaw.y) || 0.5),
      carrierId: typeof ballRaw.carrierId === 'string' ? ballRaw.carrierId : null,
    };

    let ballTransfer: BallTransfer | null = null;
    if (s.ballTransfer && typeof s.ballTransfer === 'object') {
      const bt = s.ballTransfer as Record<string, unknown>;
      const kind = VALID_TRANSFERS.has(bt.kind as BallTransferKind)
        ? (bt.kind as BallTransferKind)
        : 'pass';
      ballTransfer = {
        kind,
        fromPlayerId: typeof bt.fromPlayerId === 'string' ? bt.fromPlayerId : null,
        toPlayerId: typeof bt.toPlayerId === 'string' ? bt.toPlayerId : null,
        peakZ: Number.isFinite(Number(bt.peakZ))
          ? Math.max(0, Math.min(1.2, Number(bt.peakZ)))
          : DEFAULT_TRANSFER_PEAK_Z[kind],
      };
    }

    const drawings: TelestratorDrawing[] = Array.isArray(s.drawings)
      ? s.drawings
          .map((d): TelestratorDrawing | null => {
            if (!d || typeof d !== 'object') return null;
            const dr = d as Record<string, unknown>;
            const color: DrawingColor = VALID_DRAW_COLORS.has(dr.color as DrawingColor)
              ? (dr.color as DrawingColor)
              : '#FACC15';
            const id = typeof dr.id === 'string' ? dr.id.slice(0, 40) : `d-${i}-${Math.random()}`;
            if (dr.kind === 'arrow') {
              return {
                id,
                kind: 'arrow',
                x1: Math.max(0, Math.min(1, Number(dr.x1) || 0)),
                y1: Math.max(0, Math.min(1, Number(dr.y1) || 0)),
                x2: Math.max(0, Math.min(1, Number(dr.x2) || 0)),
                y2: Math.max(0, Math.min(1, Number(dr.y2) || 0)),
                color,
              };
            }
            if (dr.kind === 'stroke' && Array.isArray(dr.points) && dr.points.length >= 2) {
              return {
                id,
                kind: 'stroke',
                points: dr.points.slice(0, 150).map((pt) => {
                  const pto = (pt ?? {}) as Record<string, unknown>;
                  return {
                    x: Math.max(0, Math.min(1, Number(pto.x) || 0)),
                    y: Math.max(0, Math.min(1, Number(pto.y) || 0)),
                  };
                }),
                color,
              };
            }
            return null;
          })
          .filter((d): d is TelestratorDrawing => d !== null)
      : [];

    let playerNotes: Record<string, string> | undefined;
    if (s.playerNotes && typeof s.playerNotes === 'object' && !Array.isArray(s.playerNotes)) {
      const entries: Record<string, string> = {};
      for (const [key, val] of Object.entries(s.playerNotes as Record<string, unknown>)) {
        const jerseyNum = Math.round(Number(key));
        if (jerseyNum >= 1 && jerseyNum <= 15 && typeof val === 'string' && val.trim().length > 0) {
          entries[String(jerseyNum)] = val.trim().slice(0, 200);
        }
      }
      if (Object.keys(entries).length > 0) {
        playerNotes = entries;
      }
    }

    const stepNotes =
      typeof s.notes === 'string' && s.notes.trim().length > 0
        ? s.notes.trim().slice(0, 600)
        : undefined;

    steps.push({
      id: typeof s.id === 'string' ? s.id : `step-${i}`,
      label: typeof s.label === 'string' ? s.label.slice(0, 80) : `Step ${i + 1}`,
      durationSec: Number.isFinite(Number(s.durationSec))
        ? Math.max(0.4, Math.min(5, Number(s.durationSec)))
        : 1.2,
      players,
      ball,
      ballTransfer,
      drawings,
      ...(stepNotes ? { notes: stepNotes } : {}),
      ...(playerNotes ? { playerNotes } : {}),
    });
  }

  if (steps.length === 0) return null;

  const now = new Date().toISOString();
  const category = getCategoryFromFormation(formation);

  return {
    id: obj.id.slice(0, 64),
    name: obj.name.trim().slice(0, 48) || 'Untitled Play',
    category:
      obj.category &&
      ['scrum', 'lineout', 'kickoff', 'dropout_22', 'dropout_goalline', 'open_play'].includes(
        String(obj.category),
      )
        ? (obj.category as PlayCategory)
        : category,
    notes: typeof obj.notes === 'string' ? obj.notes.slice(0, 180) : '',
    source: obj.source === 'builtin' ? 'builtin' : 'custom',
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : now,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : now,
    anchorConfig,
    steps,
  };
}

/**
 * Enforces rugby's no-forward-pass law on a generated phase step.
 * For Home attacking Left -> Right (+X), when ballTransfer.kind === 'pass',
 * the receiver at catch position must be flat or behind the passer relative to the
 * previous phase's release point (or passer's current position if moving together).
 * Kicks, throws (lineout), carries, and ruck recycles are exempt.
 */
export function enforceNoForwardPass(params: {
  prevPlayers: PlayStepPlayer[];
  nextPlayers: PlayStepPlayer[];
  ballTransfer: BallTransfer | null;
  ball: PlayStepBall;
}): { players: PlayStepPlayer[]; ball: PlayStepBall; correctionNote: string | null } {
  const { prevPlayers, ballTransfer } = params;
  const players = params.nextPlayers.map((p) => ({ ...p }));
  let ball: PlayStepBall = { ...params.ball };

  if (
    !ballTransfer ||
    ballTransfer.kind !== 'pass' ||
    !ballTransfer.fromPlayerId ||
    !ballTransfer.toPlayerId ||
    ballTransfer.fromPlayerId === ballTransfer.toPlayerId
  ) {
    return { players, ball, correctionNote: null };
  }

  const passerPrev = prevPlayers.find((p) => p.id === ballTransfer.fromPlayerId);
  const passerCurr = players.find((p) => p.id === ballTransfer.fromPlayerId);
  const receiverIdx = players.findIndex((p) => p.id === ballTransfer.toPlayerId);
  if (receiverIdx === -1 || (!passerPrev && !passerCurr)) {
    return { players, ball, correctionNote: null };
  }

  const receiver = players[receiverIdx];
  const attackDir = receiver.team === 'home' ? 1 : -1;
  // Pass must travel flat/backward from the release point (prefer passer's previous/release spot
  // unless passer also carried forward slightly before passing).
  const releaseX =
    passerPrev && passerCurr
      ? attackDir === 1
        ? Math.max(passerPrev.x, passerCurr.x)
        : Math.min(passerPrev.x, passerCurr.x)
      : (passerCurr?.x ?? passerPrev!.x);

  const forwardDelta = (receiver.x - releaseX) * attackDir;
  if (forwardDelta > 0.006) {
    const correctedX = clampPitchX(releaseX - attackDir * 0.014);
    players[receiverIdx] = { ...receiver, x: correctedX };
    if (ball.carrierId === receiver.id) {
      const off = getCarrierBallOffset(receiver.team);
      ball = {
        ...ball,
        x: clampPitchX(correctedX + off.dx),
        y: clampPitchY(receiver.y + off.dy),
      };
    }
    return {
      players,
      ball,
      correctionNote: `Adjusted #${receiver.jersey} slightly deeper to keep pass from #${
        (passerCurr ?? passerPrev)!.jersey
      } flat/backward.`,
    };
  }

  return { players, ball, correctionNote: null };
}

/** Normalized X distance equal to 10 meters on the 100m rugby pitch (TRY_LEFT=0.10 .. TRY_RIGHT=0.90). */
export const TEN_METERS_X = 0.08;

/**
 * Ensures a ball carry off a pass from #9 or #10 gains at least 10m (+0.08 X) across the
 * advantage line (capped at the opponent try line). Keeps static-locked players fixed and
 * brings tight support/cleaners forward with the carrier to the new breakdown spot.
 */
export function enforceTenMeterCarryGain(params: {
  prevPlayers: PlayStepPlayer[];
  nextPlayers: PlayStepPlayer[];
  ballTransfer: BallTransfer | null;
  ball: PlayStepBall;
  receivedFromJersey: number | null;
  ballOnGround?: boolean;
  lockedPlayerIds?: Set<string>;
}): { players: PlayStepPlayer[]; ball: PlayStepBall; correctionNote: string | null } {
  const { prevPlayers, ballTransfer, receivedFromJersey, ballOnGround, lockedPlayerIds } = params;
  const players = params.nextPlayers.map((p) => ({ ...p }));
  let ball: PlayStepBall = { ...params.ball };

  if (
    (receivedFromJersey !== 9 && receivedFromJersey !== 10) ||
    !ballTransfer ||
    ballTransfer.kind !== 'carry'
  ) {
    return { players, ball, correctionNote: null };
  }

  const carrierId = ballTransfer.toPlayerId ?? ballTransfer.fromPlayerId ?? ball.carrierId;
  if (!carrierId || lockedPlayerIds?.has(carrierId)) {
    return { players, ball, correctionNote: null };
  }

  const prevCarrier = prevPlayers.find((p) => p.id === carrierId);
  const carrierIdx = players.findIndex((p) => p.id === carrierId);
  if (!prevCarrier || carrierIdx === -1) {
    return { players, ball, correctionNote: null };
  }

  const carrier = players[carrierIdx];
  const attackDir = carrier.team === 'home' ? 1 : -1;
  const tryLineX = carrier.team === 'home' ? PITCH_BOUNDS.TRY_RIGHT : PITCH_BOUNDS.TRY_LEFT;

  // Don't pull a carrier backward if they already started on or past the opponent try line.
  if ((tryLineX - prevCarrier.x) * attackDir <= 0.004) {
    return { players, ball, correctionNote: null };
  }

  const rawTargetX = prevCarrier.x + attackDir * TEN_METERS_X;
  const cappedAtTryLine = (rawTargetX - tryLineX) * attackDir > 0.002;
  const targetX = clampPitchX(
    attackDir === 1 ? Math.min(tryLineX, rawTargetX) : Math.max(tryLineX, rawTargetX),
  );

  const actualGain = (carrier.x - prevCarrier.x) * attackDir;
  const desiredGain = (targetX - prevCarrier.x) * attackDir;
  if (actualGain >= desiredGain - 0.004) {
    return { players, ball, correctionNote: null };
  }

  const origCarrierX = carrier.x;
  const origCarrierY = carrier.y;
  const dx = targetX - origCarrierX;

  players[carrierIdx] = { ...carrier, x: clampPitchX(origCarrierX + dx) };

  // Move nearby unlocked cleaners/tight support with the carrier to the new breakdown spot.
  for (let i = 0; i < players.length; i++) {
    if (i === carrierIdx) continue;
    const p = players[i];
    if (lockedPlayerIds?.has(p.id)) continue;
    if (
      p.team === carrier.team &&
      p.jersey === receivedFromJersey &&
      !ballOnGround &&
      (origCarrierX - p.x) * attackDir > 0.03
    ) {
      continue;
    }
    if (Math.hypot(p.x - origCarrierX, p.y - origCarrierY) <= 0.055) {
      players[i] = { ...p, x: clampPitchX(p.x + dx) };
    }
  }

  if (ball.carrierId === carrier.id) {
    const off = getCarrierBallOffset(carrier.team);
    ball = {
      ...ball,
      x: clampPitchX(players[carrierIdx].x + off.dx),
      y: clampPitchY(players[carrierIdx].y + off.dy),
    };
  } else if (
    ball.carrierId === null &&
    Math.hypot(ball.x - origCarrierX, ball.y - origCarrierY) <= 0.06
  ) {
    ball = {
      ...ball,
      x: clampPitchX(ball.x + dx),
    };
  }

  return {
    players,
    ball,
    correctionNote: cappedAtTryLine
      ? `Adjusted #${carrier.jersey}'s carry off #${receivedFromJersey} up to the try line.`
      : `Added +10m advantage-line carry for #${carrier.jersey} off #${receivedFromJersey}'s pass.`,
  };
}

/* -------------------------------------------------------------------------- */
/* Built-In Starter Rugby Set-Piece Playbook (8 Animated Multi-Step Plays)    */
/* -------------------------------------------------------------------------- */

function makeBasePlayers(config: RoomConfig): PlayStepPlayer[] {
  const gen = generateFormationPositions(config);
  return gen.players.map((p) => ({
    id: p.id,
    team: p.team,
    jersey: p.jersey,
    x: p.x,
    y: p.y,
  }));
}

function shiftPlayers(
  base: PlayStepPlayer[],
  deltas: Record<
    string,
    { dx?: number; dy?: number; x?: number; y?: number; pathStyle?: 'corner' }
  >,
): PlayStepPlayer[] {
  return base.map((p) => {
    const clean: PlayStepPlayer = {
      id: p.id,
      team: p.team,
      jersey: p.jersey,
      x: p.x,
      y: p.y,
    };
    const d = deltas[p.id];
    if (!d) return clean;
    const next: PlayStepPlayer = {
      ...clean,
      x: clampPitchX(d.x !== undefined ? d.x : p.x + (d.dx ?? 0)),
      y: clampPitchY(d.y !== undefined ? d.y : p.y + (d.dy ?? 0)),
    };
    if (d.pathStyle === 'corner') {
      next.pathStyle = 'corner';
    }
    return next;
  });
}

function ballOnPlayer(players: PlayStepPlayer[], playerId: string): PlayStepBall {
  const p = players.find((pl) => pl.id === playerId);
  if (!p) return { x: 0.5, y: 0.5, carrierId: null };
  const off = getCarrierBallOffset(p.team);
  return {
    x: clampPitchX(p.x + off.dx),
    y: clampPitchY(p.y + off.dy),
    carrierId: p.id,
  };
}

function arrow(
  id: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: DrawingColor = '#FACC15',
): TelestratorDrawing {
  return { id, kind: 'arrow', x1, y1, x2, y2, color };
}

function buildBackLineoutWrap(): TacticalPlay {
  const anchorConfig: RoomConfig = {
    twoTeams: true,
    playersPerTeam: 15,
    formation: 'lineout_left',
    zone: 'opp22',
    lineoutSize: 5,
  };
  const s0 = makeBasePlayers(anchorConfig);

  // Step 1: #2 throws to back jumper (#7), #9 moves underneath ready to receive
  const s1 = shiftPlayers(s0, {
    'home-7': { dx: 0.004, dy: 0.002 },
    'home-9': { dx: 0.006, dy: 0.015 },
    'home-6': { dx: 0.025, dy: -0.02 },
    'home-12': { dx: 0.025, dy: -0.03 },
    'home-13': { dx: 0.025, dy: -0.03 },
  });

  // Step 2: #7 pops off the top to #9; #6 drives toward the tramline gap
  const s2 = shiftPlayers(s1, {
    'home-9': { dx: 0.025, dy: 0.02 },
    'home-6': { dx: 0.06, dy: -0.02 },
    'home-12': { dx: 0.055, dy: -0.02 },
    'home-13': { dx: 0.045, dy: -0.02 },
    'home-5': { dx: 0.03, dy: 0.08 },
    'home-4': { dx: 0.03, dy: 0.09 },
    'away-6': { dx: -0.03, dy: 0.01 },
    'away-7': { dx: -0.025, dy: 0.02 },
  });

  // Step 3: #9 plays #6 hard into contact; #12 & #13 slam into the ruck with #6
  const ruckX = 0.72;
  const ruckY = 0.42;
  const s3 = shiftPlayers(s2, {
    'home-6': { x: ruckX, y: ruckY },
    'home-12': { x: ruckX - 0.015, y: ruckY + 0.025 },
    'home-13': { x: ruckX - 0.018, y: ruckY - 0.025 },
    'home-9': { x: ruckX - 0.042, y: ruckY + 0.01 },
    // #5, #7, #4 wrap around the corner in a pod (arc deeper, then straighten square onto the ball)
    'home-5': { x: ruckX - 0.03, y: 0.56, pathStyle: 'corner' },
    'home-7': { x: ruckX - 0.045, y: 0.61, pathStyle: 'corner' },
    'home-4': { x: ruckX - 0.06, y: 0.66, pathStyle: 'corner' },
    'away-12': { x: ruckX + 0.02, y: ruckY + 0.01 },
    'away-13': { x: ruckX + 0.025, y: ruckY - 0.02 },
  });

  // Step 4: #9 gathers quick ruck ball while pod sets depth around the corner
  const s4 = shiftPlayers(s3, {
    'home-9': { x: ruckX - 0.024, y: ruckY + 0.008 },
    'home-5': { x: ruckX + 0.015, y: 0.58 },
    'home-7': { x: ruckX + 0.0, y: 0.64 },
    'home-4': { x: ruckX - 0.015, y: 0.70 },
  });

  // Step 5: #9 fires wide to #5 hitting the corner with #7 and #4 in support
  const s5 = shiftPlayers(s4, {
    'home-5': { x: ruckX + 0.075, y: 0.57 },
    'home-7': { x: ruckX + 0.055, y: 0.64 },
    'home-4': { x: ruckX + 0.04, y: 0.71 },
    'home-10': { dx: 0.03, dy: 0.04 },
  });

  return {
    id: 'builtin-lineout-2-7-9-6-wrap',
    name: 'Back Lineout 2-7-9-6 Wrap',
    category: 'lineout',
    notes: 'Throw #2 to tail #7, #7 to #9, #9 hits #6 with #12/#13 clearing ruck, then #9 plays #5/#7/#4 around the corner.',
    source: 'builtin',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    anchorConfig,
    steps: [
      {
        id: 'b1-s0',
        label: 'Set 5-man lineout at Opp 22m',
        durationSec: 1.0,
        players: s0,
        ball: ballOnPlayer(s0, 'home-2'),
        ballTransfer: null,
        drawings: [
          arrow('b1-a1', 0.724, 0.06, 0.71, 0.22, '#FACC15'),
          arrow('b1-a2', 0.632, 0.42, ruckX, ruckY, '#62A9F1'),
        ],
      },
      {
        id: 'b1-s1',
        label: '#2 throws to back jumper #7',
        durationSec: 1.1,
        players: s1,
        ball: ballOnPlayer(s1, 'home-7'),
        ballTransfer: { kind: 'throw', fromPlayerId: 'home-2', toPlayerId: 'home-7', peakZ: 0.46 },
        drawings: [arrow('b1-a1', 0.724, 0.06, 0.71, 0.22, '#FACC15')],
      },
      {
        id: 'b1-s2',
        label: '#7 pops off the top to #9',
        durationSec: 0.9,
        players: s2,
        ball: ballOnPlayer(s2, 'home-9'),
        ballTransfer: { kind: 'pass', fromPlayerId: 'home-7', toPlayerId: 'home-9', peakZ: 0.2 },
        drawings: [arrow('b1-a3', 0.70, 0.24, 0.69, 0.42, '#FACC15')],
      },
      {
        id: 'b1-s3',
        label: '#9 plays #6; #12 & #13 clear ruck',
        durationSec: 1.3,
        players: s3,
        ball: { x: ruckX - 0.006, y: ruckY, carrierId: null },
        ballTransfer: { kind: 'pass', fromPlayerId: 'home-9', toPlayerId: 'home-6', peakZ: 0.18 },
        drawings: [
          arrow('b1-a4', 0.63, 0.52, ruckX - 0.01, ruckY + 0.02, '#62A9F1'),
          arrow('b1-a5', 0.60, 0.67, ruckX - 0.01, ruckY - 0.02, '#62A9F1'),
        ],
      },
      {
        id: 'b1-s4',
        label: '#9 gathers quick ball; #5/#7/#4 wrap corner',
        durationSec: 1.1,
        players: s4,
        ball: ballOnPlayer(s4, 'home-9'),
        ballTransfer: {
          kind: 'ruck_recycle',
          fromPlayerId: null,
          toPlayerId: 'home-9',
          peakZ: 0.14,
        },
        drawings: [
          arrow('b1-a6', ruckX - 0.03, 0.56, ruckX + 0.07, 0.57, '#FFFFFF'),
          arrow('b1-a7', ruckX - 0.04, 0.61, ruckX + 0.05, 0.64, '#FFFFFF'),
        ],
      },
      {
        id: 'b1-s5',
        label: '#9 passes around corner to #5 pod',
        durationSec: 1.2,
        players: s5,
        ball: ballOnPlayer(s5, 'home-5'),
        ballTransfer: { kind: 'pass', fromPlayerId: 'home-9', toPlayerId: 'home-5', peakZ: 0.24 },
        drawings: [
          arrow('b1-a8', ruckX - 0.02, ruckY + 0.01, ruckX + 0.07, 0.57, '#FACC15'),
        ],
      },
    ],
  };
}

function buildScrumCrash1012(): TacticalPlay {
  const anchorConfig: RoomConfig = {
    twoTeams: true,
    playersPerTeam: 15,
    formation: 'scrum_center',
    zone: 'opp22',
    lineoutSize: 5,
  };
  const s0 = makeBasePlayers(anchorConfig);
  const s1 = shiftPlayers(s0, {
    'home-9': { dx: 0.018, dy: 0.02 },
    'home-10': { dx: 0.035, dy: -0.02 },
    'home-12': { dx: 0.025, dy: -0.02 },
    'home-13': { dx: 0.025, dy: 0.03 },
  });
  const s2 = shiftPlayers(s1, {
    'home-10': { dx: 0.055, dy: -0.03 },
    'home-12': { dx: 0.08, dy: -0.09 },
    'home-13': { dx: 0.05, dy: 0.06 },
    'home-15': { dx: 0.07, dy: 0.08 },
    'away-12': { dx: -0.03, dy: -0.01 },
  });
  const s3 = shiftPlayers(s2, {
    'home-12': { dx: 0.08, dy: -0.04 },
    'home-10': { dx: 0.03, dy: 0.01 },
    'home-13': { dx: 0.06, dy: 0.03 },
  });

  return {
    id: 'builtin-scrum-crash-10-12',
    name: 'Scrum Strike — 10-12 Crash',
    category: 'scrum',
    notes: 'Center scrum on Opp 22m. #9 feeds #10 flat, #12 hits hard inside shoulder line while #13 holds wide.',
    source: 'builtin',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    anchorConfig,
    steps: [
      {
        id: 'sc1-s0',
        label: 'Center scrum — #9 on the ball',
        durationSec: 0.9,
        players: s0,
        ball: ballOnPlayer(s0, 'home-9'),
        ballTransfer: null,
        drawings: [
          arrow('sc1-a1', 0.59, 0.75, 0.74, 0.62, '#FACC15'),
          arrow('sc1-a2', 0.57, 0.86, 0.69, 0.92, '#62A9F1'),
        ],
      },
      {
        id: 'sc1-s1',
        label: '#9 steps & scans flat line',
        durationSec: 0.9,
        players: s1,
        ball: ballOnPlayer(s1, 'home-9'),
        ballTransfer: { kind: 'carry', fromPlayerId: 'home-9', toPlayerId: 'home-9', peakZ: 0 },
        drawings: [],
      },
      {
        id: 'sc1-s2',
        label: '#9 fires flat pass to #10',
        durationSec: 1.0,
        players: s2,
        ball: ballOnPlayer(s2, 'home-10'),
        ballTransfer: { kind: 'pass', fromPlayerId: 'home-9', toPlayerId: 'home-10', peakZ: 0.2 },
        drawings: [arrow('sc1-a3', 0.67, 0.62, 0.78, 0.58, '#FACC15')],
      },
      {
        id: 'sc1-s3',
        label: '#10 tips inside to #12 crashing hard',
        durationSec: 1.1,
        players: s3,
        ball: ballOnPlayer(s3, 'home-12'),
        ballTransfer: { kind: 'pass', fromPlayerId: 'home-10', toPlayerId: 'home-12', peakZ: 0.18 },
        drawings: [arrow('sc1-a4', 0.72, 0.62, 0.82, 0.58, '#FFFFFF')],
      },
    ],
  };
}

function buildScrumBlindside8911(): TacticalPlay {
  const anchorConfig: RoomConfig = {
    twoTeams: true,
    playersPerTeam: 15,
    formation: 'scrum_left',
    zone: 'opp22',
    lineoutSize: 5,
  };
  const s0 = makeBasePlayers(anchorConfig);
  const s1 = shiftPlayers(s0, {
    'home-8': { dx: 0.03, dy: -0.05 },
    'home-9': { dx: 0.04, dy: -0.08 },
    'home-11': { dx: 0.08, dy: -0.01 },
  });
  const s2 = shiftPlayers(s1, {
    'home-8': { dx: 0.06, dy: -0.05 },
    'home-9': { dx: 0.06, dy: -0.05 },
    'home-11': { dx: 0.09, dy: -0.02 },
  });
  const s3 = shiftPlayers(s2, {
    'home-11': { dx: 0.12, dy: -0.01 },
    'home-9': { dx: 0.04, dy: 0.01 },
  });

  return {
    id: 'builtin-scrum-blindside-8911',
    name: 'Scrum Blindside 8-9-11',
    category: 'scrum',
    notes: 'Left 15m scrum. #8 picks blindside, draws the flanker, feeds #9 looping tight to release #11 down the touchline.',
    source: 'builtin',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    anchorConfig,
    steps: [
      {
        id: 'sb-s0',
        label: 'Left 15m scrum — #9 on the ball',
        durationSec: 0.9,
        players: s0,
        ball: ballOnPlayer(s0, 'home-9'),
        ballTransfer: null,
        drawings: [arrow('sb-a1', 0.65, 0.26, 0.78, 0.14, '#FACC15')],
      },
      {
        id: 'sb-s1',
        label: '#9 feeds #8 attacking narrow edge',
        durationSec: 1.0,
        players: s1,
        ball: ballOnPlayer(s1, 'home-8'),
        ballTransfer: { kind: 'pass', fromPlayerId: 'home-9', toPlayerId: 'home-8', peakZ: 0.14 },
        drawings: [],
      },
      {
        id: 'sb-s2',
        label: '#8 pops short to #9 looping blind',
        durationSec: 0.9,
        players: s2,
        ball: ballOnPlayer(s2, 'home-9'),
        ballTransfer: { kind: 'pass', fromPlayerId: 'home-8', toPlayerId: 'home-9', peakZ: 0.18 },
        drawings: [],
      },
      {
        id: 'sb-s3',
        label: '#9 releases #11 into touchline space',
        durationSec: 1.1,
        players: s3,
        ball: ballOnPlayer(s3, 'home-11'),
        ballTransfer: { kind: 'pass', fromPlayerId: 'home-9', toPlayerId: 'home-11', peakZ: 0.22 },
        drawings: [arrow('sb-a2', 0.76, 0.08, 0.89, 0.08, '#FFFFFF')],
      },
    ],
  };
}

function buildScrumOpensideMiss10(): TacticalPlay {
  const anchorConfig: RoomConfig = {
    twoTeams: true,
    playersPerTeam: 15,
    formation: 'scrum_right',
    zone: 'halfway',
    lineoutSize: 5,
  };
  const s0 = makeBasePlayers(anchorConfig);
  const s1 = shiftPlayers(s0, {
    'home-9': { dx: 0.015, dy: -0.02 },
    'home-10': { dx: 0.04, dy: -0.04 },
    'home-12': { dx: 0.05, dy: -0.03 },
    'home-13': { dx: 0.06, dy: -0.06 },
    'home-15': { dx: 0.08, dy: -0.14 },
  });
  const s2 = shiftPlayers(s1, {
    'home-13': { dx: 0.09, dy: -0.08 },
    'home-14': { dx: 0.1, dy: -0.02 },
    'home-15': { dx: 0.12, dy: -0.09 },
  });
  return {
    id: 'builtin-scrum-openside-miss10',
    name: 'Scrum Openside Skip-13',
    category: 'scrum',
    notes: 'Wide right scrum at halfway. Quick transfer #9 to #10, decoy line by #12, long skip pass into #13 arcing outside.',
    source: 'builtin',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    anchorConfig,
    steps: [
      {
        id: 'so-s0',
        label: 'Right 15m scrum — open field left',
        durationSec: 0.9,
        players: s0,
        ball: ballOnPlayer(s0, 'home-9'),
        ballTransfer: null,
        drawings: [arrow('so-a1', 0.39, 0.58, 0.55, 0.28, '#62A9F1')],
      },
      {
        id: 'so-s1',
        label: '#9 zips to #10; #12 runs decoy',
        durationSec: 1.0,
        players: s1,
        ball: ballOnPlayer(s1, 'home-10'),
        ballTransfer: { kind: 'pass', fromPlayerId: 'home-9', toPlayerId: 'home-10', peakZ: 0.2 },
        drawings: [],
      },
      {
        id: 'so-s2',
        label: '#10 skips #12 wide to #13 on the arc',
        durationSec: 1.2,
        players: s2,
        ball: ballOnPlayer(s2, 'home-13'),
        ballTransfer: { kind: 'pass', fromPlayerId: 'home-10', toPlayerId: 'home-13', peakZ: 0.3 },
        drawings: [arrow('so-a2', 0.49, 0.24, 0.65, 0.16, '#FACC15')],
      },
    ],
  };
}

function buildLineoutFrontPeel(): TacticalPlay {
  const anchorConfig: RoomConfig = {
    twoTeams: true,
    playersPerTeam: 15,
    formation: 'lineout_left',
    zone: 'opp22',
    lineoutSize: 5,
  };
  const s0 = makeBasePlayers(anchorConfig);
  const s1 = shiftPlayers(s0, {
    'home-4': { dx: 0.004, dy: 0.005 },
    'home-2': { dx: 0.008, dy: 0.05 },
  });
  const s2 = shiftPlayers(s1, {
    'home-2': { dx: 0.03, dy: 0.08 },
    'home-4': { dx: 0.02, dy: 0.02 },
    'home-1': { dx: 0.025, dy: 0.02 },
    'home-5': { dx: 0.025, dy: 0.01 },
  });
  const s3 = shiftPlayers(s2, {
    'home-2': { dx: 0.09, dy: 0.01 },
    'home-1': { dx: 0.07, dy: 0.04 },
    'home-4': { dx: 0.06, dy: 0.04 },
  });

  return {
    id: 'builtin-lineout-front-peel',
    name: '5-Man Front Peel & Drive',
    category: 'lineout',
    notes: 'Quick throw to #4 at the front, tight return pop to #2 peeling past the 5m channel for easy front-foot meters.',
    source: 'builtin',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    anchorConfig,
    steps: [
      {
        id: 'lf-s0',
        label: '5-man front pod set',
        durationSec: 0.9,
        players: s0,
        ball: ballOnPlayer(s0, 'home-2'),
        ballTransfer: null,
        drawings: [arrow('lf-a1', 0.724, 0.06, 0.71, 0.16, '#FACC15')],
      },
      {
        id: 'lf-s1',
        label: '#2 hits #4 at the front',
        durationSec: 1.0,
        players: s1,
        ball: ballOnPlayer(s1, 'home-4'),
        ballTransfer: { kind: 'throw', fromPlayerId: 'home-2', toPlayerId: 'home-4', peakZ: 0.34 },
        drawings: [],
      },
      {
        id: 'lf-s2',
        label: '#4 pops back to #2 peeling inside',
        durationSec: 0.9,
        players: s2,
        ball: ballOnPlayer(s2, 'home-2'),
        ballTransfer: { kind: 'pass', fromPlayerId: 'home-4', toPlayerId: 'home-2', peakZ: 0.16 },
        drawings: [arrow('lf-a2', 0.75, 0.18, 0.85, 0.18, '#FFFFFF')],
      },
      {
        id: 'lf-s3',
        label: '#2 surges through the 5m channel',
        durationSec: 1.1,
        players: s3,
        ball: ballOnPlayer(s3, 'home-2'),
        ballTransfer: { kind: 'carry', fromPlayerId: 'home-2', toPlayerId: 'home-2', peakZ: 0 },
        drawings: [],
      },
    ],
  };
}

function buildLineoutMiddleStrike12(): TacticalPlay {
  const anchorConfig: RoomConfig = {
    twoTeams: true,
    playersPerTeam: 15,
    formation: 'lineout_right',
    zone: 'opp10',
    lineoutSize: 7,
  };
  const s0 = makeBasePlayers(anchorConfig);
  const s1 = shiftPlayers(s0, {
    'home-5': { dx: 0.005, dy: -0.01 },
    'home-9': { dx: 0.015, dy: -0.02 },
  });
  const s2 = shiftPlayers(s1, {
    'home-10': { dx: 0.055, dy: -0.05 },
    'home-12': { dx: 0.055, dy: 0.03 },
    'home-13': { dx: 0.04, dy: -0.05 },
  });
  const s3 = shiftPlayers(s2, {
    'home-12': { dx: 0.085, dy: -0.09 },
    'home-10': { dx: 0.02, dy: 0.05 },
  });

  return {
    id: 'builtin-lineout-7man-switch-12',
    name: '7-Man Middle Strike 12',
    category: 'lineout',
    notes: 'Right touchline 7-man lineout. Clean win off #5 to #9, flat shift to #10, and inside switch pass to #12 attacking midfield.',
    source: 'builtin',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    anchorConfig,
    steps: [
      {
        id: 'lm-s0',
        label: '7-man lineout — right touchline',
        durationSec: 0.9,
        players: s0,
        ball: ballOnPlayer(s0, 'home-2'),
        ballTransfer: null,
        drawings: [arrow('lm-a1', 0.58, 0.94, 0.566, 0.81, '#FACC15')],
      },
      {
        id: 'lm-s1',
        label: '#2 throws middle to #5',
        durationSec: 1.0,
        players: s1,
        ball: ballOnPlayer(s1, 'home-5'),
        ballTransfer: { kind: 'throw', fromPlayerId: 'home-2', toPlayerId: 'home-5', peakZ: 0.4 },
        drawings: [],
      },
      {
        id: 'lm-s2',
        label: '#5 off top → #9 → #10 flat',
        durationSec: 1.0,
        players: s2,
        ball: ballOnPlayer(s2, 'home-10'),
        ballTransfer: { kind: 'pass', fromPlayerId: 'home-5', toPlayerId: 'home-10', peakZ: 0.24 },
        drawings: [arrow('lm-a2', 0.52, 0.51, 0.65, 0.45, '#62A9F1')],
      },
      {
        id: 'lm-s3',
        label: '#10 switches inside to #12',
        durationSec: 1.1,
        players: s3,
        ball: ballOnPlayer(s3, 'home-12'),
        ballTransfer: { kind: 'pass', fromPlayerId: 'home-10', toPlayerId: 'home-12', peakZ: 0.18 },
        drawings: [],
      },
    ],
  };
}

function buildKickoffHighContest(): TacticalPlay {
  const anchorConfig: RoomConfig = {
    twoTeams: true,
    playersPerTeam: 15,
    formation: 'kickoff',
    zone: 'halfway',
    lineoutSize: 5,
  };
  const s0 = makeBasePlayers(anchorConfig);
  const s1 = shiftPlayers(s0, {
    'home-10': { x: 0.48, y: 0.52 },
    'home-7': { dx: 0.12, dy: -0.02 },
    'home-14': { dx: 0.15, dy: -0.06 },
    'home-3': { dx: 0.1, dy: 0.04 },
    'away-7': { dx: -0.04, dy: -0.04 },
  });
  const s2 = shiftPlayers(s1, {
    'home-7': { x: 0.64, y: 0.72 },
    'home-14': { x: 0.62, y: 0.8 },
    'home-3': { x: 0.6, y: 0.67 },
    'home-15': { dx: 0.12, dy: 0.08 },
    'away-14': { dx: -0.06, dy: -0.06 },
  });

  return {
    id: 'builtin-kickoff-high-contest',
    name: 'High Contest Kick-off',
    category: 'kickoff',
    notes: 'Hang-time restart kicked by #10 onto the right 10m tramline with #7, #14, and #3 converging for the aerial contest.',
    source: 'builtin',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    anchorConfig,
    steps: [
      {
        id: 'ko-s0',
        label: 'Halfway restart alignment',
        durationSec: 0.9,
        players: s0,
        ball: ballOnPlayer(s0, 'home-10'),
        ballTransfer: null,
        drawings: [
          arrow('ko-a1', 0.48, 0.52, 0.64, 0.72, '#FACC15'),
          arrow('ko-a2', 0.43, 0.77, 0.63, 0.73, '#62A9F1'),
        ],
      },
      {
        id: 'ko-s1',
        label: '#10 drops high contestable restart',
        durationSec: 1.5,
        players: s1,
        ball: { x: 0.61, y: 0.69, carrierId: null },
        ballTransfer: { kind: 'kick', fromPlayerId: 'home-10', toPlayerId: 'home-7', peakZ: 1.0 },
        drawings: [],
      },
      {
        id: 'ko-s2',
        label: '#7 competes in the air; #14/#3 support',
        durationSec: 1.2,
        players: s2,
        ball: ballOnPlayer(s2, 'home-7'),
        ballTransfer: { kind: 'carry', fromPlayerId: 'home-7', toPlayerId: 'home-7', peakZ: 0 },
        drawings: [],
      },
    ],
  };
}

function buildDropout22Exit(): TacticalPlay {
  const anchorConfig: RoomConfig = {
    twoTeams: true,
    playersPerTeam: 15,
    formation: 'dropout_22',
    zone: 'own22',
    lineoutSize: 5,
  };
  const s0 = makeBasePlayers(anchorConfig);
  const s1 = shiftPlayers(s0, {
    'home-10': { dx: 0.02, dy: 0 },
    'home-1': { dx: 0.14, dy: -0.02 },
    'home-2': { dx: 0.14, dy: 0 },
    'home-3': { dx: 0.14, dy: 0.02 },
    'home-14': { dx: 0.18, dy: -0.04 },
  });
  const s2 = shiftPlayers(s1, {
    'home-1': { dx: 0.12, dy: 0.01 },
    'home-2': { dx: 0.12, dy: 0.02 },
    'home-3': { dx: 0.12, dy: 0.03 },
    'home-14': { dx: 0.16, dy: -0.03 },
    'away-14': { x: 0.62, y: 0.8 },
  });

  return {
    id: 'builtin-dropout-22-deep',
    name: '22m Drop-Out Deep Exit',
    category: 'dropout_22',
    notes: 'Deep 22m drop-out driven toward the right channel while the chase line resets flat past the halfway mark.',
    source: 'builtin',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    anchorConfig,
    steps: [
      {
        id: 'do-s0',
        label: '22m drop-out chase line set',
        durationSec: 0.9,
        players: s0,
        ball: ballOnPlayer(s0, 'home-10'),
        ballTransfer: null,
        drawings: [arrow('do-a1', 0.28, 0.5, 0.62, 0.8, '#FACC15')],
      },
      {
        id: 'do-s1',
        label: '#10 drives deep toward right corner',
        durationSec: 1.5,
        players: s1,
        ball: { x: 0.58, y: 0.76, carrierId: null },
        ballTransfer: { kind: 'kick', fromPlayerId: 'home-10', toPlayerId: 'away-14', peakZ: 0.95 },
        drawings: [],
      },
      {
        id: 'do-s2',
        label: 'Defensive wall pins receiver deep',
        durationSec: 1.1,
        players: s2,
        ball: ballOnPlayer(s2, 'away-14'),
        ballTransfer: { kind: 'carry', fromPlayerId: 'away-14', toPlayerId: 'away-14', peakZ: 0 },
        drawings: [],
      },
    ],
  };
}

export const BUILTIN_PLAYS: TacticalPlay[] = [
  buildBackLineoutWrap(),
  buildScrumCrash1012(),
  buildScrumBlindside8911(),
  buildScrumOpensideMiss10(),
  buildLineoutFrontPeel(),
  buildLineoutMiddleStrike12(),
  buildKickoffHighContest(),
  buildDropout22Exit(),
];
