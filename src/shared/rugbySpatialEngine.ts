/**
 * rugbySpatialEngine.ts
 * Bird's-eye 2D spatial flow & off-ball movement simulator for Rugby Union.
 *
 * Canonical Spatial Coordinate System (matches coach spec):
 *   x: 0..70 meters  (Left Touchline = 0, Right Touchline = 70)
 *   y: 0..100 meters (Team A Tryline = 0, Team B Tryline = 100)
 *   attackDir: +1 means attacking toward y = 100; -1 means attacking toward y = 0.
 *
 * Also includes clean conversion helpers to/from the app's horizontal normalized
 * pitch coordinates (x = length 0..1, y = width 0..1).
 */

import { PITCH_BOUNDS, type PlayStepPlayer } from './types';

export type TeamId = 'A' | 'B';
export type GamePhase =
  | 'SET_PIECE'
  | 'RUCK_FORMING'
  | 'PHASE_PLAY'
  | 'LINE_BREAK'
  | 'KICK_CHASE'
  | 'TURNOVER';
export type AttackStructure = '1-3-3-1' | '2-4-2';
export type DefenseSystem = 'HOLD' | 'DRIFT' | 'BLITZ';

export type DynamicRole =
  | 'CARRIER'
  | 'RUCK_CLEANOUT'
  | 'SCRUM_HALF'
  | 'FIRST_RECEIVER'
  | 'SECOND_RECEIVER'
  | 'POD_TIP'
  | 'POD_LATCH_IN'
  | 'POD_LATCH_OUT'
  | 'EDGE_FORWARD'
  | 'WINGER_WIDTH'
  | 'DEF_PILLAR'
  | 'DEF_POST'
  | 'DEF_FRONTLINE'
  | 'DEF_BLITZ_EDGE'
  | 'DEF_PENDULUM_DEEP'
  | 'DEF_PENDULUM_MID'
  | 'DEF_RUCK_CONTEST';

export interface Vec2 {
  x: number;
  y: number;
}

export interface PlayerAgent {
  id: string;
  team: TeamId;
  jersey: number; // 1..15
  pos: Vec2;
  vel: Vec2;
  maxSpeed: number; // m/s (Props ~7.2, Loosies ~8.6, Backs ~9.5-10.2)
  stamina: number; // 0.0..1.0
  dynamicRole: DynamicRole;
  /** True while player is executing a user-logged trajectory or locked in a ruck */
  userLocked: boolean;
  /** Remaining seconds locked in ruck/tackle recovery */
  lockTimer: number;
  /** Target anchor computed by the tactical brain */
  anchor: Vec2;
}

export type SpatialEvent =
  | { type: 'RUCK'; pos: Vec2; carrierId: string; tacklerId: string }
  | { type: 'PASS'; fromId: string; toId: string; ballPos: Vec2 }
  | { type: 'LINE_BREAK'; carrierId: string; ballPos: Vec2 }
  | { type: 'TURNOVER'; newPossession: TeamId; ballPos: Vec2 };

export interface MatchState {
  time: number;
  phase: GamePhase;
  possession: TeamId;
  /** +1 if possession team attacks toward y=100, -1 if toward y=0 */
  attackDir: 1 | -1;
  ballPos: Vec2;
  ballCarrierId: string | null;
  gainlineY: number;
  ruckPos: Vec2 | null;
  players: PlayerAgent[];
  tactics: Record<TeamId, { attack: AttackStructure; defense: DefenseSystem }>;
}

export const SPATIAL_PITCH_W = 70;
export const SPATIAL_PITCH_L = 100;

const NORM_LEN = PITCH_BOUNDS.TRY_RIGHT - PITCH_BOUNDS.TRY_LEFT; // 0.80
const NORM_WID = PITCH_BOUNDS.TOUCH_BOTTOM - PITCH_BOUNDS.TOUCH_TOP; // 0.90

// ============================================================================
// 0. COORDINATE BRIDGE (APP HORIZONTAL 0..1 <-> SPATIAL VERTICAL METERS)
// ============================================================================

/**
 * Convert app horizontal normalized coordinates (x = length, y = width)
 * into canonical spatial coordinates (x = 0..70m width, y = 0..100m length).
 */
