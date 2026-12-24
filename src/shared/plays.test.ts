import test from 'node:test';
import assert from 'node:assert/strict';
import { generateFormationPositions } from './formations';
import {
  BUILTIN_PLAYS,
  enforceNoForwardPass,
  enforceTenMeterCarryGain,
  evaluatePlayAtTime,
  getTotalPlayDuration,
  interpolatePlayerPosition,
  mergePlaybooks,
  remapPlayToAnchor,
  sanitizeTacticalPlay,
  TEN_METERS_X,
} from './plays';
import { PITCH_BOUNDS } from './types';

test('built-in playbook contains scrum, lineout, kickoff, and dropout set pieces', () => {
  assert.ok(BUILTIN_PLAYS.length >= 8);
  const categories = new Set(BUILTIN_PLAYS.map((p) => p.category));
  assert.ok(categories.has('scrum'));
  assert.ok(categories.has('lineout'));
  assert.ok(categories.has('kickoff'));
  assert.ok(categories.has('dropout_22'));
});

test('Back Lineout 2-7-9-6 Wrap transfers ball cleanly across every beat', () => {
  const play = BUILTIN_PLAYS.find((p) => p.id === 'builtin-lineout-2-7-9-6-wrap');
  assert.ok(play, 'Expected featured lineout wrap play');
  const total = getTotalPlayDuration(play.steps);
  assert.ok(total > 4.5, 'Multi-step play should run > 4.5s');

  // Start: #2 holds the ball on the touchline
  const start = evaluatePlayAtTime(play.steps, 0);
  assert.equal(start.ball.carrierId, 'home-2');

  // Mid Step 1 throw: ball is airborne and uncarried
  const midThrow = evaluatePlayAtTime(play.steps, 0.55);
  assert.ok(midThrow.ball.z > 0.2, 'Ball should arc upward during lineout throw');
  assert.equal(midThrow.ball.carrierId, null);

  // End of Step 1: #7 catches the throw
  const endStep1 = evaluatePlayAtTime(play.steps, 1.1);
  assert.equal(endStep1.ball.carrierId, 'home-7');

  // End of Step 2: #9 receives from #7
  const endStep2 = evaluatePlayAtTime(play.steps, 2.0);
  assert.equal(endStep2.ball.carrierId, 'home-9');

  // Mid Step 4 ruck recycle: ball sits on ground before #9 gathers
  const earlyRuck = evaluatePlayAtTime(play.steps, 3.45);
  assert.equal(earlyRuck.ball.carrierId, null);

  // End of final step: #5 receives around the corner
  const finish = evaluatePlayAtTime(play.steps, total);
  assert.equal(finish.ball.carrierId, 'home-5');
});

test('remapPlayToAnchor mirrors lineout left to right touchline and clamps to pitch bounds', () => {
  const play = BUILTIN_PLAYS.find((p) => p.id === 'builtin-lineout-2-7-9-6-wrap')!;
  const origHooker = play.steps[0].players.find((p) => p.id === 'home-2')!;
  assert.ok(origHooker.y < 0.2, 'Original left lineout hooker starts near top touchline');

  const remapped = remapPlayToAnchor(play, {
    formation: 'lineout_right',
    zone: 'opp10',
    lineoutSize: 5,
  });
  const newHooker = remapped.steps[0].players.find((p) => p.id === 'home-2')!;
  assert.ok(newHooker.y > 0.8, 'Flipped right lineout hooker must move near bottom touchline');

  for (const step of remapped.steps) {
    for (const p of step.players) {
      assert.ok(p.x >= PITCH_BOUNDS.MIN_X && p.x <= PITCH_BOUNDS.MAX_X);
      assert.ok(p.y >= PITCH_BOUNDS.MIN_Y && p.y <= PITCH_BOUNDS.MAX_Y);
    }
  }
});

test('remapPlayToAnchor can strip drawings when includeDrawings is false', () => {
  const play = BUILTIN_PLAYS[0];
  const noDraw = remapPlayToAnchor(play, null, false);
  for (const step of noDraw.steps) {
    assert.equal(step.drawings.length, 0);
  }
});

