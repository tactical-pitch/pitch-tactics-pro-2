import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DESIGNER_MEMORY_BANK,
  PITCH_LINES,
  findPitchLineByText,
  getPitchLocationContext,
  metersFromOwnGoalToNormX,
  resolveLineX,
} from './pitchMemoryBank';
import { parseRugbyVoicePlay } from './rugbyVoiceParser';
import { PITCH_BOUNDS } from './types';

test('pitchMemoryBank stores every longitudinal line in order from own dead-ball to opp dead-ball', () => {
  const ids = PITCH_LINES.map((l) => l.id);
  assert.deepEqual(ids, [
    'own_dead_ball',
    'own_goal',
    'own_5m',
    'own_22m',
    'own_10m',
    'halfway',
    'opp_10m',
    'opp_22m',
    'opp_5m',
    'opp_goal',
    'opp_dead_ball',
  ]);
  for (let i = 1; i < PITCH_LINES.length; i++) {
    assert.ok(PITCH_LINES[i].normX > PITCH_LINES[i - 1].normX);
    assert.ok(PITCH_LINES[i].metersFromOwnGoal > PITCH_LINES[i - 1].metersFromOwnGoal);
  }
  assert.equal(resolveLineX('own_goal'), PITCH_BOUNDS.TRY_LEFT);
  assert.equal(resolveLineX('own_5m'), PITCH_BOUNDS.FIVE_M_LEFT);
  assert.equal(resolveLineX('own_22m'), PITCH_BOUNDS.TWENTY_TWO_LEFT);
  assert.equal(resolveLineX('own_10m'), PITCH_BOUNDS.TEN_M_LEFT);
  assert.equal(resolveLineX('halfway'), PITCH_BOUNDS.HALFWAY);
  assert.equal(resolveLineX('opp_10m'), PITCH_BOUNDS.TEN_M_RIGHT);
  assert.equal(resolveLineX('opp_22m'), PITCH_BOUNDS.TWENTY_TWO_RIGHT);
  assert.equal(resolveLineX('opp_5m'), PITCH_BOUNDS.FIVE_M_RIGHT);
  assert.equal(resolveLineX('opp_goal'), PITCH_BOUNDS.TRY_RIGHT);
  assert.equal(DESIGNER_MEMORY_BANK.knowledge.scrumStartsWithJersey, 9);
  assert.equal(DESIGNER_MEMORY_BANK.lateralLines.length, 7);
});

test('findPitchLineByText accurately maps spoken coach phrases to exact pitch lines', () => {
  assert.equal(findPitchLineByText('scrum on our own goal line')?.id, 'own_goal');
  assert.equal(findPitchLineByText('clear from own 5m line')?.id, 'own_5m');
  assert.equal(findPitchLineByText('exit from own twenty-two')?.id, 'own_22m');
  assert.equal(findPitchLineByText('kickoff lands on own 10m line')?.id, 'own_10m');
  assert.equal(findPitchLineByText('set piece on halfway')?.id, 'halfway');
  assert.equal(findPitchLineByText('ruck on opp 10m line')?.id, 'opp_10m');
  assert.equal(findPitchLineByText("phase inside opponent's 22")?.id, 'opp_22m');
  assert.equal(findPitchLineByText("scrum on opponent's 5m line")?.id, 'opp_5m');
  assert.equal(findPitchLineByText("scores over opponent's goal line")?.id, 'opp_goal');
  assert.equal(findPitchLineByText('kicked over the own dead ball line')?.id, 'own_dead_ball');
});

test('getPitchLocationContext resolves nearest line, zone, meters, channel, and blindside', () => {
  const onOwn22 = getPitchLocationContext(PITCH_BOUNDS.TWENTY_TWO_LEFT, PITCH_BOUNDS.TRAM_TOP_15);
  assert.equal(onOwn22.nearestLine.id, 'own_22m');
  assert.equal(onOwn22.isOnLine, true);
  assert.equal(onOwn22.metersFromOwnGoal, 22);
  assert.equal(onOwn22.metersToOppGoal, 78);
  assert.equal(onOwn22.blindside, 'left');
  assert.equal(onOwn22.openside, 'right');

  const strikeZone = getPitchLocationContext(metersFromOwnGoalToNormX(85), 0.8);
  assert.equal(strikeZone.currentZone.id, 'opp_22_to_5m');
  assert.equal(strikeZone.metersFromOwnGoal, 85);
  assert.equal(strikeZone.metersToOppGoal, 15);
  assert.equal(strikeZone.lateralChannel, 'Right 5–15m');
  assert.equal(strikeZone.blindside, 'right');
});

test('rugbyVoiceParser uses memory bank to anchor spoken lines into RuckAnchor.lineId', () => {
  const parsed = parseRugbyVoicePlay(
    "Scrum on the left on own 22. 9 plays 10. 10 hits 12, setting up a ruck on opponent's 5m line.",
  );
  assert.equal(parsed.phases[0].startRuck.lineId, 'own_22m');
  assert.equal(parsed.phases[0].startRuck.pitchX, PITCH_BOUNDS.TWENTY_TWO_LEFT);
  assert.equal(parsed.phases[0].endRuck.lineId, 'opp_5m');
  assert.equal(parsed.phases[0].endRuck.pitchX, PITCH_BOUNDS.FIVE_M_RIGHT);
});