export function normToSpatial(p: Vec2): Vec2 {
  return {
    x: clamp(((p.y - PITCH_BOUNDS.TOUCH_TOP) / NORM_WID) * SPATIAL_PITCH_W, 0, SPATIAL_PITCH_W),
    y: clamp(((p.x - PITCH_BOUNDS.TRY_LEFT) / NORM_LEN) * SPATIAL_PITCH_L, 0, SPATIAL_PITCH_L),
  };
}

/**
 * Convert canonical spatial coordinates (x = 0..70m width, y = 0..100m length)
 * back into app horizontal normalized coordinates (x = length, y = width).
 */
export function spatialToNorm(s: Vec2): Vec2 {
  return {
    x: clamp(PITCH_BOUNDS.TRY_LEFT + (s.y / SPATIAL_PITCH_L) * NORM_LEN, PITCH_BOUNDS.MIN_X, PITCH_BOUNDS.MAX_X),
    y: clamp(PITCH_BOUNDS.TOUCH_TOP + (s.x / SPATIAL_PITCH_W) * NORM_WID, PITCH_BOUNDS.MIN_Y, PITCH_BOUNDS.MAX_Y),
  };
}

/**
 * Convert spatial velocity (m/s, where vx=width, vy=length) into app normalized velocity (units/s).
 */
export function spatialVelToNorm(v: Vec2): Vec2 {
  return {
    x: (v.y / SPATIAL_PITCH_L) * NORM_LEN,
    y: (v.x / SPATIAL_PITCH_W) * NORM_WID,
  };
}

/**
 * Positional max sprint speeds tuned to the spatial simulation spec
 * (Props ~7.2, Tight five 7.2-7.8, Loosies 8.3-8.7, Backs 9.3-10.2 m/s).
 */
export function getSpatialMaxSpeed(jersey: number): number {
  const speeds: Record<number, number> = {
    1: 7.2,
    2: 7.8,
    3: 7.2,
    4: 7.6,
    5: 7.5,
    6: 8.5,
    7: 8.7,
    8: 8.3,
    9: 9.4,
    10: 9.1,
    11: 10.2,
    12: 9.3,
    13: 9.7,
    14: 10.1,
    15: 9.9,
  };
  return speeds[jersey] ?? 9.0;
}

export function formatDynamicRole(role: DynamicRole): string {
  switch (role) {
    case 'CARRIER':
      return 'Carrier';
    case 'RUCK_CLEANOUT':
      return 'Cleanout';
    case 'SCRUM_HALF':
      return 'Scrum-half';
    case 'FIRST_RECEIVER':
      return '1st Receiver';
    case 'SECOND_RECEIVER':
      return '2nd Receiver';
    case 'POD_TIP':
      return 'Pod Tip';
    case 'POD_LATCH_IN':
      return 'Latch In';
    case 'POD_LATCH_OUT':
      return 'Latch Out';
    case 'EDGE_FORWARD':
      return 'Edge Fwd';
    case 'WINGER_WIDTH':
      return 'Width';
    case 'DEF_PILLAR':
      return 'Pillar';
    case 'DEF_POST':
      return 'Post';
    case 'DEF_FRONTLINE':
      return 'Frontline';
    case 'DEF_BLITZ_EDGE':
      return 'Blitz Edge';
    case 'DEF_PENDULUM_DEEP':
      return 'Pend Deep';
    case 'DEF_PENDULUM_MID':
      return 'Pend Mid';
    case 'DEF_RUCK_CONTEST':
      return 'Jackal';
  }
}

export function formatDynamicRoleShort(role: DynamicRole): string {
  switch (role) {
    case 'CARRIER':
      return 'BALL';
    case 'RUCK_CLEANOUT':
      return 'CLN';
    case 'SCRUM_HALF':
      return '9';
    case 'FIRST_RECEIVER':
      return '1ST';
    case 'SECOND_RECEIVER':
      return '2ND';
    case 'POD_TIP':
      return 'TIP';
    case 'POD_LATCH_IN':
      return 'LIN';
    case 'POD_LATCH_OUT':
      return 'LOUT';
    case 'EDGE_FORWARD':
      return 'EDGE';
    case 'WINGER_WIDTH':
      return 'WIDE';
    case 'DEF_PILLAR':
      return 'PIL';
    case 'DEF_POST':
      return 'PST';
    case 'DEF_FRONTLINE':
      return 'DEF';
    case 'DEF_BLITZ_EDGE':
      return 'BLZ';
    case 'DEF_PENDULUM_DEEP':
      return 'DEEP';
    case 'DEF_PENDULUM_MID':
      return 'MID';
    case 'DEF_RUCK_CONTEST':
      return 'JKL';
  }
}