test('mergePlaybooks merges custom plays deterministically by newest updatedAt', () => {
  const base = sanitizeTacticalPlay({
    ...BUILTIN_PLAYS[1],
    id: 'custom-1',
    source: 'custom',
    name: 'Old Name',
    updatedAt: '2026-01-01T10:00:00.000Z',
  })!;
  const newerCloud = sanitizeTacticalPlay({
    ...base,
    name: 'New Cloud Name',
    updatedAt: '2026-01-02T10:00:00.000Z',
  })!;
  const cloudOnly = sanitizeTacticalPlay({
    ...BUILTIN_PLAYS[2],
    id: 'custom-2',
    source: 'custom',
    name: 'Drive Only',
    updatedAt: '2026-01-03T10:00:00.000Z',
  })!;

  const merged = mergePlaybooks([base], [newerCloud, cloudOnly]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'custom-2');
  assert.equal(merged.find((p) => p.id === 'custom-1')?.name, 'New Cloud Name');
});

test('custom lineout order places chosen forwards front-to-back with 15 attacking players only', () => {
  const order = [6, 4, 8, 5, 1];
  const gen = generateFormationPositions({
    twoTeams: false,
    playersPerTeam: 15,
    formation: 'lineout_left',
    zone: 'opp22',
    lineoutSize: 5,
    customLineoutNumbers: order,
  });

  assert.equal(gen.players.length, 15, 'Play designer canvas must have exactly 15 home players');
  assert.ok(gen.players.every((p) => p.team === 'home'), 'No defensive team allowed in designer');

  const ys = order.map((num) => gen.players.find((p) => p.jersey === num)!.y);
  for (let i = 0; i < ys.length - 1; i++) {
    assert.ok(ys[i] < ys[i + 1], `Front jumper #${order[i]} must stand closer to touchline than #${order[i + 1]}`);
  }
});

test('open_play formation anchors #9 and breakdown pod cleanly at selected channel', () => {
  const left = generateFormationPositions({
    twoTeams: false,
    playersPerTeam: 15,
    formation: 'open_play_left',
    zone: 'opp10',
    lineoutSize: 5,
  });
  const right = generateFormationPositions({
    twoTeams: false,
    playersPerTeam: 15,
    formation: 'open_play_right',
    zone: 'opp10',
    lineoutSize: 5,
  });
  assert.ok(left.ballY < 0.35, 'Open play left should anchor near top 15m tram');
  assert.ok(right.ballY > 0.65, 'Open play right should anchor near bottom 15m tram');
  assert.equal(left.ballCarrierId, 'home-9');
});

test('enforceNoForwardPass clamps forward pass receiver level/behind passer', () => {
  const prevPlayers = [
    { id: 'home-9', team: 'home' as const, jersey: 9, x: 0.50, y: 0.40 },
    { id: 'home-10', team: 'home' as const, jersey: 10, x: 0.46, y: 0.55 },
  ];
  const nextPlayers = [
    { id: 'home-9', team: 'home' as const, jersey: 9, x: 0.50, y: 0.40 },
    // Illegal forward pass receiver at x=0.58 (> 0.50)
    { id: 'home-10', team: 'home' as const, jersey: 10, x: 0.58, y: 0.55 },
  ];
  const res = enforceNoForwardPass({
    prevPlayers,
    nextPlayers,
    ballTransfer: { kind: 'pass', fromPlayerId: 'home-9', toPlayerId: 'home-10', peakZ: 0.22 },
    ball: { x: 0.595, y: 0.557, carrierId: 'home-10' },
  });
  const corrected10 = res.players.find((p) => p.id === 'home-10')!;
  assert.ok(corrected10.x <= 0.50, 'Receiver must be moved flat or behind passer');
  assert.ok(res.correctionNote !== null, 'Should return correction explanation');

  // Kicks are exempt from forward pass rule
  const kickRes = enforceNoForwardPass({
    prevPlayers,
    nextPlayers,
    ballTransfer: { kind: 'kick', fromPlayerId: 'home-9', toPlayerId: 'home-10', peakZ: 0.92 },
    ball: { x: 0.595, y: 0.557, carrierId: 'home-10' },
  });
  assert.equal(kickRes.players.find((p) => p.id === 'home-10')!.x, 0.58);
  assert.equal(kickRes.correctionNote, null);
});

