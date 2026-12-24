import { PITCH_BOUNDS } from './types';

/**
 * Real-life World Rugby Union pitch scale mapped onto the app's normalized 0..1 coordinates.
 * Horizontal pitch: x = length (own goal -> opp try), y = width (left/top touch -> right/bottom touch).
 */
export const PITCH_LENGTH_METERS = 100;
export const PITCH_WIDTH_METERS = 70;

export const NORM_PER_METER_X =
  (PITCH_BOUNDS.TRY_RIGHT - PITCH_BOUNDS.TRY_LEFT) / PITCH_LENGTH_METERS; // 0.008
export const NORM_PER_METER_Y =
  (PITCH_BOUNDS.TOUCH_BOTTOM - PITCH_BOUNDS.TOUCH_TOP) / PITCH_WIDTH_METERS; // ~0.012857

export interface Vec2 {
  x: number;
  y: number;
}

export interface CubicBezier2D {
  p0: Vec2;
  p1: Vec2;
  p2: Vec2;
  p3: Vec2;
}

export type PositionalGroup =
  | 'tight_five'
  | 'loose_trio'
  | 'halfbacks'
  | 'centres'
  | 'back_three';

export interface PlayerSpeedProfile {
  group: PositionalGroup;
  maxSpeedMps: number;
  accelMps2: number;
  decelMps2: number;
  turnRateRadPerSec: number;
  foldSpeedMps: number;
}

export type PassPhysicsKind =
  | 'spin_pass'
  | 'skip_pass'
  | 'pop_pass'
  | 'tip_on'
  | 'dummy_pullback'
  | 'screen_pass';

export type KickPhysicsKind = 'box_kick' | 'cross_kick' | 'chip_kick' | 'grubber';

export type BallFlightPhysicsKind = PassPhysicsKind | KickPhysicsKind;

export type RuckTempoMode = 'quick' | 'normal' | 'slow';

export const RUCK_TEMPO_SECONDS: Record<RuckTempoMode, number> = {
  quick: 2.0,
  normal: 3.0,
  slow: 4.5,
};

export const RUCK_LEG_DRIVE_SEC = 0.35;
export const RUCK_CLEANER_MIN_SEC = 0.6;
export const RUCK_CLEANER_MAX_SEC = 1.1;

export const PRE_RELEASE_MIN_SEC = 0.35;
export const PRE_RELEASE_MAX_SEC = 0.65;
export const PRE_RELEASE_DEFAULT_SEC = 0.5;

export const DEPTH_MIN_METERS = 3.0;
export const DEPTH_MAX_METERS = 5.0;
export const DEPTH_DEFAULT_METERS = 4.0;

/**
 * Defenders visibly hesitate/bite toward decoy runner on dummy_behind_back & screen_skip_pass.
 */
export const DEFENDER_DECOY_HESITATION_SEC = 0.25;

/**
 * Realistic Rugby Union ball speeds (m/s).
 * Spin/skip passes: 15–18 m/s. Pop/tip-on/dummy pull-back: 9–12 m/s.
 */
export const PASS_SPEED_MPS: Record<PassPhysicsKind, number> = {
  spin_pass: 16.5,
  skip_pass: 17.5,
  screen_pass: 17.2,
  pop_pass: 10.0,
  tip_on: 11.2,
  dummy_pullback: 11.5,
};

export interface KickProfile {
  hangTimeSec: number;
  peakZ: number;
  groundBounce: boolean;
}

export const KICK_PROFILES: Record<KickPhysicsKind, KickProfile> = {
  box_kick: { hangTimeSec: 3.2, peakZ: 1.0, groundBounce: false },
  cross_kick: { hangTimeSec: 2.6, peakZ: 0.86, groundBounce: false },
  chip_kick: { hangTimeSec: 1.4, peakZ: 0.56, groundBounce: false },
  grubber: { hangTimeSec: 1.15, peakZ: 0.14, groundBounce: true },
};

/**
 * Positional speed & acceleration profiles matched to real match GPS data.
 */
