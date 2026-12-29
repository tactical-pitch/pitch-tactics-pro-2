/**
 * pitchMemoryBank.ts
 * Canonical World Rugby Pitch Lines & Tactical Knowledge Memory Bank
 * for the Play Designer Tool (100% local, deterministic, zero paid AI APIs).
 *
 * Horizontal pitch coordinates match PITCH_BOUNDS in types.ts:
 *   x (length): TRY_LEFT (0.10 = Own Goal Line / 0m) -> TRY_RIGHT (0.90 = Opp Goal Line / 100m)
 *   y (width):  TOUCH_TOP (0.05 = Left Touchline / 0m) -> TOUCH_BOTTOM (0.95 = Right Touchline / 70m)
 */

import { PITCH_BOUNDS, type FieldZone } from './types';

export type PitchLineId =
  | 'own_dead_ball'
  | 'own_goal'
  | 'own_5m'
  | 'own_22m'
  | 'own_10m'
  | 'halfway'
  | 'opp_10m'
  | 'opp_22m'
  | 'opp_5m'
  | 'opp_goal'
  | 'opp_dead_ball';

export type LateralLineId =
  | 'touch_left'
  | 'tram_left_5m'
  | 'tram_left_15m'
  | 'center_axis'
  | 'tram_right_15m'
  | 'tram_right_5m'
  | 'touch_right';

export type PitchZoneId =
  | 'own_in_goal'
  | 'own_0_to_5m'
  | 'own_5_to_22m'
  | 'own_22_to_10m'
  | 'own_10m_to_halfway'
  | 'halfway_to_opp_10m'
  | 'opp_10_to_22m'
  | 'opp_22_to_5m'
  | 'opp_5_to_goal'
  | 'opp_in_goal';

export interface PitchLineEntry {
  id: PitchLineId;
  label: string;
  shortLabel: string;
  normX: number;
  metersFromOwnGoal: number;
  metersToOppGoal: number;
  fieldZone?: FieldZone;
  aliases: string[];
  tacticalMeaning: string;
}

export interface LateralLineEntry {
  id: LateralLineId;
  label: string;
  shortLabel: string;
  normY: number;
  metersFromLeftTouch: number;
  tacticalMeaning: string;
}

export interface PitchZoneEntry {
  id: PitchZoneId;
  label: string;
  shortLabel: string;
  startLineId: PitchLineId;
  endLineId: PitchLineId;
  minNormX: number;
  maxNormX: number;
  minMeters: number;
  maxMeters: number;
  tacticalContext: string;
}

export interface PitchLocationContext {
  normX: number;
  normY: number;
  metersFromOwnGoal: number;
  metersToOppGoal: number;
  metersFromLeftTouch: number;
  nearestLine: PitchLineEntry;
  distanceToNearestLineM: number;
  isOnLine: boolean;
  currentZone: PitchZoneEntry;
  nearestLateralLine: LateralLineEntry;
  lateralChannel: 'Left 5m' | 'Left 5–15m' | 'Midfield' | 'Right 5–15m' | 'Right 5m';
  blindside: 'left' | 'right';
  openside: 'left' | 'right';
  summary: string;
}

export const PITCH_LENGTH_M = 100;
export const PITCH_WIDTH_M = 70;
export const NORM_PER_METER_LEN =
  (PITCH_BOUNDS.TRY_RIGHT - PITCH_BOUNDS.TRY_LEFT) / PITCH_LENGTH_M; // 0.008
export const NORM_PER_METER_WID =
  (PITCH_BOUNDS.TOUCH_BOTTOM - PITCH_BOUNDS.TOUCH_TOP) / PITCH_WIDTH_M; // ~0.012857

/**
 * Every longitudinal pitch line ordered from Own Dead-Ball / Own Goal Line
 * through Halfway up to Opponent's Goal Line / Dead-Ball Line.
 */