test('enforceTenMeterCarryGain advances carries off #9/#10 by +10m and shifts unlocked cleaners', () => {
  const prevPlayers = [
    { id: 'home-9', team: 'home' as const, jersey: 9, x: 0.48, y: 0.30 },
    { id: 'home-6', team: 'home' as const, jersey: 6, x: 0.46, y: 0.36 },
    { id: 'home-7', team: 'home' as const, jersey: 7, x: 0.48, y: 0.38 },
    { id: 'home-12', team: 'home' as const, jersey: 12, x: 0.48, y: 0.34 },
  ];
  // AI only carried #6 forward by ~2m (0.46 -> 0.48)
  const nextPlayers = [
    { id: 'home-9', team: 'home' as const, jersey: 9, x: 0.47, y: 0.34 },
    { id: 'home-6', team: 'home' as const, jersey: 6, x: 0.48, y: 0.36 },
    { id: 'home-7', team: 'home' as const, jersey: 7, x: 0.49, y: 0.38 },
    { id: 'home-12', team: 'home' as const, jersey: 12, x: 0.48, y: 0.34 },
  ];

  const res = enforceTenMeterCarryGain({
    prevPlayers,
    nextPlayers,
    ballTransfer: { kind: 'carry', fromPlayerId: 'home-6', toPlayerId: 'home-6', peakZ: 0 },
    ball: { x: 0.48, y: 0.36, carrierId: null },
    receivedFromJersey: 9,
    ballOnGround: true,
    lockedPlayerIds: new Set(['home-12']),
  });

  const c6 = res.players.find((p) => p.id === 'home-6')!;
  const c7 = res.players.find((p) => p.id === 'home-7')!;
  const c12 = res.players.find((p) => p.id === 'home-12')!;
  assert.ok(Math.abs(c6.x - (0.46 + TEN_METERS_X)) < 0.001, 'Carry off #9 must gain +10m (0.08 X)');
  assert.ok(Math.abs(c7.x - 0.55) < 0.001, 'Unlocked tight cleaner #7 should advance with #6');
  assert.equal(c12.x, 0.48, 'Static-locked cleaner #12 must remain unchanged');
  assert.ok(Math.abs(res.ball.x - (0.46 + TEN_METERS_X)) < 0.001, 'Ground ruck ball must shift with #6');
  assert.ok(res.correctionNote?.includes('+10m'));
});

test('enforceTenMeterCarryGain caps at try line, keeps larger breaks, and ignores non-9/10 sources', () => {
  // Near try line: 0.86 + 0.08 = 0.94 -> capped at TRY_RIGHT (0.90)
  const nearPrev = [{ id: 'home-13', team: 'home' as const, jersey: 13, x: 0.86, y: 0.55 }];
  const nearNext = [{ id: 'home-13', team: 'home' as const, jersey: 13, x: 0.87, y: 0.55 }];
  const capped = enforceTenMeterCarryGain({
    prevPlayers: nearPrev,
    nextPlayers: nearNext,
    ballTransfer: { kind: 'carry', fromPlayerId: 'home-13', toPlayerId: 'home-13', peakZ: 0 },
    ball: { x: 0.885, y: 0.557, carrierId: 'home-13' },
    receivedFromJersey: 10,
  });
  assert.equal(capped.players[0].x, PITCH_BOUNDS.TRY_RIGHT);
  assert.ok(capped.correctionNote?.includes('try line'));

  // Already >10m break (0.40 -> 0.55) should remain untouched
  const breakRes = enforceTenMeterCarryGain({
    prevPlayers: [{ id: 'home-8', team: 'home' as const, jersey: 8, x: 0.40, y: 0.50 }],
    nextPlayers: [{ id: 'home-8', team: 'home' as const, jersey: 8, x: 0.55, y: 0.50 }],
    ballTransfer: { kind: 'carry', fromPlayerId: 'home-8', toPlayerId: 'home-8', peakZ: 0 },
    ball: { x: 0.565, y: 0.507, carrierId: 'home-8' },
    receivedFromJersey: 10,
  });
  assert.equal(breakRes.players[0].x, 0.55);
  assert.equal(breakRes.correctionNote, null);

  // Carry off a pass from #12 (not #9 or #10) is ignored
  const otherSrc = enforceTenMeterCarryGain({
    prevPlayers: [{ id: 'home-13', team: 'home' as const, jersey: 13, x: 0.40, y: 0.50 }],
    nextPlayers: [{ id: 'home-13', team: 'home' as const, jersey: 13, x: 0.42, y: 0.50 }],
    ballTransfer: { kind: 'carry', fromPlayerId: 'home-13', toPlayerId: 'home-13', peakZ: 0 },
    ball: { x: 0.435, y: 0.507, carrierId: 'home-13' },
    receivedFromJersey: 12,
  });
  assert.equal(otherSrc.players[0].x, 0.42);
  assert.equal(otherSrc.correctionNote, null);
});