const JERSEY_PROFILES: Record<number, PlayerSpeedProfile> = {
  // Tight Five (1–5): 5.2–6.0 m/s, heavier acceleration, steady grind folding around corner
  1: { group: 'tight_five', maxSpeedMps: 5.4, accelMps2: 2.9, decelMps2: 3.9, turnRateRadPerSec: 3.3, foldSpeedMps: 4.6 },
  2: { group: 'tight_five', maxSpeedMps: 6.0, accelMps2: 3.4, decelMps2: 4.2, turnRateRadPerSec: 3.7, foldSpeedMps: 5.0 },
  3: { group: 'tight_five', maxSpeedMps: 5.2, accelMps2: 2.8, decelMps2: 3.8, turnRateRadPerSec: 3.2, foldSpeedMps: 4.5 },
  4: { group: 'tight_five', maxSpeedMps: 5.8, accelMps2: 3.2, decelMps2: 4.0, turnRateRadPerSec: 3.5, foldSpeedMps: 4.8 },
  5: { group: 'tight_five', maxSpeedMps: 5.7, accelMps2: 3.1, decelMps2: 4.0, turnRateRadPerSec: 3.5, foldSpeedMps: 4.8 },
  // Loose Trio (6, 7, 8): 6.8–7.6 m/s, explosive burst into rucks and support lines
  6: { group: 'loose_trio', maxSpeedMps: 7.2, accelMps2: 4.3, decelMps2: 4.9, turnRateRadPerSec: 4.4, foldSpeedMps: 5.2 },
  7: { group: 'loose_trio', maxSpeedMps: 7.6, accelMps2: 4.6, decelMps2: 5.2, turnRateRadPerSec: 4.6, foldSpeedMps: 5.4 },
  8: { group: 'loose_trio', maxSpeedMps: 6.9, accelMps2: 4.1, decelMps2: 4.7, turnRateRadPerSec: 4.2, foldSpeedMps: 5.0 },
  // Halfbacks (9, 10): 7.4–8.0 m/s, sharpest first-3-step acceleration and change of direction
  9: { group: 'halfbacks', maxSpeedMps: 7.9, accelMps2: 5.4, decelMps2: 6.0, turnRateRadPerSec: 6.0, foldSpeedMps: 5.4 },
  10: { group: 'halfbacks', maxSpeedMps: 7.5, accelMps2: 5.0, decelMps2: 5.6, turnRateRadPerSec: 5.6, foldSpeedMps: 5.2 },
  // Centres (12, 13): 7.8–8.4 m/s, strong acceleration onto unders/overs lines
  12: { group: 'centres', maxSpeedMps: 7.9, accelMps2: 4.7, decelMps2: 5.1, turnRateRadPerSec: 4.8, foldSpeedMps: 5.1 },
  13: { group: 'centres', maxSpeedMps: 8.3, accelMps2: 4.9, decelMps2: 5.3, turnRateRadPerSec: 5.0, foldSpeedMps: 5.3 },
  // Back Three (11, 14, 15): 8.4–9.2 m/s, rapid acceleration into wide space and kick-chases
  11: { group: 'back_three', maxSpeedMps: 9.1, accelMps2: 5.2, decelMps2: 5.4, turnRateRadPerSec: 5.1, foldSpeedMps: 5.3 },
  14: { group: 'back_three', maxSpeedMps: 9.0, accelMps2: 5.1, decelMps2: 5.4, turnRateRadPerSec: 5.1, foldSpeedMps: 5.3 },
  15: { group: 'back_three', maxSpeedMps: 8.6, accelMps2: 4.9, decelMps2: 5.2, turnRateRadPerSec: 5.0, foldSpeedMps: 5.2 },
};

export function getPlayerSpeedProfile(jersey: number): PlayerSpeedProfile {
  return (
    JERSEY_PROFILES[jersey] ?? {
      group: 'centres',
      maxSpeedMps: 7.8,
      accelMps2: 4.5,
      decelMps2: 5.0,
      turnRateRadPerSec: 4.6,
      foldSpeedMps: 5.0,
    }
  );
}

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function metersToNormX(meters: number): number {
  return meters * NORM_PER_METER_X;
}

export function metersToNormY(meters: number): number {
  return meters * NORM_PER_METER_Y;
}

export function normToMeters(p: Vec2): Vec2 {
  return {
    x: (p.x - PITCH_BOUNDS.TRY_LEFT) / NORM_PER_METER_X,
    y: (p.y - PITCH_BOUNDS.TOUCH_TOP) / NORM_PER_METER_Y,
  };
}

export function metersToNorm(m: Vec2): Vec2 {
  return {
    x: PITCH_BOUNDS.TRY_LEFT + m.x * NORM_PER_METER_X,
    y: PITCH_BOUNDS.TOUCH_TOP + m.y * NORM_PER_METER_Y,
  };
}

export function distMeters(a: Vec2, b: Vec2): number {
  const dx = (b.x - a.x) / NORM_PER_METER_X;
  const dy = (b.y - a.y) / NORM_PER_METER_Y;
  return Math.hypot(dx, dy);
}

export function clampToPitch(p: Vec2): Vec2 {
  return {
    x: clamp(p.x, PITCH_BOUNDS.MIN_X, PITCH_BOUNDS.MAX_X),
    y: clamp(p.y, PITCH_BOUNDS.MIN_Y, PITCH_BOUNDS.MAX_Y),
  };
}

/**
 * Evaluate a cubic Bezier curve at parameter u ∈ [0, 1].
 */