// ============================================================================
// 1. VECTOR UTILITIES
// ============================================================================

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const clampPitch = (p: Vec2): Vec2 => ({
  x: clamp(p.x, 1.5, SPATIAL_PITCH_W - 1.5),
  y: clamp(p.y, 1.0, SPATIAL_PITCH_L - 1.0),
});

function isForward(jersey: number): boolean {
  return jersey >= 1 && jersey <= 8;
}

// ============================================================================
// 2. INITIAL STATE BUILDER (15v15)
// ============================================================================

/**
 * Seeds a full 30-player MatchState (Team A = attacking home players,
 * Team B = 15 defending players positioned realistically via the tactical brain).
 */
export function createSpatialMatchState(opts: {
  homePlayers: PlayStepPlayer[];
  ballNorm: Vec2;
  carrierJersey?: number | null;
  attackStructure?: AttackStructure;
  defenseSystem?: DefenseSystem;
  phase?: GamePhase;
}): MatchState {
  const attackStructure = opts.attackStructure ?? '1-3-3-1';
  const defenseSystem = opts.defenseSystem ?? 'DRIFT';
  const ballPos = clampPitch(normToSpatial(opts.ballNorm));
  const carrierJersey = opts.carrierJersey ?? 9;

  const players: PlayerAgent[] = [];
  for (let j = 1; j <= 15; j++) {
    const src = opts.homePlayers.find((p) => p.team === 'home' && p.jersey === j);
    const pos = src ? clampPitch(normToSpatial({ x: src.x, y: src.y })) : { x: 10 + j * 3, y: ballPos.y - 3 };
    players.push({
      id: `home-${j}`,
      team: 'A',
      jersey: j,
      pos,
      vel: { x: 0, y: 0 },
      maxSpeed: getSpatialMaxSpeed(j),
      stamina: 1.0,
      dynamicRole: j === carrierJersey ? 'CARRIER' : isForward(j) ? 'POD_TIP' : 'FIRST_RECEIVER',
      userLocked: false,
      lockTimer: 0,
      anchor: { ...pos },
    });
  }

  // Initial spread for 15 defenders across the pitch before anchor snap
  const gainlineY = Math.min(SPATIAL_PITCH_L - 8, ballPos.y + 4.0);
  const defLineY = Math.min(SPATIAL_PITCH_L - 4, gainlineY + 1.5);
  for (let j = 1; j <= 15; j++) {
    const isBackThree = j === 11 || j === 14 || j === 15;
    const initX =
      j === 15
        ? clamp(ballPos.x, 12, SPATIAL_PITCH_W - 12)
        : j === 11
          ? 14
          : j === 14
            ? SPATIAL_PITCH_W - 14
            : 5 + ((j - 1) / 11) * (SPATIAL_PITCH_W - 10);
    const initY = j === 15 ? defLineY + 22 : isBackThree ? defLineY + 13 : defLineY;
    const pos = clampPitch({ x: initX, y: initY });
    players.push({
      id: `away-${j}`,
      team: 'B',
      jersey: j,
      pos,
      vel: { x: 0, y: 0 },
      maxSpeed: getSpatialMaxSpeed(j),
      stamina: 1.0,
      dynamicRole: isBackThree ? 'DEF_PENDULUM_MID' : 'DEF_FRONTLINE',
      userLocked: false,
      lockTimer: 0,
      anchor: { ...pos },
    });
  }

  const state: MatchState = {
    time: 0,
    phase: opts.phase ?? 'SET_PIECE',
    possession: 'A',
    attackDir: 1,
    ballPos,
    ballCarrierId: carrierJersey ? `home-${carrierJersey}` : null,
    gainlineY,
    ruckPos: null,
    players,
    tactics: {
      A: { attack: attackStructure, defense: defenseSystem },
      B: { attack: attackStructure, defense: defenseSystem },
    },
  };

  updateTacticalAnchors(state);

  // Snap defenders straight onto their clean opening anchors so frame 0 looks crisp
  for (const p of state.players) {
    if (p.team === 'B') {
      p.pos = { ...p.anchor };
    }
  }

  return state;
}