test('interpolatePlayerPosition curves around the corner then runs straight onto the catch', () => {
  const start = { id: 'home-5', team: 'home' as const, jersey: 5, x: 0.74, y: 0.30 };
  const end = {
    id: 'home-5',
    team: 'home' as const,
    jersey: 5,
    x: 0.69,
    y: 0.56,
    pathStyle: 'corner' as const,
  };

  const p0 = interpolatePlayerPosition(start, end, 0);
  const pArc = interpolatePlayerPosition(start, end, 0.4);
  const pLate1 = interpolatePlayerPosition(start, end, 0.85);
  const pLate2 = interpolatePlayerPosition(start, end, 0.95);
  const p1 = interpolatePlayerPosition(start, end, 1);

  assert.ok(Math.abs(p0.x - start.x) < 1e-6 && Math.abs(p0.y - start.y) < 1e-6);
  assert.ok(Math.abs(p1.x - end.x) < 1e-6 && Math.abs(p1.y - end.y) < 1e-6);
  // Arc drops deeper behind the corner line before squaring up
  assert.ok(pArc.x < Math.min(start.x, end.x), `Expected arc x ${pArc.x} deeper than ${end.x}`);
  assert.ok(pArc.y > start.y && pArc.y < end.y);
  // Straight catch run: flat Y and advancing strictly +X
  assert.ok(Math.abs(pLate1.y - end.y) < 1e-6, 'Late catch run must be straight on target Y');
  assert.ok(Math.abs(pLate2.y - end.y) < 1e-6, 'Final catch run must be straight on target Y');
  assert.ok(pLate1.x < pLate2.x && pLate2.x < end.x, 'Straight run must accelerate forward (+X)');

  // Away team mirrors cleanly (bows +X deeper, finishes straight -X)
  const awayStart = { id: 'away-5', team: 'away' as const, jersey: 5, x: 0.26, y: 0.30 };
  const awayEnd = {
    id: 'away-5',
    team: 'away' as const,
    jersey: 5,
    x: 0.31,
    y: 0.56,
    pathStyle: 'corner' as const,
  };
  const awayArc = interpolatePlayerPosition(awayStart, awayEnd, 0.4);
  const awayLate = interpolatePlayerPosition(awayStart, awayEnd, 0.9);
  assert.ok(awayArc.x > Math.max(awayStart.x, awayEnd.x));
  assert.ok(Math.abs(awayLate.y - awayEnd.y) < 1e-6);
  assert.ok(awayLate.x > awayEnd.x);
});

test('sanitizeTacticalPlay and built-in lineout wrap preserve corner pathStyle only on wrap step', () => {
  const wrapPlay = BUILTIN_PLAYS.find((p) => p.id === 'builtin-lineout-2-7-9-6-wrap')!;
  const step3 = wrapPlay.steps[3];
  const step4 = wrapPlay.steps[4];
  assert.equal(step3.players.find((p) => p.id === 'home-5')?.pathStyle, 'corner');
  assert.equal(step3.players.find((p) => p.id === 'home-7')?.pathStyle, 'corner');
  assert.equal(step3.players.find((p) => p.id === 'home-4')?.pathStyle, 'corner');
  assert.equal(step4.players.find((p) => p.id === 'home-5')?.pathStyle, undefined);

  const sanitized = sanitizeTacticalPlay(wrapPlay)!;
  assert.equal(sanitized.steps[3].players.find((p) => p.id === 'home-5')?.pathStyle, 'corner');
});

test('all scrum formations and built-in scrum plays start with the ball on #9', () => {
  for (const formation of ['scrum_left', 'scrum_center', 'scrum_right'] as const) {
    const gen = generateFormationPositions({
      twoTeams: true,
      playersPerTeam: 15,
      formation,
      zone: 'halfway',
      lineoutSize: 5,
    });
    assert.equal(gen.ballCarrierId, 'home-9', `${formation} must start with ball on #9`);
    const p9 = gen.players.find((p) => p.id === 'home-9')!;
    assert.ok(Math.hypot(gen.ballX - p9.x, gen.ballY - p9.y) < 0.03);
  }

  const scrumPlays = BUILTIN_PLAYS.filter((p) => p.category === 'scrum');
  assert.ok(scrumPlays.length >= 3);
  for (const play of scrumPlays) {
    assert.equal(
      play.steps[0].ball.carrierId,
      'home-9',
      `${play.name} must start with ball on #9`,
    );
  }
});