export function evalCubicBezier(b: CubicBezier2D, uRaw: number): Vec2 {
  const u = clamp(uRaw, 0, 1);
  const inv = 1 - u;
  const inv2 = inv * inv;
  const inv3 = inv2 * inv;
  const u2 = u * u;
  const u3 = u2 * u;
  return {
    x: inv3 * b.p0.x + 3 * inv2 * u * b.p1.x + 3 * inv * u2 * b.p2.x + u3 * b.p3.x,
    y: inv3 * b.p0.y + 3 * inv2 * u * b.p1.y + 3 * inv * u2 * b.p2.y + u3 * b.p3.y,
  };
}

/**
 * Derivative tangent vector of a cubic Bezier curve at u ∈ [0, 1].
 */
export function evalCubicBezierTangent(b: CubicBezier2D, uRaw: number): Vec2 {
  const u = clamp(uRaw, 0, 1);
  const inv = 1 - u;
  return {
    x:
      3 * inv * inv * (b.p1.x - b.p0.x) +
      6 * inv * u * (b.p2.x - b.p1.x) +
      3 * u * u * (b.p3.x - b.p2.x),
    y:
      3 * inv * inv * (b.p1.y - b.p0.y) +
      6 * inv * u * (b.p2.y - b.p1.y) +
      3 * u * u * (b.p3.y - b.p2.y),
  };
}

export function estimateBezierLengthMeters(b: CubicBezier2D, samples = 16): number {
  let len = 0;
  let prev = evalCubicBezier(b, 0);
  for (let i = 1; i <= samples; i++) {
    const curr = evalCubicBezier(b, i / samples);
    len += distMeters(prev, curr);
    prev = curr;
  }
  return len;
}

/**
 * Build a smooth cubic Bezier curve between start and end with a lateral bend in meters.
 * Positive bend bends right-hand perpendicular to direction of travel (clockwise in screen space).
 */
export function buildSmoothArcBezier(
  start: Vec2,
  end: Vec2,
  bendMeters = 0,
  startTension = 0.33,
  endTension = 0.67,
): CubicBezier2D {
  const dxM = (end.x - start.x) / NORM_PER_METER_X;
  const dyM = (end.y - start.y) / NORM_PER_METER_Y;
  const lenM = Math.max(0.01, Math.hypot(dxM, dyM));
  // Unit perpendicular in meter space
  const nxM = -dyM / lenM;
  const nyM = dxM / lenM;

  const p1 = clampToPitch({
    x: start.x + (end.x - start.x) * startTension + metersToNormX(nxM * bendMeters),
    y: start.y + (end.y - start.y) * startTension + metersToNormY(nyM * bendMeters),
  });
  const p2 = clampToPitch({
    x: start.x + (end.x - start.x) * endTension + metersToNormX(nxM * bendMeters * 0.88),
    y: start.y + (end.y - start.y) * endTension + metersToNormY(nyM * bendMeters * 0.88),
  });
  return { p0: start, p1, p2, p3: end };
}

/**
 * Build a straight-line Bezier segment with gentle momentum smoothing.
 */
export function buildLineBezier(start: Vec2, end: Vec2): CubicBezier2D {
  return {
    p0: start,
    p1: { x: start.x + (end.x - start.x) * 0.33, y: start.y + (end.y - start.y) * 0.33 },
    p2: { x: start.x + (end.x - start.x) * 0.67, y: start.y + (end.y - start.y) * 0.67 },
    p3: end,
  };
}

/**
 * Smooth human acceleration/deceleration curve (C1 continuous).
 * Avoids robotic constant velocity or sharp starts/stops.
 */
export function kinematicEase(uRaw: number, accelPower = 1.15, decelPower = 1.0): number {
  const u = clamp(uRaw, 0, 1);
  // Subtle blend between smoothstep and linear so players sustain realistic running stride
  const smooth = u * u * (3 - 2 * u);
  const weight = clamp(0.45 * accelPower, 0.25, 0.72);
  const linearBlend = u * (1 - weight) + smooth * weight;
  if (decelPower !== 1.0) {
    return clamp(Math.pow(linearBlend, 1 / Math.max(0.6, decelPower)), 0, 1);
  }
  return clamp(linearBlend, 0, 1);
}

/**
 * Cruise-preserving acceleration ease for players running onto a pass from depth
 * (accelerates strongly, arrives at ~85% top speed through the catch plane).
 */
export function depthAttackEase(uRaw: number): number {
  const u = clamp(uRaw, 0, 1);
  // Quadratic ramp-up for first 35%, steady high-pace cruise thereafter
  if (u < 0.35) {
    const k = u / 0.35;
    return 0.22 * k * k;
  }
  return clamp(0.22 + ((u - 0.35) / 0.65) * 0.78, 0, 1);
}

/**
 * Smoothly rotates heading angle toward target angle obeying a max angular step (turning radius).
 */