// ============================================================================
// 3. DYNAMIC ROLE & ANCHOR ASSIGNMENT (THE RUGBY BRAIN)
// ============================================================================

/**
 * Re-evaluates dynamic roles and target (x, y) anchors for all 30 players.
 * Call this whenever a ruck forms, a pass is logged, or every ~0.5s in open play.
 */
export function updateTacticalAnchors(state: MatchState): void {
  const attTeam = state.possession;
  const defTeam: TeamId = attTeam === 'A' ? 'B' : 'A';
  const dir = state.attackDir; // +1 or -1
  const ref = state.ruckPos ?? state.ballPos;
  const gainY = state.gainlineY;

  const attackers = state.players.filter((p) => p.team === attTeam);
  const defenders = state.players.filter((p) => p.team === defTeam);

  assignAttackingFlow(attackers, ref, gainY, dir, state);
  assignDefensiveFlow(defenders, ref, gainY, dir, state.tactics[defTeam].defense, state);
}

/**
 * ATTACKING FLOW:
 * - Proximity ruck cleanout (2 nearest unlocked players)
 * - 9 (or nearest back) at base of breakdown
 * - 1-3-3-1 or 2-4-2 forward pod triangles on open side
 * - Two-layer playmaker screen (10 & 15/12) deeper behind pods
 * - Wingers holding 5m-10m edge trams
 */