export const PITCH_LINES: readonly PitchLineEntry[] = [
  {
    id: 'own_dead_ball',
    label: 'Own Dead-Ball Line',
    shortLabel: 'Own DB',
    normX: PITCH_BOUNDS.DEAD_BALL_LEFT,
    metersFromOwnGoal: -8.75,
    metersToOppGoal: 108.75,
    aliases: ['own dead ball', 'own dead-ball', 'our dead ball', 'dead ball behind us'],
    tacticalMeaning: 'Back boundary of own in-goal area. Grounding/kick past results in 22m drop-out or scrum.',
  },
  {
    id: 'own_goal',
    label: 'Own Goal Line',
    shortLabel: 'Own Try',
    normX: PITCH_BOUNDS.TRY_LEFT,
    metersFromOwnGoal: 0,
    metersToOppGoal: 100,
    aliases: ['own goal line', 'own try line', 'our goal line', 'our try line', 'own line', 'goalline dropout'],
    tacticalMeaning: 'Defensive try line (0m). Goal-line drop-out restarts from here when attacker held up or grounded from kick.',
  },
  {
    id: 'own_5m',
    label: 'Own 5m Line',
    shortLabel: 'Own 5m',
    normX: PITCH_BOUNDS.FIVE_M_LEFT,
    metersFromOwnGoal: 5,
    metersToOppGoal: 95,
    fieldZone: 'own5',
    aliases: ['own 5', 'own 5m', 'own five', 'our 5', 'our 5m', 'own five metre', 'own five meter'],
    tacticalMeaning: 'Defending 5m line. Scrums and lineouts inside 5m are pulled out to this line.',
  },
  {
    id: 'own_22m',
    label: 'Own 22m Line',
    shortLabel: 'Own 22m',
    normX: PITCH_BOUNDS.TWENTY_TWO_LEFT,
    metersFromOwnGoal: 22,
    metersToOppGoal: 78,
    fieldZone: 'own22',
    aliases: ['own 22', 'own 22m', 'own twenty two', 'own twenty-two', 'our 22', 'our 22m'],
    tacticalMeaning: 'Exit & 22m drop-out line. Direct kicks to touch inside own 22 gain ground (unless carried back inside).',
  },
  {
    id: 'own_10m',
    label: 'Own 10m Line',
    shortLabel: 'Own 10m',
    normX: PITCH_BOUNDS.TEN_M_LEFT,
    metersFromOwnGoal: 40,
    metersToOppGoal: 60,
    fieldZone: 'own10',
    aliases: ['own 10', 'own 10m', 'own ten', 'our 10', 'our 10m', 'own ten metre', 'own ten meter'],
    tacticalMeaning: 'Receiving team kickoff target line (40m from own try line).',
  },
  {
    id: 'halfway',
    label: 'Halfway Line',
    shortLabel: 'Halfway',
    normX: PITCH_BOUNDS.HALFWAY,
    metersFromOwnGoal: 50,
    metersToOppGoal: 50,
    fieldZone: 'halfway',
    aliases: ['halfway', 'half-way', 'half way', '50', '50m', 'centre line', 'center line', 'midfield line'],
    tacticalMeaning: 'Exact midpoint (50m). Kickoffs and restarts launch from center spot.',
  },
  {
    id: 'opp_10m',
    label: "Opponent's 10m Line",
    shortLabel: 'Opp 10m',
    normX: PITCH_BOUNDS.TEN_M_RIGHT,
    metersFromOwnGoal: 60,
    metersToOppGoal: 40,
    fieldZone: 'opp10',
    aliases: ['opp 10', 'opp 10m', 'opponent 10', "opponent's 10", 'their 10', 'their 10m', 'attacking 10'],
    tacticalMeaning: 'Kickoff minimum distance line (10m beyond halfway into opponent half).',
  },
  {
    id: 'opp_22m',
    label: "Opponent's 22m Line",
    shortLabel: 'Opp 22m',
    normX: PITCH_BOUNDS.TWENTY_TWO_RIGHT,
    metersFromOwnGoal: 78,
    metersToOppGoal: 22,
    fieldZone: 'opp22',
    aliases: ['opp 22', 'opp 22m', 'opponent 22', "opponent's 22", 'their 22', 'their 22m', 'attacking 22', 'red zone 22'],
    tacticalMeaning: 'Attacking 22m entry line. Kicks from behind own 50m bouncing into touch here win a 50:22 lineout.',
  },
  {
    id: 'opp_5m',
    label: "Opponent's 5m Line",
    shortLabel: 'Opp 5m',
    normX: PITCH_BOUNDS.FIVE_M_RIGHT,
    metersFromOwnGoal: 95,
    metersToOppGoal: 5,
    fieldZone: 'opp5',
    aliases: ['opp 5', 'opp 5m', 'opponent 5', "opponent's 5", 'their 5', 'their 5m', 'attacking 5'],
    tacticalMeaning: 'Primary strike/maul line (5m out). No scrum or lineout is set closer than 5m to the try line.',
  },
  {
    id: 'opp_goal',
    label: "Opponent's Goal Line",
    shortLabel: 'Opp Try',
    normX: PITCH_BOUNDS.TRY_RIGHT,
    metersFromOwnGoal: 100,
    metersToOppGoal: 0,
    aliases: ['opp goal line', 'opp try line', 'opponent goal line', "opponent's goal line", 'opponent try line', "opponent's try line", 'their try line', 'their goal line', 'try line', 'goal line', 'over the line'],
    tacticalMeaning: 'Scoring try line (100m). Ball grounded on or beyond this line scores a try.',
  },
  {
    id: 'opp_dead_ball',
    label: "Opponent's Dead-Ball Line",
    shortLabel: 'Opp DB',
    normX: PITCH_BOUNDS.DEAD_BALL_RIGHT,
    metersFromOwnGoal: 108.75,
    metersToOppGoal: -8.75,
    aliases: ['opp dead ball', 'opp dead-ball', 'opponent dead ball', "opponent's dead ball", 'their dead ball'],
    tacticalMeaning: 'Far back boundary beyond opponent in-goal area.',
  },
] as const;