export function smoothTurnHeading(currentRad: number, targetRad: number, maxStepRad: number): number {
  let diff = targetRad - currentRad;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  if (Math.abs(diff) <= maxStepRad) return targetRad;
  return currentRad + Math.sign(diff) * maxStepRad;
}

/**
 * Compute pass flight duration in real match seconds from distance in meters and pass kind.
 */
export function computePassFlightDuration(
  from: Vec2,
  to: Vec2,
  kind: PassPhysicsKind,
): number {
  const d = distMeters(from, to);
  const speed = PASS_SPEED_MPS[kind];
  return clamp(d / speed, 0.22, 1.35);
}

/**
 * Evaluate airborne ball height z ∈ [0, 1] for shadow offset and scale.
 */
export function evaluateBallArcZ(
  uRaw: number,
  kind: BallFlightPhysicsKind,
  customPeakZ?: number,
): number {
  const u = clamp(uRaw, 0, 1);
  if (kind === 'grubber') {
    // Low rolling kick with two subtle decreasing turf bounces
    if (u < 0.42) return Math.sin((u / 0.42) * Math.PI) * 0.085;
    if (u < 0.72) return Math.sin(((u - 0.42) / 0.3) * Math.PI) * 0.048;
    return Math.sin(((u - 0.72) / 0.28) * Math.PI) * 0.018;
  }
  let peakZ = customPeakZ;
  if (peakZ === undefined) {
    if (kind === 'box_kick') peakZ = KICK_PROFILES.box_kick.peakZ;
    else if (kind === 'cross_kick') peakZ = KICK_PROFILES.cross_kick.peakZ;
    else if (kind === 'chip_kick') peakZ = KICK_PROFILES.chip_kick.peakZ;
    else if (kind === 'skip_pass' || kind === 'screen_pass') peakZ = 0.2;
    else if (kind === 'spin_pass') peakZ = 0.16;
    else if (kind === 'dummy_pullback') peakZ = 0.14;
    else peakZ = 0.1;
  }
  return Math.sin(u * Math.PI) * peakZ;
}

/**
 * Grubber horizontal deceleration curve (fast off boot, slows realistically along turf).
 */
export function evaluateGrubberProgress(uRaw: number): number {
  const u = clamp(uRaw, 0, 1);
  return 1 - Math.pow(1 - u, 2.15);
}

/**
 * Lead-intercept pass solver:
 * Iteratively predicts where a moving receiver will be after `ballFlightTime`,
 * so the ball arrives smoothly in front of their hands in stride.
 */
export function computeLeadIntercept(
  passerPos: Vec2,
  sampleReceiverAtTime: (tSec: number) => Vec2,
  launchTimeSec: number,
  kind: PassPhysicsKind,
  leadOffsetMeters = 0.55,
): { targetPos: Vec2; catchTimeSec: number; flightDurationSec: number } {
  let flight = 0.4;
  let targetPos = sampleReceiverAtTime(launchTimeSec + flight);
  for (let iter = 0; iter < 4; iter++) {
    const sample = sampleReceiverAtTime(launchTimeSec + flight);
    const sampleAhead = sampleReceiverAtTime(launchTimeSec + flight + 0.06);
    const vx = sampleAhead.x - sample.x;
    const vy = sampleAhead.y - sample.y;
    const vLen = Math.hypot(vx / NORM_PER_METER_X, vy / NORM_PER_METER_Y);
    // Place catch slightly in front of receiver's hands along their running vector
    if (vLen > 0.4) {
      const leadX = (vx / Math.max(1e-5, Math.hypot(vx, vy))) * metersToNormX(leadOffsetMeters);
      const leadY = (vy / Math.max(1e-5, Math.hypot(vx, vy))) * metersToNormY(leadOffsetMeters);
      targetPos = clampToPitch({ x: sample.x + leadX, y: sample.y + leadY });
    } else {
      targetPos = sample;
    }
    flight = computePassFlightDuration(passerPos, targetPos, kind);
  }
  return {
    targetPos,
    catchTimeSec: launchTimeSec + flight,
    flightDurationSec: flight,
  };
}

/**
 * Returns defender response factor ∈ [0, 1] after a decoy/screen runner commits.
 * Holds at 0 during the realistic 0.25s hesitation/bite window, then ramps smoothly.
 */
export function computeDecoyHesitationFactor(
  elapsedSinceDecoyCommitSec: number,
  hesitationSec = DEFENDER_DECOY_HESITATION_SEC,
): number {
  if (elapsedSinceDecoyCommitSec <= 0) return 1;
  if (elapsedSinceDecoyCommitSec < hesitationSec) return 0;
  const recovery = (elapsedSinceDecoyCommitSec - hesitationSec) / 0.35;
  return clamp(recovery, 0, 1);
}