function assignAttackingFlow(
  attackers: PlayerAgent[],
  ref: Vec2,
  gainY: number,
  dir: 1 | -1,
  state: MatchState,
): void {
  const assigned = new Set<string>();
  const structure = state.tactics[state.possession].attack;

  // Determine open side (+1 = right, -1 = left)
  const openSide: 1 | -1 = ref.x <= SPATIAL_PITCH_W / 2 ? 1 : -1;

  // 0. Lock ball carrier
  if (state.ballCarrierId) {
    const carrier = attackers.find((p) => p.id === state.ballCarrierId);
    if (carrier) {
      carrier.dynamicRole = 'CARRIER';
      assigned.add(carrier.id);
    }
  }

  // 1. Ruck Cleanout (when breakdown is active): nearest 2 players regardless of jersey
  if (state.phase === 'RUCK_FORMING' && state.ruckPos) {
    const nearestToRuck = attackers
      .filter((p) => !assigned.has(p.id) && p.jersey !== 9)
      .sort((a, b) => dist(a.pos, state.ruckPos!) - dist(b.pos, state.ruckPos!))
      .slice(0, 2);

    nearestToRuck.forEach((p, idx) => {
      p.dynamicRole = 'RUCK_CLEANOUT';
      p.anchor = clampPitch({
        x: state.ruckPos!.x + (idx === 0 ? -0.6 : 0.6),
        y: state.ruckPos!.y - dir * 0.5,
      });
      assigned.add(p.id);
    });
  }

  // 2. Scrum-half (9, or fallback to closest remaining back ONLY when 9 isn't carrying the ball)
  const nineAgent = attackers.find((p) => p.jersey === 9);
  const nineIsCarrying = nineAgent !== undefined && state.ballCarrierId === nineAgent.id;
  let nine = nineAgent && !assigned.has(nineAgent.id) ? nineAgent : undefined;
  if (!nine && !nineIsCarrying) {
    nine = attackers
      .filter((p) => !assigned.has(p.id) && !isForward(p.jersey))
      .sort((a, b) => dist(a.pos, ref) - dist(b.pos, ref))[0];
  }
  if (nine) {
    nine.dynamicRole = 'SCRUM_HALF';
    nine.anchor = clampPitch({ x: ref.x, y: ref.y - dir * 1.5 });
    assigned.add(nine.id);
  }

  // 3. Playmakers (First Receiver / Second Receiver screen layer)
  const ten = attackers.find((p) => p.jersey === 10 && !assigned.has(p.id));
  const fullbackOrTwelve =
    attackers.find((p) => p.jersey === 15 && !assigned.has(p.id)) ??
    attackers.find((p) => p.jersey === 12 && !assigned.has(p.id));

  if (ten) {
    ten.dynamicRole = 'FIRST_RECEIVER';
    ten.anchor = clampPitch({
      x: ref.x + openSide * 10,
      y: gainY - dir * 6.5,
    });
    assigned.add(ten.id);
  }

  if (fullbackOrTwelve) {
    fullbackOrTwelve.dynamicRole = 'SECOND_RECEIVER';
    fullbackOrTwelve.anchor = clampPitch({
      x: ref.x + openSide * 22,
      y: gainY - dir * 8.5,
    });
    assigned.add(fullbackOrTwelve.id);
  }

  // 4. Wingers holding width (5m-10m from touchlines)
  const leftWing = attackers.find((p) => p.jersey === 11 && !assigned.has(p.id));
  const rightWing = attackers.find((p) => p.jersey === 14 && !assigned.has(p.id));
  if (leftWing) {
    leftWing.dynamicRole = 'WINGER_WIDTH';
    leftWing.anchor = clampPitch({ x: 5.5, y: gainY - dir * 4.5 });
    assigned.add(leftWing.id);
  }
  if (rightWing) {
    rightWing.dynamicRole = 'WINGER_WIDTH';
    rightWing.anchor = clampPitch({ x: SPATIAL_PITCH_W - 5.5, y: gainY - dir * 4.5 });
    assigned.add(rightWing.id);
  }

  // 5. Remaining Forwards -> Dynamic Pod Construction (1-3-3-1 or 2-4-2)
  const freeForwards = attackers
    .filter((p) => !assigned.has(p.id) && isForward(p.jersey))
    .sort(
      (a, b) =>
        dist(a.pos, { x: ref.x + openSide * 10, y: gainY }) -
        dist(b.pos, { x: ref.x + openSide * 10, y: gainY }),
    );

  const podOffsets: Array<{ dx: number; dy: number; role: DynamicRole }> =
    structure === '1-3-3-1'
      ? [
          // Pod 1 (3-man midfield arrow near ruck)
          { dx: openSide * 8, dy: -dir * 2.5, role: 'POD_TIP' },
          { dx: openSide * 6.5, dy: -dir * 4.0, role: 'POD_LATCH_IN' },
          { dx: openSide * 9.5, dy: -dir * 4.0, role: 'POD_LATCH_OUT' },
          // Pod 2 (3-man midfield arrow further wide)
          { dx: openSide * 20, dy: -dir * 3.5, role: 'POD_TIP' },
          { dx: openSide * 18.5, dy: -dir * 5.0, role: 'POD_LATCH_IN' },
          { dx: openSide * 21.5, dy: -dir * 5.0, role: 'POD_LATCH_OUT' },
          // Wide edge forwards in 15m channels
          { dx: openSide * 34, dy: -dir * 4.0, role: 'EDGE_FORWARD' },
          { dx: -openSide * 12, dy: -dir * 3.5, role: 'EDGE_FORWARD' },
        ]
      : [
          // 2-4-2: 4-man central wave + two 2-man edge pods
          { dx: openSide * 7, dy: -dir * 2.5, role: 'POD_TIP' },
          { dx: openSide * 9.5, dy: -dir * 3.8, role: 'POD_LATCH_OUT' },
          { dx: openSide * 16, dy: -dir * 3.0, role: 'POD_TIP' },
          { dx: openSide * 18.5, dy: -dir * 4.3, role: 'POD_LATCH_OUT' },
          { dx: openSide * 30, dy: -dir * 4.0, role: 'EDGE_FORWARD' },
          { dx: openSide * 32.5, dy: -dir * 5.2, role: 'EDGE_FORWARD' },
          { dx: -openSide * 10, dy: -dir * 3.5, role: 'EDGE_FORWARD' },
          { dx: -openSide * 12.5, dy: -dir * 4.8, role: 'EDGE_FORWARD' },
        ];

  freeForwards.forEach((fwd, idx) => {
    const slot = podOffsets[Math.min(idx, podOffsets.length - 1)];
    fwd.dynamicRole = slot.role;
    fwd.anchor = clampPitch({
      x: ref.x + slot.dx,
      y: gainY + slot.dy,
    });
    assigned.add(fwd.id);
  });

  // 6. Remaining Backs (Centres 12/13) -> Strike Runners outside the second receiver
  const freeBacks = attackers.filter((p) => !assigned.has(p.id));
  freeBacks.forEach((back, idx) => {
    back.dynamicRole = 'SECOND_RECEIVER';
    back.anchor = clampPitch({
      x: ref.x + openSide * (16 + idx * 10),
      y: gainY - dir * (6.5 + idx * 1.5),
    });
  });
}