export const LATERAL_LINES: readonly LateralLineEntry[] = [
  {
    id: 'touch_left',
    label: 'Left Touchline',
    shortLabel: 'L Touch',
    normY: PITCH_BOUNDS.TOUCH_TOP,
    metersFromLeftTouch: 0,
    tacticalMeaning: 'Left side out-of-bounds boundary (0m).',
  },
  {
    id: 'tram_left_5m',
    label: 'Left 5m Tramline',
    shortLabel: 'L 5m',
    normY: PITCH_BOUNDS.TRAM_TOP_5,
    metersFromLeftTouch: 5,
    tacticalMeaning: 'Minimum front mark for left-hand lineouts & outside edge channel.',
  },
  {
    id: 'tram_left_15m',
    label: 'Left 15m Tramline',
    shortLabel: 'L 15m',
    normY: PITCH_BOUNDS.TRAM_TOP_15,
    metersFromLeftTouch: 15,
    tacticalMeaning: 'Standard back mark for left-hand lineouts & left scrum channel anchor.',
  },
  {
    id: 'center_axis',
    label: 'Center Axis (Posts)',
    shortLabel: 'Center',
    normY: 0.5,
    metersFromLeftTouch: 35,
    tacticalMeaning: 'Center of goalposts and midfield scrum channel (35m).',
  },
  {
    id: 'tram_right_15m',
    label: 'Right 15m Tramline',
    shortLabel: 'R 15m',
    normY: PITCH_BOUNDS.TRAM_BOTTOM_15,
    metersFromLeftTouch: 55,
    tacticalMeaning: 'Standard back mark for right-hand lineouts & right scrum channel anchor.',
  },
  {
    id: 'tram_right_5m',
    label: 'Right 5m Tramline',
    shortLabel: 'R 5m',
    normY: PITCH_BOUNDS.TRAM_BOTTOM_5,
    metersFromLeftTouch: 65,
    tacticalMeaning: 'Minimum front mark for right-hand lineouts & outside edge channel.',
  },
  {
    id: 'touch_right',
    label: 'Right Touchline',
    shortLabel: 'R Touch',
    normY: PITCH_BOUNDS.TOUCH_BOTTOM,
    metersFromLeftTouch: 70,
    tacticalMeaning: 'Right side out-of-bounds boundary (70m).',
  },
] as const;

