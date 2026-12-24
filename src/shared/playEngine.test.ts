import test from 'node:test';
import assert from 'node:assert/strict';
import { generateFormationPositions } from './formations';
import { buildDronePlayTimeline, evaluateDroneTimelineAtTime } from './playEngine';
import { parseRugbyVoicePlay } from './rugbyVoiceParser';
import { DEFENDER_DECOY_HESITATION_SEC, distMeters } from './rugbyPhysics';
import type { PlayStep } from './types';

function makeLeftScrumStartStep(): PlayStep {
  const gen = generateFormationPositions({
    twoTeams: false,
    playersPerTeam: 15,
    formation: 'scrum_left',
    zone: 'halfway',
    lineoutSize: 5,
  });
  return {
    id: 'scrum-left-start',
    label: 'Scrum Left',
    durationSec: 1.0,
    players: gen.players
      .filter((p) => p.team === 'home')
      .map((p) => ({ id: p.id, team: 'home', jersey: p.jersey, x: p.x, y: p.y })),
    ball: { x: gen.ballX, y: gen.ballY, carrierId: gen.ballCarrierId },
    ballTransfer: null,
    drawings: [],
  };
}

const THREE_PHASE_SCRIPT =
  'Scrum on the left. 9 plays 10. 10 hits 12 on an unders line, setting up a ruck in midfield with 6 and 8 cleaning. ' +
  'Phase 2: 4, 5 and 7 around the corner to the openside off 9, sets up a second ruck. ' +
  'Phase 3: 10 sweeps back to the blindside, dummy behind the wing\'s back to 15 flat and wide on the blindside touchline.';

test('playEngine Check 1: #12 accelerates from depth 0.35s-0.65s BEFORE #10 releases and catches in stride', () => {
  const parsed = parseRugbyVoicePlay(THREE_PHASE_SCRIPT);
  const startStep = makeLeftScrumStartStep();
  const timeline = buildDronePlayTimeline(parsed, startStep, {
    ruckTempo: 'quick',
    defenceMode: 'drift',
  });

  const twelvePre = timeline.preReleaseEvents.find((e) => e.toJersey === 12);
  assert.ok(twelvePre, 'Expected pre-release timing event for #12');
  assert.ok(
    twelvePre.leadSec >= 0.35 && twelvePre.leadSec <= 0.65,
    `Expected #12 pre-release lead in [0.35, 0.65], got ${twelvePre.leadSec.toFixed(3)}s`,
  );
  assert.ok(
    twelvePre.depthMeters >= 3.0 && twelvePre.depthMeters <= 5.0,
    `Expected #12 depth in [3, 5]m, got ${twelvePre.depthMeters}m`,
  );
  assert.ok(
    twelvePre.receiverStartSec < twelvePre.passLaunchSec,
    '#12 must start moving BEFORE #10 releases the ball',
  );

  // Confirm #12 is already moving forward at release & at catch (in stride)
  const frameAtCatch = evaluateDroneTimelineAtTime(timeline, twelvePre.catchSec);
  const p12Catch = frameAtCatch.players.find((p) => p.jersey === 12)!;
  assert.ok(p12Catch.speedMps > 2.0, `Expected #12 catching in stride, got ${p12Catch.speedMps.toFixed(2)} m/s`);
});

test('playEngine Check 2: #4, #5, #7 start folding during Phase 1 before Phase 2 starts (zero resets)', () => {
  const parsed = parseRugbyVoicePlay(THREE_PHASE_SCRIPT);
  const startStep = makeLeftScrumStartStep();
  const timeline = buildDronePlayTimeline(parsed, startStep, {
    ruckTempo: 'quick',
    defenceMode: 'drift',
  });

  const phase1 = timeline.phases[0];
  const phase2 = timeline.phases[1];
  assert.ok(phase1 && phase2, 'Expected Phase 1 and Phase 2 windows');

  // Verify #4, #5, #7 moved meaningfully BEFORE Phase 2 starts
  const frameStart = evaluateDroneTimelineAtTime(timeline, phase1.startSec);
  const frameEndP1 = evaluateDroneTimelineAtTime(timeline, phase1.endSec - 0.1);
  for (const j of [4, 5, 7]) {
    const a = frameStart.players.find((p) => p.jersey === j)!;
    const b = frameEndP1.players.find((p) => p.jersey === j)!;
    const movedM = distMeters({ x: a.x, y: a.y }, { x: b.x, y: b.y });
    assert.ok(movedM > 1.5, `Expected #${j} folding early during Phase 1, moved only ${movedM.toFixed(2)}m`);
  }

  // Verify ZERO coordinate teleport across Phase 1 -> Phase 2 boundary
  const beforeBoundary = evaluateDroneTimelineAtTime(timeline, phase2.startSec - 0.02);
  const afterBoundary = evaluateDroneTimelineAtTime(timeline, phase2.startSec + 0.02);
  for (let j = 1; j <= 15; j++) {
    const a = beforeBoundary.players.find((p) => p.jersey === j)!;
    const b = afterBoundary.players.find((p) => p.jersey === j)!;
    const jumpM = distMeters({ x: a.x, y: a.y }, { x: b.x, y: b.y });
    assert.ok(jumpM < 1.8, `Player #${j} teleported ${jumpM.toFixed(2)}m across P1->P2 boundary`);
  }
});