/**
 * DEFENSIVE FLOW:
 * - Backfield Pendulum (11, 14, 15) shifts strictly with ball.x
 * - Pillar (A) and Post (B) anchor tight to the ruck
 * - Frontline spaces dynamically across the remaining width (HOLD / DRIFT / BLITZ)
 */
function assignDefensiveFlow(
  defenders: PlayerAgent[],
  ref: Vec2,
  gainY: number,
  dir: 1 | -1, // attacking team's direction; defenders face -dir
  system: DefenseSystem,
  state: MatchState,
): void {
  const assigned = new Set<string>();
  const defLineY = gainY + dir * 1.2; // Defensive offside line

  // 1. Backfield Pendulum (11, 14, 15)
  const lw = defenders.find((p) => p.jersey === 11);
  const rw = defenders.find((p) => p.jersey === 14);
  const fb = defenders.find((p) => p.jersey === 15);

  if (lw && rw && fb) {
    if (ref.x < 24) {
      // Ball Left -> LW up in frontline, FB covers left-center deep, RW drops deep central-right
      lw.dynamicRole = system === 'BLITZ' ? 'DEF_BLITZ_EDGE' : 'DEF_FRONTLINE';
      lw.anchor = clampPitch({ x: Math.max(4, ref.x - 6), y: defLineY });

      fb.dynamicRole = 'DEF_PENDULUM_DEEP';
      fb.anchor = clampPitch({ x: 24, y: defLineY + dir * 22 });

      rw.dynamicRole = 'DEF_PENDULUM_MID';
      rw.anchor = clampPitch({ x: 52, y: defLineY + dir * 17 });
    } else if (ref.x > 46) {
      // Ball Right -> RW up in frontline, FB covers right-center deep, LW drops deep central-left
      rw.dynamicRole = system === 'BLITZ' ? 'DEF_BLITZ_EDGE' : 'DEF_FRONTLINE';
      rw.anchor = clampPitch({ x: Math.min(SPATIAL_PITCH_W - 4, ref.x + 6), y: defLineY });

      fb.dynamicRole = 'DEF_PENDULUM_DEEP';
      fb.anchor = clampPitch({ x: 46, y: defLineY + dir * 22 });

      lw.dynamicRole = 'DEF_PENDULUM_MID';
      lw.anchor = clampPitch({ x: 18, y: defLineY + dir * 17 });
    } else {
      // Ball Center -> Fullback deep middle, wings balanced at mid-depth on 15m lines
      fb.dynamicRole = 'DEF_PENDULUM_DEEP';
      fb.anchor = clampPitch({ x: ref.x, y: defLineY + dir * 25 });

      lw.dynamicRole = 'DEF_PENDULUM_MID';
      lw.anchor = clampPitch({ x: 14, y: defLineY + dir * 13 });

      rw.dynamicRole = 'DEF_PENDULUM_MID';
      rw.anchor = clampPitch({ x: SPATIAL_PITCH_W - 14, y: defLineY + dir * 13 });
    }
    assigned.add(lw.id);
    assigned.add(rw.id);
    assigned.add(fb.id);
  }

  // 2. Ruck Guard / Jackal Contest (nearest defender if ruck forming)
  const remaining = defenders.filter((p) => !assigned.has(p.id));
  if (state.phase === 'RUCK_FORMING' && state.ruckPos) {
    remaining.sort((a, b) => dist(a.pos, state.ruckPos!) - dist(b.pos, state.ruckPos!));
    const jackaler = remaining.shift();
    if (jackaler) {
      jackaler.dynamicRole = 'DEF_RUCK_CONTEST';
      jackaler.anchor = clampPitch({ x: state.ruckPos.x, y: state.ruckPos.y + dir * 0.8 });
      assigned.add(jackaler.id);
    }
  }

  // 3. Pillar (A) & Post (B) on open side, plus 1 blindside guard
  const openSide: 1 | -1 = ref.x <= SPATIAL_PITCH_W / 2 ? 1 : -1;
  remaining.sort((a, b) => dist(a.pos, ref) - dist(b.pos, ref));

  const pillar = remaining.shift();
  if (pillar) {
    pillar.dynamicRole = 'DEF_PILLAR';
    pillar.anchor = clampPitch({ x: ref.x + openSide * 1.4, y: defLineY });
  }

  const blindGuard = remaining.shift();
  if (blindGuard) {
    blindGuard.dynamicRole = 'DEF_PILLAR';
    blindGuard.anchor = clampPitch({ x: ref.x - openSide * 2.0, y: defLineY });
  }

  const post = remaining.shift();
  if (post) {
    post.dynamicRole = 'DEF_POST';
    post.anchor = clampPitch({ x: ref.x + openSide * 4.5, y: defLineY });
  }

  // 4. Number-up Frontline across remaining open-side width
  // Sort remaining defenders by current x to prevent artificial crossing
  remaining.sort((a, b) => (openSide === 1 ? a.pos.x - b.pos.x : b.pos.x - a.pos.x));

  const startX = ref.x + openSide * 8.0;
  const endX = openSide === 1 ? SPATIAL_PITCH_W - 6.0 : 6.0;
  const span = endX - startX;

  remaining.forEach((def, idx) => {
    const t = remaining.length > 1 ? idx / (remaining.length - 1) : 0.5;
    const targetX = startX + span * t;

    // HOLD: sit slightly deeper on the line with disciplined square spacing
    const holdDepth = system === 'HOLD' ? dir * 1.4 : 0;

    // BLITZ: outside 2 defenders shoot 2.5m forward of line once ball clears ruck
    const isOuterEdge = idx >= remaining.length - 2;
    const blitzAdvance =
      system === 'BLITZ' && state.phase === 'PHASE_PLAY' && isOuterEdge ? -dir * 2.5 : 0;

    // DRIFT: subtle outward slide toward touchline in phase play
    const driftShift =
      system === 'DRIFT' && state.phase === 'PHASE_PLAY' ? openSide * 1.8 : 0;

    def.dynamicRole = system === 'BLITZ' && isOuterEdge ? 'DEF_BLITZ_EDGE' : 'DEF_FRONTLINE';
    def.anchor = clampPitch({
      x: targetX + driftShift,
      y: defLineY + holdDepth + blitzAdvance,
    });
  });
}