export const PITCH_ZONES: readonly PitchZoneEntry[] = [
  {
    id: 'own_in_goal',
    label: 'Own In-Goal',
    shortLabel: 'Own In-Goal',
    startLineId: 'own_dead_ball',
    endLineId: 'own_goal',
    minNormX: PITCH_BOUNDS.DEAD_BALL_LEFT,
    maxNormX: PITCH_BOUNDS.TRY_LEFT,
    minMeters: -8.75,
    maxMeters: 0,
    tacticalContext: 'Goal-line defence & grounding zone.',
  },
  {
    id: 'own_0_to_5m',
    label: 'Own Goal–5m Zone',
    shortLabel: 'Own 0–5m',
    startLineId: 'own_goal',
    endLineId: 'own_5m',
    minNormX: PITCH_BOUNDS.TRY_LEFT,
    maxNormX: PITCH_BOUNDS.FIVE_M_LEFT,
    minMeters: 0,
    maxMeters: 5,
    tacticalContext: 'Extreme exit danger zone — quick clear or hard pick-and-go.',
  },
  {
    id: 'own_5_to_22m',
    label: 'Own 5m–22m Exit Zone',
    shortLabel: 'Own 5–22m',
    startLineId: 'own_5m',
    endLineId: 'own_22m',
    minNormX: PITCH_BOUNDS.FIVE_M_LEFT,
    maxNormX: PITCH_BOUNDS.TWENTY_TWO_LEFT,
    minMeters: 5,
    maxMeters: 22,
    tacticalContext: 'Direct-to-touch exit kicking zone (box kicks / clearance to touch).',
  },
  {
    id: 'own_22_to_10m',
    label: 'Own 22m–10m Channel',
    shortLabel: 'Own 22–10m',
    startLineId: 'own_22m',
    endLineId: 'own_10m',
    minNormX: PITCH_BOUNDS.TWENTY_TWO_LEFT,
    maxNormX: PITCH_BOUNDS.TEN_M_LEFT,
    minMeters: 22,
    maxMeters: 40,
    tacticalContext: 'Build exit phase or launch counter-attack; kicks must bounce for touch gain.',
  },
  {
    id: 'own_10m_to_halfway',
    label: 'Own 10m–Halfway',
    shortLabel: 'Own 10m–50',
    startLineId: 'own_10m',
    endLineId: 'halfway',
    minNormX: PITCH_BOUNDS.TEN_M_LEFT,
    maxNormX: PITCH_BOUNDS.HALFWAY,
    minMeters: 40,
    maxMeters: 50,
    tacticalContext: 'Strike-launch & 50:22 kicking window inside own half.',
  },
  {
    id: 'halfway_to_opp_10m',
    label: 'Halfway–Opp 10m',
    shortLabel: '50–Opp 10m',
    startLineId: 'halfway',
    endLineId: 'opp_10m',
    minNormX: PITCH_BOUNDS.HALFWAY,
    maxNormX: PITCH_BOUNDS.TEN_M_RIGHT,
    minMeters: 50,
    maxMeters: 60,
    tacticalContext: 'Transition battleground — tempo pods & territorial kicks.',
  },
  {
    id: 'opp_10_to_22m',
    label: 'Opp 10m–22m Build Zone',
    shortLabel: 'Opp 10–22m',
    startLineId: 'opp_10m',
    endLineId: 'opp_22m',
    minNormX: PITCH_BOUNDS.TEN_M_RIGHT,
    maxNormX: PITCH_BOUNDS.TWENTY_TWO_RIGHT,
    minMeters: 60,
    maxMeters: 78,
    tacticalContext: 'Pressure zone — stretch edges to isolate wide mismatches.',
  },
  {
    id: 'opp_22_to_5m',
    label: 'Opp 22m–5m Strike Zone',
    shortLabel: 'Opp 22–5m',
    startLineId: 'opp_22m',
    endLineId: 'opp_5m',
    minNormX: PITCH_BOUNDS.TWENTY_TWO_RIGHT,
    maxNormX: PITCH_BOUNDS.FIVE_M_RIGHT,
    minMeters: 78,
    maxMeters: 95,
    tacticalContext: 'Scoring zone — multi-phase pods, unders/overs, cross-kicks & screens.',
  },
  {
    id: 'opp_5_to_goal',
    label: 'Opp 5m–Goal Line Red Zone',
    shortLabel: 'Opp 5m–Try',
    startLineId: 'opp_5m',
    endLineId: 'opp_goal',
    minNormX: PITCH_BOUNDS.FIVE_M_RIGHT,
    maxNormX: PITCH_BOUNDS.TRY_RIGHT,
    minMeters: 95,
    maxMeters: 100,
    tacticalContext: 'Finish zone — tight carry pods, mauls, short pops & quick blindside strikes.',
  },
  {
    id: 'opp_in_goal',
    label: 'Opponent In-Goal',
    shortLabel: 'Opp In-Goal',
    startLineId: 'opp_goal',
    endLineId: 'opp_dead_ball',
    minNormX: PITCH_BOUNDS.TRY_RIGHT,
    maxNormX: PITCH_BOUNDS.DEAD_BALL_RIGHT,
    minMeters: 100,
    maxMeters: 108.75,
    tacticalContext: 'Try-scoring area (ball grounded here = Try).',
  },
] as const;