test('playEngine Check 3: Drift + Quick Ball (2.0s) triggers 0.25s defender hesitation on wing dummy while #15 hits blindside pace', () => {
  const parsed = parseRugbyVoicePlay(THREE_PHASE_SCRIPT);
  const startStep = makeLeftScrumStartStep();
  const timeline = buildDronePlayTimeline(parsed, startStep, {
    ruckTempo: 'quick',
    defenceMode: 'drift',
  });

  // Quick ball ruck tempo check
  assert.ok(timeline.ruckEvents.length >= 1);
  const r1 = timeline.ruckEvents[0];
  assert.ok(Math.abs(r1.clearSec - r1.contactSec - 2.0) < 0.05, 'Quick ball ruck must clear in 2.0s');

  // Decoy window & 0.25s hesitation check
  const decoy = timeline.decoyWindows.find((d) => d.kind === 'dummy_behind_back');
  assert.ok(decoy, 'Expected dummy_behind_back decoy window in Phase 3');
  assert.ok(
    Math.abs(decoy.hesitationEndSec - decoy.hesitationStartSec - DEFENDER_DECOY_HESITATION_SEC) < 0.01,
    'Hesitation window must be exactly 0.25s',
  );

  // Confirm pass curve bends BEHIND the decoy runner
  const dummyPass = timeline.ballEvents.find((e) => e.passRelation === 'behind_decoy');
  assert.ok(dummyPass?.bezier, 'Expected ball flight marked behind_decoy');
  assert.ok(
    dummyPass.bezier.p1.x < decoy.decoyPos.x && dummyPass.bezier.p2.x < decoy.decoyPos.x,
    'Dummy pass Bezier must curve BEHIND decoy X coordinate',
  );

  // Confirm at least one defender visibly enters isHesitating during window
  const midHes = (decoy.hesitationStartSec + decoy.hesitationEndSec) * 0.5;
  const hesFrame = evaluateDroneTimelineAtTime(timeline, midHes, { defenceMode: 'drift' });
  assert.ok(
    hesFrame.defenders.some((d) => d.isHesitating),
    'At least one drift defender must visibly hesitate on wing dummy line',
  );

  // Confirm #15 hits high pace on blindside touchline
  const lateFrame = evaluateDroneTimelineAtTime(timeline, decoy.catchSec + 0.45);
  const p15 = lateFrame.players.find((p) => p.jersey === 15)!;
  assert.ok(p15.speedMps > 5.0, `Expected #15 at high pace wide, got ${p15.speedMps.toFixed(2)} m/s`);
});

test('playEngine Check 4: zero players stand completely frozen at any point during live play', () => {
  const parsed = parseRugbyVoicePlay(THREE_PHASE_SCRIPT);
  const startStep = makeLeftScrumStartStep();
  const timeline = buildDronePlayTimeline(parsed, startStep, {
    ruckTempo: 'quick',
    defenceMode: 'drift',
  });

  // Sample across live play windows excluding only final 0.1s endpoint
  const sampleCount = 12;
  for (let i = 1; i < sampleCount; i++) {
    const t = (timeline.totalDurationSec * i) / sampleCount;
    const frame = evaluateDroneTimelineAtTime(timeline, t);
    for (const p of frame.players) {
      assert.ok(
        p.speedMps > 0.2,
        `Player #${p.jersey} appears frozen (${p.speedMps.toFixed(3)} m/s) at t=${t.toFixed(2)}s`,
      );
    }
  }
});

test('playEngine geometry: screen_skip_pass curves IN FRONT OF runner', () => {
  const parsed = parseRugbyVoicePlay(
    'Scrum on the left. 9 plays 10. 10 throws a screen pass past 12 to 15.',
  );
  const startStep = makeLeftScrumStartStep();
  const timeline = buildDronePlayTimeline(parsed, startStep);
  const decoy = timeline.decoyWindows.find((d) => d.kind === 'screen_skip_pass');
  const screenPass = timeline.ballEvents.find((e) => e.passRelation === 'in_front_of_runner');
  assert.ok(decoy && screenPass?.bezier, 'Expected screen_skip_pass decoy & ball curve');
  assert.ok(
    screenPass.bezier.p1.x > decoy.decoyPos.x && screenPass.bezier.p2.x > decoy.decoyPos.x,
    'Screen pass Bezier must curve IN FRONT OF runner X coordinate',
  );
});