// ============================================================================
// 4. KINEMATIC STEERING STEP (RUN EVERY SIMULATION TICK)
// ============================================================================

/**
 * Advances all unlocked players by dt seconds using steering forces:
 *   F_total = AnchorSeeking + TeammateSeparation + LineBreakPursuit
 */
export function stepSimulationTick(state: MatchState, dt: number): void {
  state.time += dt;

  for (const p of state.players) {
    // Decrement breakdown/tackle recovery lock
    if (p.lockTimer > 0) {
      p.lockTimer = Math.max(0, p.lockTimer - dt);
      p.vel = { x: 0, y: 0 };
      continue;
    }

    // Respect user-logged player paths (do not overwrite)
    if (p.userLocked) continue;

    // 1. Primary Anchor Vector
    let target = p.anchor;

    // Override: In a LINE_BREAK, defenders switch to intercept-angle pursuit
    if (state.phase === 'LINE_BREAK' && p.team !== state.possession) {
      const leadY = state.ballPos.y + state.attackDir * 4.0; // Aim ahead of carrier
      target = clampPitch({ x: state.ballPos.x, y: leadY });
    }

    const dx = target.x - p.pos.x;
    const dy = target.y - p.pos.y;
    const distance = Math.hypot(dx, dy);

    // Effective top speed scales with stamina (never drops below 72% top speed)
    const effectiveMaxSpeed = p.maxSpeed * (0.72 + 0.28 * p.stamina);
    const desiredSpeed = distance < 2.0 ? effectiveMaxSpeed * (distance / 2.0) : effectiveMaxSpeed;

    let vx = distance > 0.05 ? (dx / distance) * desiredSpeed : 0;
    let vy = distance > 0.05 ? (dy / distance) * desiredSpeed : 0;

    // 2. Separation Force (prevents players stacking onto identical pixels)
    for (const other of state.players) {
      if (other.id === p.id) continue;
      const sepX = p.pos.x - other.pos.x;
      const sepY = p.pos.y - other.pos.y;
      const d = Math.hypot(sepX, sepY);
      const minSpacing = other.team === p.team ? 1.4 : 0.9;
      if (d > 0.01 && d < minSpacing) {
        const push = ((minSpacing - d) / minSpacing) * 3.0;
        vx += (sepX / d) * push;
        vy += (sepY / d) * push;
      }
    }

    // 3. Smooth acceleration limit (realistic human turning & sprint inertia)
    const accelRate = 6.5; // m/s^2
    const dvx = vx - p.vel.x;
    const dvy = vy - p.vel.y;
    const dvMag = Math.hypot(dvx, dvy);
    const maxDv = accelRate * dt;

    if (dvMag > maxDv) {
      p.vel.x += (dvx / dvMag) * maxDv;
      p.vel.y += (dvy / dvMag) * maxDv;
    } else {
      p.vel.x = vx;
      p.vel.y = vy;
    }

    // Clamp final speed and integrate position
    const speed = Math.hypot(p.vel.x, p.vel.y);
    if (speed > effectiveMaxSpeed) {
      p.vel.x = (p.vel.x / speed) * effectiveMaxSpeed;
      p.vel.y = (p.vel.y / speed) * effectiveMaxSpeed;
    }

    p.pos = clampPitch({
      x: p.pos.x + p.vel.x * dt,
      y: p.pos.y + p.vel.y * dt,
    });

    // Subtle stamina drain during high-speed sprints (>75% max speed)
    if (speed > p.maxSpeed * 0.75) {
      p.stamina = Math.max(0, p.stamina - 0.008 * dt);
    } else {
      p.stamina = Math.min(1, p.stamina + 0.002 * dt);
    }
  }
}