export const DESIGNER_APP_KNOWLEDGE = {
  zeroPaidAiApis: true,
  scrumStartsWithJersey: 9,
  noForwardPasses: true,
  blindsideDefinition: 'Always the side with shorter distance to the nearest touchline.',
  preReleaseLeadWindowSec: [0.35, 0.65] as const,
  depthToPaceMeters: [3.0, 5.0] as const,
  decoyHesitationSec: 0.25,
  ruckTempoOptionsSec: { quick: 2.0, normal: 3.0, slow: 4.5 } as const,
  attackStructures: ['1-3-3-1', '2-4-2'] as const,
  defenseSystems: ['HOLD', 'DRIFT', 'BLITZ'] as const,
  positionalSpeedBandsMps: {
    tightFive: '5.2–6.0 (cruise) / 7.2–7.8 (sprint)',
    looseTrio: '6.8–7.6 (cruise) / 8.3–8.7 (sprint)',
    halfbacks: '7.4–8.0 (cruise) / 9.1–9.4 (sprint)',
    centres: '7.8–8.4 (cruise) / 9.3–9.7 (sprint)',
    backThree: '8.4–9.2 (cruise) / 9.9–10.2 (sprint)',
  } as const,
} as const;

/**
 * Full canonical memory bank object exposed to the Play Designer Tool,
 * parsers, and spatial simulation engine.
 */
export const DESIGNER_MEMORY_BANK = {
  pitchDimensions: {
    lengthMeters: PITCH_LENGTH_M,
    widthMeters: PITCH_WIDTH_M,
    normPerMeterX: NORM_PER_METER_LEN,
    normPerMeterY: NORM_PER_METER_WID,
    goalpostNormY: [PITCH_BOUNDS.GOALPOST_TOP_Y, PITCH_BOUNDS.GOALPOST_BOTTOM_Y] as const,
  },
  longitudinalLines: PITCH_LINES,
  lateralLines: LATERAL_LINES,
  zones: PITCH_ZONES,
  knowledge: DESIGNER_APP_KNOWLEDGE,
} as const;

export function getPitchLineById(id: PitchLineId): PitchLineEntry {
  return PITCH_LINES.find((l) => l.id === id) ?? PITCH_LINES[5];
}

export function resolveLineX(id: PitchLineId): number {
  return getPitchLineById(id).normX;
}

export function normXToMetersFromOwnGoal(normX: number): number {
  return (normX - PITCH_BOUNDS.TRY_LEFT) / NORM_PER_METER_LEN;
}

export function metersFromOwnGoalToNormX(meters: number): number {
  return PITCH_BOUNDS.TRY_LEFT + meters * NORM_PER_METER_LEN;
}

