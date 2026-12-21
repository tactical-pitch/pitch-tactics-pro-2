import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_PLAYS,
  evaluatePlayAtTime,
  getTotalPlayDuration,
  mergePlaybooks,
  remapPlayToAnchor,
  sanitizeTacticalPlay,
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