// ============================================================================
// 5. HOOK FOR USER-LOGGED EVENTS
// ============================================================================

/**
 * Call this when your app logs a user-defined event (e.g. Tackle/Ruck, Pass, Break, Turnover).
 * It locks involved actors, updates the gainline, and immediately triggers
 * realistic off-ball repositioning across both teams.
 */
export function applyUserLoggedEvent(state: MatchState, event: SpatialEvent): void {
  if (event.type === 'RUCK') {
    state.phase = 'RUCK_FORMING';
    state.ruckPos = clampPitch(event.pos);
    state.ballPos = clampPitch(event.pos);
    state.gainlineY = event.pos.y;
    state.ballCarrierId = null;

    // Lock carrier & tackler on the deck for 2.0s before they can reload
    for (const id of [event.carrierId, event.tacklerId]) {
      const p = state.players.find((pl) => pl.id === id);
      if (p) {
        p.lockTimer = 2.0;
        p.vel = { x: 0, y: 0 };
      }
    }
  } else if (event.type === 'PASS') {
    state.phase = 'PHASE_PLAY';
    state.ruckPos = null;
    state.ballCarrierId = event.toId;
    state.ballPos = clampPitch(event.ballPos);
  } else if (event.type === 'LINE_BREAK') {
    state.phase = 'LINE_BREAK';
    state.ballCarrierId = event.carrierId;
    state.ballPos = clampPitch(event.ballPos);
    state.gainlineY = event.ballPos.y;
  } else if (event.type === 'TURNOVER') {
    state.phase = 'TURNOVER';
    state.possession = event.newPossession;
    state.attackDir = (state.attackDir * -1) as 1 | -1;
    state.ruckPos = null;
    state.ballPos = clampPitch(event.ballPos);
    state.gainlineY = event.ballPos.y;
  }

  updateTacticalAnchors(state);
}