export function normYToMetersFromLeftTouch(normY: number): number {
  return (normY - PITCH_BOUNDS.TOUCH_TOP) / NORM_PER_METER_WID;
}

/**
 * Matches plain-language coach/voice references to an exact pitch line
 * (Own Goal Line, Own 5m, Own 22m, Own 10m, Halfway, Opp 10m, Opp 22m, Opp 5m, Opp Goal Line, Dead-Ball).
 */
export function findPitchLineByText(rawText: string): PitchLineEntry | null {
  const text = rawText.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!text) return null;

  const hasOwn = /\b(?:own|our|defensive|defending)\b/.test(text);
  const hasOpp = /\b(?:opp(?:onent'?s?)?|their|attack(?:ing)?|enemy)\b/.test(text);

  if (/\b(?:own|our)\s+dead[\s-]?ball/.test(text)) return getPitchLineById('own_dead_ball');
  if (/\b(?:opp(?:onent'?s?)?|their|attack(?:ing)?)\s+dead[\s-]?ball/.test(text)) {
    return getPitchLineById('opp_dead_ball');
  }
  if (/dead[\s-]?ball/.test(text)) {
    return hasOwn ? getPitchLineById('own_dead_ball') : getPitchLineById('opp_dead_ball');
  }

  if (/\b(?:own|our|defensive|defending)\s+(?:goal\s*line|goalline|try\s*line|tryline|line)\b/.test(text)) {
    return getPitchLineById('own_goal');
  }
  if (/\b(?:opp(?:onent'?s?)?|their|attack(?:ing)?)\s+(?:goal\s*line|goalline|try\s*line|tryline)\b/.test(text)) {
    return getPitchLineById('opp_goal');
  }
  if (/(?:goal\s*line|goalline|try\s*line|tryline|over\s+the\s+line)/.test(text)) {
    return hasOwn ? getPitchLineById('own_goal') : getPitchLineById('opp_goal');
  }

  if (/\b(?:half[\s-]?way|50\s*m?|cent(?:er|re)\s*line|__halfway__)\b/.test(text)) {
    return getPitchLineById('halfway');
  }

  if (/\b(?:own|our|defensive|defending)\s+(?:22|twenty[\s-]?two)\s*(?:m|met(?:er|re)s?)?(?:\s*line)?\b/.test(text)) {
    return getPitchLineById('own_22m');
  }
  if (/\b(?:opp(?:onent'?s?)?|their|attack(?:ing)?)\s+(?:22|twenty[\s-]?two)\s*(?:m|met(?:er|re)s?)?(?:\s*line)?\b/.test(text)) {
    return getPitchLineById('opp_22m');
  }

  if (/\b(?:own|our|defensive|defending)\s+(?:5|five)\s*(?:m|met(?:er|re)s?)?(?:\s*line)?\b/.test(text)) {
    return getPitchLineById('own_5m');
  }
  if (/\b(?:opp(?:onent'?s?)?|their|attack(?:ing)?)\s+(?:5|five)\s*(?:m|met(?:er|re)s?)?(?:\s*line)?\b/.test(text)) {
    return getPitchLineById('opp_5m');
  }

  if (/\b(?:own|our|defensive|defending)\s+(?:10|ten)\s*(?:m|met(?:er|re)s?)?(?:\s*line)?\b/.test(text)) {
    return getPitchLineById('own_10m');
  }
  if (/\b(?:opp(?:onent'?s?)?|their|attack(?:ing)?)\s+(?:10|ten)\s*(?:m|met(?:er|re)s?)?(?:\s*line)?\b/.test(text)) {
    return getPitchLineById('opp_10m');
  }

  // Unqualified explicit line names (e.g. "22m", "22 line", "10m line")
  if (/\b(?:22\s*m?|twenty[\s-]?two|__line22__)\b/.test(text)) {
    return hasOwn ? getPitchLineById('own_22m') : getPitchLineById('opp_22m');
  }
  if (/\b(?:10\s*m|10\s*met(?:er|re)s?|ten\s*met(?:er|re)s?|10\s*line|__m10__)\b/.test(text)) {
    return hasOwn ? getPitchLineById('own_10m') : getPitchLineById('opp_10m');
  }
  if (/\b(?:5\s*m|5\s*met(?:er|re)s?|five\s*met(?:er|re)s?|__m5__)\b/.test(text) && (hasOwn || hasOpp)) {
    return hasOwn ? getPitchLineById('own_5m') : getPitchLineById('opp_5m');
  }

  // Fallback alias match
  for (const line of PITCH_LINES) {
    if (line.aliases.some((a) => text.includes(a))) {
      return line;
    }
  }
  return null;
}

/**
 * Resolves exact line, zone, meterage, lateral channel, and blindside/openside
 * context for any normalized pitch coordinate (x, y).
 */
export function getPitchLocationContext(normX: number, normY: number): PitchLocationContext {
  const metersFromOwnGoal = Math.round(normXToMetersFromOwnGoal(normX) * 10) / 10;
  const metersToOppGoal = Math.round((PITCH_LENGTH_M - metersFromOwnGoal) * 10) / 10;
  const metersFromLeftTouch = Math.round(normYToMetersFromLeftTouch(normY) * 10) / 10;

  // Nearest longitudinal line
  let nearestLine: PitchLineEntry = PITCH_LINES[0];
  let bestDistM = Infinity;
  for (const line of PITCH_LINES) {
    const dM = Math.abs(metersFromOwnGoal - line.metersFromOwnGoal);
    if (dM < bestDistM) {
      bestDistM = dM;
      nearestLine = line;
    }
  }
  const distanceToNearestLineM = Math.round(bestDistM * 10) / 10;
  const isOnLine = distanceToNearestLineM <= 1.2;

  // Current zone interval
  let currentZone: PitchZoneEntry = PITCH_ZONES[0];
  for (const z of PITCH_ZONES) {
    if (normX >= z.minNormX && normX <= z.maxNormX) {
      currentZone = z;
      break;
    }
  }
  if (normX > PITCH_BOUNDS.DEAD_BALL_RIGHT) currentZone = PITCH_ZONES[PITCH_ZONES.length - 1];

  // Nearest lateral line
  let nearestLateralLine: LateralLineEntry = LATERAL_LINES[3];
  let bestLatDist = Infinity;
  for (const lat of LATERAL_LINES) {
    const d = Math.abs(normY - lat.normY);
    if (d < bestLatDist) {
      bestLatDist = d;
      nearestLateralLine = lat;
    }
  }

  // Lateral channel
  let lateralChannel: PitchLocationContext['lateralChannel'] = 'Midfield';
  if (normY <= PITCH_BOUNDS.TRAM_TOP_5) lateralChannel = 'Left 5m';
  else if (normY <= PITCH_BOUNDS.TRAM_TOP_15) lateralChannel = 'Left 5–15m';
  else if (normY >= PITCH_BOUNDS.TRAM_BOTTOM_5) lateralChannel = 'Right 5m';
  else if (normY >= PITCH_BOUNDS.TRAM_BOTTOM_15) lateralChannel = 'Right 5–15m';

  const blindside: 'left' | 'right' = normY <= 0.5 ? 'left' : 'right';
  const openside: 'left' | 'right' = blindside === 'left' ? 'right' : 'left';

  const lineText = isOnLine ? `On ${nearestLine.shortLabel}` : currentZone.shortLabel;
  const meterText =
    metersFromOwnGoal < 0
      ? `In-goal (${Math.abs(Math.round(metersFromOwnGoal))}m behind)`
      : metersFromOwnGoal > 100
        ? `Opp in-goal (+${Math.round(metersFromOwnGoal - 100)}m)`
        : `${Math.round(metersFromOwnGoal)}m · ${Math.round(metersToOppGoal)}m to try`;

  return {
    normX,
    normY,
    metersFromOwnGoal,
    metersToOppGoal,
    metersFromLeftTouch,
    nearestLine,
    distanceToNearestLineM,
    isOnLine,
    currentZone,
    nearestLateralLine,
    lateralChannel,
    blindside,
    openside,
    summary: `${lineText} (${meterText}) · ${lateralChannel}`,
  };
}
