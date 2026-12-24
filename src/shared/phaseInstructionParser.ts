import { clampPitchX, clampPitchY, DEFAULT_TRANSFER_PEAK_Z } from './plays';
import {
  PITCH_BOUNDS,
  type BallTransfer,
  type PlayStep,
  type PlayStepBall,
  type PlayStepPlayer,
} from './types';

export interface ParsePhaseInstructionsInput {
  phaseNumber: number;
  description: string;
  playerInstructions?: Record<string, string>;
  prevStep: PlayStep;
  lineoutOrder?: number[];
}

export interface ParsedClauseFeedback {
  raw: string;
  status: 'understood' | 'partial' | 'unrecognized';
  movedJerseys: number[];
  note: string;
}

export interface ParsePhaseInstructionsResult {
  steps: PlayStep[];
  movedJerseys: number[];
  transfers: Array<{ kind: BallTransfer['kind']; from: number | null; to: number | null }>;
  summary: string;
  warning: string | null;
  clauses: ParsedClauseFeedback[];
  voiceCorrections: string[];
}

const METER_TO_X = 0.008; // 100m field length ~= 0.80 normalized x
const METER_TO_Y = 0.0128; // 70m field width ~= 0.90 normalized y

const TRANSFER_VERB_RE =
  'passes?|plays?|gives?(?:\\s+it)?|fires?|spins?|pops?|tips?(?:\\s+on)?|offloads?|feeds?|hands?(?:\\s+it)?|sends?(?:\\s+it)?|flicks?|releases?|throws?|dumps?|slings?|switches?|hits?|miss(?:es)?|skips?|cuts?\\s*out|taps?(?:\\s+back)?';

const ACTION_VERB_SRC =
  '(?:passes?|plays?|gives?|fires?|spins?|pops?|tips?|offloads?|feeds?|hands?|sends?|flicks?|releases?|throws?|dumps?|slings?|switches?|scissors?|loops?|runs?|carries?|crashes?|drives?|cuts?|steps?|moves?|shifts?|spreads?|drops?|pulls?|falls?|retreats?|cleans?|clears?|supports?|wraps?|folds?|comes?|sweeps?|kicks?|grubbers?|chips?|boxes?|bombs?|punts?|boots?|exits?|scores?|holds?|stays?|gets?|receives?|takes?|catches?|picks?|taps?|reloads?|realigns?|drifts?|fades?|arcs?|hits?|misses?|skips?|squeezes?|tightens?|narrows?|anchors?|waits?|mauls?|secures?|seals?|latches?|rucks?|resources?|arrives?|chases?|pushes?|slides?)';

const VOICE_CLEANUP_RULES: Array<{
  pattern: RegExp;
  replace: string;
  label?: string;
}> = [
  // Common filler words from speech recognition
  { pattern: /\b(?:uh+|um+|er+|ah+)\b/gi, replace: '' },
  // Spacing & hyphenation normalization
  { pattern: /\bline[\s-]+outs?\b/gi, replace: 'lineout' },
  { pattern: /\bblind[\s-]+side\b/gi, replace: 'blindside' },
  { pattern: /\bopen[\s-]+side\b/gi, replace: 'openside' },
  { pattern: /\bshort[\s-]+side\b/gi, replace: 'shortside' },
  { pattern: /\bfar[\s-]+side\b/gi, replace: 'openside', label: '"far side" → "openside"' },
  { pattern: /\bscrum[\s-]+half\b/gi, replace: 'scrum-half' },
  { pattern: /\bfly[\s-]+half\b/gi, replace: 'fly-half' },
  { pattern: /\bfull[\s-]+back\b/gi, replace: 'fullback' },
  { pattern: /\bhalf[\s-]+backs?\b/gi, replace: 'halfbacks' },
  { pattern: /\bmid[\s-]+field\b/gi, replace: 'midfield' },
  { pattern: /\bback[\s-]+door\b/gi, replace: 'backdoor' },
  { pattern: /\bbox[\s-]+kicks?\b/gi, replace: 'box kick' },
  { pattern: /\bcross[\s-]+field\b/gi, replace: 'cross-field' },
  { pattern: /\bpick[\s-]+(?:and|n|&)[\s-]+go\b/gi, replace: 'pick and go' },
  { pattern: /\btip[\s-]+on\b/gi, replace: 'tip-on' },
  { pattern: /\boff[\s-]+loads?\b/gi, replace: 'offload' },
  { pattern: /\bcut[\s-]+out\b/gi, replace: 'cutout' },
  { pattern: /\bre[\s-]+aligns?\b/gi, replace: 'realign' },
  { pattern: /\bup[\s-]+and[\s-]+under\b/gi, replace: 'up and under' },
  // Common speech-to-text homophones in rugby context
  { pattern: /\bback\s+room\b/gi, replace: 'vacuum', label: '"back room" → "vacuum"' },
  { pattern: /\b(?:rock|wrack|rough)\b/gi, replace: 'ruck', label: 'rock/rough → "ruck"' },
  { pattern: /\b(?:gruber|grub\s+her|grabber)\b/gi, replace: 'grubber', label: '→ "grubber"' },
  { pattern: /\b(?:scisors|scissor)\b/gi, replace: 'scissors', label: '→ "scissors"' },
  { pattern: /\bnumber\s+ate\b|\bno\.?\s*ate\b/gi, replace: '8', label: '"number ate" → "8"' },
  {
    pattern: /\b(\d{1,2})\s+too\s+(\d{1,2})\b/gi,
    replace: '$1 to $2',
    label: '"too" → "to"',
  },
  {
    pattern: new RegExp(`\\b(then|tin|ben)\\b(?=\\s+${ACTION_VERB_SRC}\\b)`, 'gi'),
    replace: '10',
    label: '"then/tin/ben" → "10"',
  },
  {
    pattern: /\b(to|off|from|behind|outside|inside|misses?|skips?|around|round)\s+(?:then|tin|ben)\b/gi,
    replace: '$1 10',
    label: '"then/tin/ben" → "10"',
  },
  {
    pattern: new RegExp(`\\bate\\b(?=\\s+${ACTION_VERB_SRC}\\b)`, 'gi'),
    replace: '8',
    label: '"ate" → "8"',
  },
  {
    pattern: /\b(to|off|from|behind|outside|inside|misses?|skips?|around|round)\s+ate\b/gi,
    replace: '$1 8',
    label: '"ate" → "8"',
  },
  {
    pattern: /\bfor(?=\s*,\s*(?:[1-9]|1[0-5]|five|three)\b|\s+and\s+(?:[1-9]|1[0-5]|five|three)\b)/gi,
    replace: '4',
    label: '"for" → "4"',
  },
  {
    pattern: new RegExp(`\\bmine\\b(?=\\s+${ACTION_VERB_SRC}\\b)`, 'gi'),
    replace: '9',
    label: '"mine" → "9"',
  },
  {
    pattern: /\b(\d{1,2}|seven|six|four|five|twelve|thirteen)\s+and\s+(?:queen|kean)\b/gi,
    replace: '$1 and clean',
    label: '"queen" → "clean"',
  },
  {
    pattern: /\b(queen|kean)(?=\s+(?:out|the\s+ruck|ruck|it)\b)/gi,
    replace: 'clean',
    label: '"queen" → "clean"',
  },
];

export function cleanVoiceTranscript(raw: string): {
  text: string;
  corrections: string[];
} {
  let text = raw.replace(/\s+/g, ' ').trim();
  const corrections: string[] = [];
  if (!text) return { text, corrections };

  for (const rule of VOICE_CLEANUP_RULES) {
    const before = text;
    text = text.replace(rule.pattern, rule.replace);
    if (text !== before && rule.label && !corrections.includes(rule.label)) {
      corrections.push(rule.label);
    }
  }

  return {
    text: text.replace(/\s+/g, ' ').trim(),
    corrections,
  };
}

// IMPORTANT: "blindside" / "openside" alone are pitch DIRECTIONS (NOT #6 / #7)!
// Only convert them to #6 / #7 when clearly naming the flanker position or actor.
const POSITION_AND_WORD_MAP: Array<[RegExp, string]> = [
  [/\bloose[\s-]?head(?:\s+prop)?\b/gi, '1'],
  [/\bhooker\b/gi, '2'],
  [/\btight[\s-]?head(?:\s+prop)?\b/gi, '3'],
  [/\bblindside\s+flanker\b/gi, '6'],
  [/\bopenside\s+flanker\b/gi, '7'],
  [
    new RegExp(`\\bthe\\s+blindside\\b(?=\\s+${ACTION_VERB_SRC}\\b)`, 'gi'),
    '6',
  ],
  [
    new RegExp(`\\bthe\\s+openside\\b(?=\\s+${ACTION_VERB_SRC}\\b)`, 'gi'),
    '7',
  ],
  [/\bnumber\s*(?:8|eight)\b|\bno\.?\s*8\b|\beight[\s-]?man\b/gi, '8'],
  [/\bscrum[\s-]?half\b|\bhalf[\s-]?back\b/gi, '9'],
  [/\bfly[\s-]?half\b|\bfirst[\s-]?five\b|\bstand[\s-]?off\b|\bpivot\b/gi, '10'],
  [/\bleft\s*wing(?:er)?\b/gi, '11'],
  [/\binside\s*cent(?:er|re)\b/gi, '12'],
  [/\boutside\s*cent(?:er|re)\b/gi, '13'],
  [/\bright\s*wing(?:er)?\b/gi, '14'],
  [/\bfullback\b/gi, '15'],
  [/\bfifteen\b/gi, '15'],
  [/\bfourteen\b/gi, '14'],
  [/\bthirteen\b/gi, '13'],
  [/\btwelve\b/gi, '12'],
  [/\beleven\b/gi, '11'],
  [/\bten\b/gi, '10'],
  [/\bnine\b/gi, '9'],
  [/\beight\b/gi, '8'],
  [/\bseven\b/gi, '7'],
  [/\bsix\b/gi, '6'],
  [/\bfive\b/gi, '5'],
  [/\bfour\b/gi, '4'],
  [/\bthree\b/gi, '3'],
  [/\btwo\b/gi, '2'],
  [/\bone\b/gi, '1'],
];

const CONTEXT_ONLY_CLAUSE_RE =
  /^(?:from|off|after|at|on|in|following|during)\s+(?:the\s+|a\s+|this\s+)?(?:lineout|scrum|ruck|maul|breakdown|kickoff|kick[\s-]?off|restart|dropout|22|twenty[\s-]?two|tap|penalty|phase(?:\s+\d+)?|first\s+phase|second\s+phase|third\s+phase|base(?:\s+of\s+the\s+scrum)?|contact|tackle|turnover|set\s+piece)$/i;

function clonePlayers(players: PlayStepPlayer[]): PlayStepPlayer[] {
  return players.map((p) => ({
    id: p.id,
    team: p.team,
    jersey: p.jersey,
    x: p.x,
    y: p.y,
    ...(p.pathStyle ? { pathStyle: p.pathStyle } : {}),
  }));
}

function getHome(players: PlayStepPlayer[], jersey: number): PlayStepPlayer | undefined {
  return players.find((p) => p.team === 'home' && p.jersey === jersey);
}

function setHomePos(
  players: PlayStepPlayer[],
  jersey: number,
  x: number,
  y: number,
  pathStyle?: 'corner',
): void {
  const idx = players.findIndex((p) => p.team === 'home' && p.jersey === jersey);
  if (idx === -1) return;
  const next: PlayStepPlayer = {
    ...players[idx],
    x: clampPitchX(x),
    y: clampPitchY(y),
  };
  if (pathStyle === 'corner') {
    next.pathStyle = 'corner';
  } else {
    delete next.pathStyle;
  }
  players[idx] = next;
}

function ballOn(players: PlayStepPlayer[], jersey: number): PlayStepBall {
  const p = getHome(players, jersey);
  if (!p) return { x: 0.5, y: 0.5, carrierId: null };
  return {
    x: clampPitchX(p.x + 0.015),
    y: clampPitchY(p.y + 0.007),
    carrierId: p.id,
  };
}

function carrierJerseyOf(ball: PlayStepBall): number | null {
  if (!ball.carrierId || !ball.carrierId.startsWith('home-')) return null;
  const n = Number(ball.carrierId.replace('home-', ''));
  return n >= 1 && n <= 15 ? n : null;
}

function getOpenDir(anchorY: number): 1 | -1 {
  return anchorY <= 0.52 ? 1 : -1;
}

function getBlindDir(anchorY: number): 1 | -1 {
  return (getOpenDir(anchorY) * -1) as 1 | -1;
}

function getBlindsideWing(anchorY: number): number {
  // #11 is conventionally left/top (smaller y), #14 is right/bottom (larger y)
  return anchorY <= 0.52 ? 11 : 14;
}

function getOpensideWing(anchorY: number): number {
  return anchorY <= 0.52 ? 14 : 11;
}

function getNearestForwards(players: PlayStepPlayer[], x: number, y: number, count = 3): number[] {
  return players
    .filter((p) => p.team === 'home' && p.jersey >= 1 && p.jersey <= 8)
    .map((p) => ({ jersey: p.jersey, dist: Math.hypot(p.x - x, p.y - y) }))
    .sort((a, b) => a.dist - b.dist)
    .slice(0, count)
    .map((item) => item.jersey);
}

function normalizeClause(
  raw: string,
  lineoutJumper: number | null,
  anchorBall: PlayStepBall,
  players: PlayStepPlayer[],
): { text: string; meters: number[] } {
  const meters: number[] = [];
  let text = raw
    .replace(/\bphase\s+\d+\s*:?/gi, ' ')
    .replace(/\b(?:1st|2nd|3rd|\d+th)\b/gi, ' ')
    .replace(/#/g, ' ')
    .replace(/\b(\d{1,2})\s*(?:m|meters?|metres?)\b/gi, (_m, n) => {
      const idx = meters.length;
      meters.push(Number(n));
      return ` __M${idx}__ `;
    })
    .replace(/\boutside\s+(?:the\s+)?15\b/gi, ' __OUTSIDE15__ ')
    .replace(/\binside\s+(?:the\s+)?15\b/gi, ' __INSIDE15__ ')
    .replace(/\b(?:the\s+)?50\s*\/\s*22\b/gi, ' __KICK5022__ ')
    .replace(/\b(?:the\s+)?(?:22|twenty[\s-]?two)\b/gi, ' __LINE22__ ')
    .replace(/\b(?:the\s+)?(?:halfway|half[\s-]?way|50)\b/gi, ' __HALFWAY__ ')
    .replace(/\b(?:back\s+3|back\s+three)\b/gi, ' 11 and 14 and 15 ')
    .replace(/\b(?:front\s+row)\b/gi, ' 1 and 2 and 3 ')
    .replace(/\b(?:tight\s+five|tight\s+5)\b/gi, ' 1 and 2 and 3 and 4 and 5 ')
    .replace(/\b(?:second\s+row|locks)\b/gi, ' 4 and 5 ')
    .replace(/\bprops\b/gi, ' 1 and 3 ')
    .replace(/\bflank(?:er)?s\b/gi, ' 6 and 7 ')
    .replace(/\b(?:back\s+row|loose\s+trio|loosies|loose\s+forwards)\b/gi, ' 6 and 7 and 8 ')
    .replace(/\b(?:halfbacks|halves)\b/gi, ' 9 and 10 ')
    .replace(/\b(?:midfield|cent(?:er|re)s)\b/gi, ' 12 and 13 ')
    .replace(/\bwing(?:er)?s\b/gi, ' 11 and 14 ')
    .replace(/\b(?:forward\s+pack|forwards|the\s+pack)\b/gi, ' 1 and 2 and 3 and 4 and 5 and 6 and 7 and 8 ')
    .replace(/\b(?:backline|backs)\b/gi, ' 9 and 10 and 11 and 12 and 13 and 14 and 15 ')
    .replace(/\bblindside\s+wing(?:er)?\b|\bshortside\s+wing(?:er)?\b/gi, ` ${getBlindsideWing(anchorBall.y)} `)
    .replace(/\bopenside\s+wing(?:er)?\b/gi, ` ${getOpensideWing(anchorBall.y)} `);

  if (/\b(?:forward\s+)?pod\b/i.test(text) && !/\b([1-9]|1[0-5])\b/.test(text)) {
    const pod = getNearestForwards(players, anchorBall.x, anchorBall.y, 3);
    text = text.replace(/\b(?:the\s+)?(?:forward\s+)?pod\b/gi, ` ${pod.join(' and ')} `);
  }

  if (lineoutJumper) {
    text = text.replace(/\b(?:the\s+)?(?:back\s+)?jumper\b/gi, ` ${lineoutJumper} `);
  } else {
    text = text.replace(/\b(?:the\s+)?(?:back\s+)?jumper\b/gi, ' 5 ');
  }

  // Protect pitch-side direction tokens BEFORE position word mapping
  text = text
    .replace(/\b(?:sweep|go|goes|going|play|plays|attack|attacks|shift|shifts|move|moves|run|runs|fade|fades|drift|drifts|break|breaks|hit|hits)\s+(?:the\s+)?(?:blindside|blind|shortside)\b/gi, (m) =>
      m.replace(/\b(?:the\s+)?(?:blindside|blind|shortside)\b/i, '__DIR_BLIND__'),
    )
    .replace(/\b(?:to|down|on|into|toward|towards)\s+(?:the\s+)?(?:blindside|blind|shortside)\b/gi, 'to __DIR_BLIND__')
    .replace(/\b(?:sweep|go|goes|going|play|plays|attack|attacks|shift|shifts|move|moves|run|runs|fade|fades|drift|drifts|break|breaks|hit|hits)\s+(?:the\s+)?openside\b/gi, (m) =>
      m.replace(/\b(?:the\s+)?openside\b/i, '__DIR_OPEN__'),
    )
    .replace(/\b(?:to|down|on|into|toward|towards)\s+(?:the\s+)?openside\b/gi, 'to __DIR_OPEN__')
    .replace(/\bnarrow\s+side\b/gi, '__DIR_BLIND__')
    .replace(/\bshortside\b/gi, '__DIR_BLIND__')
    .replace(/\bblind\b(?!\s+flanker)/gi, '__DIR_BLIND__');

  for (const [pattern, replacement] of POSITION_AND_WORD_MAP) {
    text = text.replace(pattern, ` ${replacement} `);
  }

  // Any remaining standalone blindside / openside word defaults to pitch direction
  text = text
    .replace(/\bblindside\b/gi, '__DIR_BLIND__')
    .replace(/\bopenside\b/gi, '__DIR_OPEN__')
    .replace(/\bno\.?\s*8\b/gi, ' 8 ');

  return { text: text.replace(/\s+/g, ' ').trim(), meters };
}

function extractMeters(clause: string, meterMap: number[]): number | null {
  const m = clause.match(/__M(\d+)__/);
  if (!m) return null;
  const val = meterMap[Number(m[1])];
  return Number.isFinite(val) && val > 0 ? Math.min(val, 60) : null;
}

function extractJerseys(text: string): number[] {
  const out: number[] = [];
  const clean = text.replace(/__[A-Z0-9_]+__/g, ' ');
  const re = /\b([1-9]|1[0-5])\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean)) !== null) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 15 && !out.includes(n)) out.push(n);
  }
  return out;
}

function splitIntoClauses(rawText: string): string[] {
  if (!rawText.trim()) return [];
  const playerTokenSrc =
    '(?:#?\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|hooker|scrum[\\s-]?half|fly[\\s-]?half|fullback|loosehead|tighthead|left\\s+wing|right\\s+wing|inside\\s+cent(?:er|re)|outside\\s+cent(?:er|re)|number\\s*8|locks?|props?|flankers?|front\\s+row|second\\s+row|back\\s+row|loose\\s+trio|tight\\s+five|midfield|cent(?:er|re)s|wingers?|wings|back\\s+three|back\\s+3|forwards?|backs?|halfbacks?|halves|he|they|pod)';

  const subjectOnlyListRe = new RegExp(
    `^\\s*${playerTokenSrc}(?:(?:\\s*,\\s*|\\s+and\\s+|\\s*&\\s*|\\s+)${playerTokenSrc})*\\s*$`,
    'i',
  );
  const splitAndRe = new RegExp(`\\s+\\band\\b\\s+(?=${playerTokenSrc}\\s+${ACTION_VERB_SRC}\\b)`, 'i');
  const splitWhoRe = new RegExp(`\\s+\\bwho\\b\\s+(?=${ACTION_VERB_SRC}\\b)`, 'i');

  const sentences = rawText
    .replace(/\r?\n/g, '. ')
    .replace(/\b(?:and\s+then|after\s+that|then)\b/gi, '. ')
    .replace(/[;]+/g, '. ')
    .split(/[.!]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const rough: string[] = [];
  for (const sent of sentences) {
    const commaParts = sent
      .split(/,+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    let carrySubject = '';
    for (const cp of commaParts) {
      if (subjectOnlyListRe.test(cp)) {
        carrySubject = carrySubject ? `${carrySubject} ${cp}` : cp;
      } else {
        rough.push(carrySubject ? `${carrySubject} ${cp}` : cp);
        carrySubject = '';
      }
    }
    if (carrySubject) rough.push(carrySubject);
  }

  const finalClauses: string[] = [];
  for (const seg of rough) {
    const whoParts = seg.split(splitWhoRe).map((s) => s.trim()).filter(Boolean);
    for (const wp of whoParts) {
      const andPieces = wp.split(splitAndRe);
      const expanded: string[] = [];
      if (andPieces.length > 1) {
        let acc = andPieces[0].trim();
        for (let i = 1; i < andPieces.length; i++) {
          const piece = andPieces[i].trim();
          if (subjectOnlyListRe.test(acc)) {
            acc = `${acc} and ${piece}`;
          } else {
            if (acc) expanded.push(acc);
            acc = piece;
          }
        }
        if (acc) expanded.push(acc);
      } else {
        expanded.push(wp);
      }

      for (const piece of expanded) {
        const parts = piece
          .replace(
            /\b(\d{1,2})\s+(?=(?:[1-9]|1[0-5])\s+(?:passes?|plays?|gives?|fires?|spins?|pops?|tips?|offloads?|feeds?|hands?|sends?|flicks?|throws?|kicks?|runs?|carries?|crashes?|drives?|gets?|receives?|takes?|switches?|loops?|misses?|skips?)\b)/g,
            '$1. ',
          )
          .split(/\.\s*/)
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
        finalClauses.push(...parts);
      }
    }
  }
  return finalClauses;
}

function isForwardLine(text: string): boolean {
  return /\b(forward|forwards|straight|ahead|attack|upfield|up\s+the\s+field|crash(?:es|ing)?|drive(?:s|ing)?|hit(?:s|ting)?\s+it\s+up|hit(?:s|ting)?\s+the\s+line|hard\s+line|flat\s+line|bust(?:s|ing)?|carry|carries|carrying|truck(?:s|ing)?|vacuum|pick(?:s|ing)?\s*(?:and|&|n)\s*go|picks?\s+(?:up|from\s+the\s+base)|charge(?:s|ing)?|burst(?:s|ing)?|break(?:s|ing)?|score(?:s|ing)?|try\s*line|over\s+the\s+line|dot(?:s)?\s+down|decoy|unders?|overs?|contact|maul)\b/i.test(
    text,
  );
}

function isBackLine(text: string): boolean {
  return /\b(back|deep|deeper|backward|backwards|behind|drop(?:s|ping)?\s+back|fall(?:s|ing)?\s+back|retreat(?:s|ing)?|pull(?:s|ing)?\s+back|pocket|realign(?:s|ing)?|reload(?:s|ing)?|keep(?:s)?\s+depth)\b/i.test(
    text,
  );
}

function isLeftLine(text: string): boolean {
  return /\b(left|top(?:\s+touch(?:line)?)?|up(?:\s+the)?\s+touch)\b/i.test(text);
}

function isRightLine(text: string): boolean {
  return /\b(right|bottom(?:\s+touch(?:line)?)?|down(?:\s+the)?\s+touch)\b/i.test(text);
}

function isBlindLine(text: string): boolean {
  return /__DIR_BLIND__/i.test(text);
}

function isOpenLine(text: string): boolean {
  return /__DIR_OPEN__/i.test(text);
}

function isWideLine(text: string): boolean {
  return /\b(wide|wider|out\s+wide|spread(?:s|ing)?|shift(?:s|ing)?\s+wide|hold(?:s|ing)?\s+width|keep(?:s|ing)?\s+width|stay(?:s|ing)?\s+wide|edge|touch[\s-]?line|outside\s+channel|arc(?:s|ing)?|drift(?:s|ing)?|fade(?:s|ing)?|overs?)\b/i.test(
    text,
  );
}

function isInsideLine(text: string): boolean {
  return /\b(inside|infield|narrow|tight|tighten(?:s|ing)?|squeeze(?:s|ing)?|compress(?:es|ing)?|middle|cent(?:er|re)|cut(?:s|ting)?\s+in|cut[\s-]?back|unders?|short\s+line)\b/i.test(
    text,
  );
}

function isHoldLine(text: string): boolean {
  return /\b(holds?(?!\s+width)|stays?(?!\s+wide)|stay\s+put|static|wait(?:s)?|anchor(?:s)?|doesn'?t\s+move|no\s+move)\b/i.test(
    text,
  );
}

function isCleanOrSupportLine(text: string): boolean {
  return /\b(cleans?|clear(?:s|ing)?\s*out|clear(?:s|ing)?|latch(?:es|ing)?|ruck(?:s)?|hit(?:s|ting)?\s+(?:the\s+)?(?:ruck|breakdown)|resource(?:s|ing)?|secures?|support(?:s|ing)?|protect(?:s|ing)?|seal(?:s|ing)?(?:\s+off)?|over\s+the\s+ball|to\s+the\s+ball|to\s+the\s+ruck|into\s+(?:the\s+)?ruck|breakdown|arrive(?:s|ing)?)\b/i.test(
    text,
  );
}

function isRuckSetupPhrase(text: string): boolean {
  return /\b(?:sets?(?:\s+up)?|forms?|creates?)\s+(?:a\s+|the\s+)?(?:first|second|third|next|new\s+)?ruck\b|\binto\s+contact\b|\btakes?\s+contact\b|\bg(?:ets?|ot)\s+tackled\b|\btackled\b|\bgoes?\s+to\s+ground\b|\brecycles?\b|\bpresents?\s+(?:the\s+)?ball\b/i.test(
    text,
  );
}

function isMaulLine(text: string): boolean {
  return /\b(?:mauls?|driving\s+maul|sets?\s+(?:the\s+)?maul|forms?\s+(?:a\s+)?maul|drive\s+it)\b/i.test(
    text,
  );
}

function isCornerWrapLine(text: string): boolean {
  return /\b((?:around|round)\s+(?:the\s+)?corner|wrap(?:s|ping)?|fold(?:s|ing)?|come(?:s|ing)?\s+around|peel(?:s|ing)?\s+off|sweep(?:s|ing)?)\b/i.test(
    text,
  );
}

function isKickLine(text: string): boolean {
  return /\b(kicks?|kicking|box\s*kicks?|grubbers?|chips?(?:\s+and\s+chase)?|bombs?|up\s+and\s+under|garryowen|cross[\s-]?field|punts?|boots?|exits?|clearing\s+kick|clears?\s+deep|__KICK5022__)\b/i.test(
    text,
  );
}

function isOffTheTopLine(text: string): boolean {
  return /\boff\s+the\s+top\b|\btap(?:s|ped)?\s+back\b/i.test(text);
}

function isVacuumLine(text: string): boolean {
  return /\bvacuum\b|\b__OUTSIDE15__\b|\btram\s*line\b/i.test(text);
}

function buildStepLabel(
  phaseNumber: number,
  clauseText: string,
  fallbackText: string,
): string {
  const clean = (clauseText || fallbackText).trim().replace(/\s+/g, ' ');
  if (!clean) return `Phase ${phaseNumber}`;
  return clean.length > 64 ? `${clean.slice(0, 61)}…` : clean;
}

function tram15Y(anchorY: number, outside: boolean): number {
  const nearTop = anchorY <= 0.5;
  if (nearTop) {
    return outside ? PITCH_BOUNDS.TRAM_TOP_15 + 0.045 : PITCH_BOUNDS.TRAM_TOP_15 - 0.04;
  }
  return outside ? PITCH_BOUNDS.TRAM_BOTTOM_15 - 0.045 : PITCH_BOUNDS.TRAM_BOTTOM_15 + 0.04;
}

function tram5Y(anchorY: number): number {
  return anchorY <= 0.5 ? PITCH_BOUNDS.TRAM_TOP_5 + 0.015 : PITCH_BOUNDS.TRAM_BOTTOM_5 - 0.015;
}

/**
 * Deterministic rugby-aware manual phase flow engine (zero AI, zero API calls, instant/offline).
 * - Cleans common speech-to-text rugby homophones automatically.
 * - Understands unit groups (locks, props, flankers, back row, midfield, back three, pod).
 * - Separates blindside/openside pitch direction from #6/#7 flanker jerseys.
 * - Tracks pronoun/context memory ("he", "they", implicit follow-up verbs).
 * - Supports skip/miss passes, screen/backdoor pull-backs, tip-ons, decoys, unders/overs,
 *   corner wraps, vacuum/15m channel, mauls, scrum base picks, kicks, and real ruck cleanouts.
 * - Returns a transparent phrase-by-phrase breakdown so coaches see every phrase understood or skipped.
 */
export function applyManualPhaseInstructions(
  input: ParsePhaseInstructionsInput,
): ParsePhaseInstructionsResult {
  const { phaseNumber, description, playerInstructions = {}, prevStep, lineoutOrder } = input;
  const trimmedDesc = description.trim();
  const voiceCleaned = cleanVoiceTranscript(trimmedDesc);
  const voiceCorrections: string[] = [...voiceCleaned.corrections];

  const lineoutJumper =
    lineoutOrder && lineoutOrder.length > 0 ? lineoutOrder[lineoutOrder.length - 1] : null;

  const clauseEntries: Array<{ raw: string; forcedJersey?: number }> = [];
  for (const raw of splitIntoClauses(voiceCleaned.text)) {
    clauseEntries.push({ raw });
  }
  for (const [k, rawVal] of Object.entries(playerInstructions)) {
    const jersey = Math.round(Number(k));
    const cleaned = cleanVoiceTranscript(rawVal);
    for (const c of cleaned.corrections) {
      if (!voiceCorrections.includes(c)) voiceCorrections.push(c);
    }
    if (jersey >= 1 && jersey <= 15 && cleaned.text.length > 0) {
      for (const raw of splitIntoClauses(cleaned.text)) {
        clauseEntries.push({ raw, forcedJersey: jersey });
      }
    }
  }

  const parsedClauses = clauseEntries.map((entry) => ({
    ...entry,
    ...normalizeClause(entry.raw, lineoutJumper, prevStep.ball, prevStep.players),
  }));

  const movedSet = new Set<number>();
  const lawNotes: string[] = [];
  const clauseFeedback: ParsedClauseFeedback[] = [];
  const transfers: Array<{ kind: BallTransfer['kind']; from: number | null; to: number | null }> =
    [];
  const steps: PlayStep[] = [];
  const explicitJerseysAnywhere = new Set<number>();
  for (const c of parsedClauses) {
    if (c.forcedJersey) explicitJerseysAnywhere.add(c.forcedJersey);
    for (const j of extractJerseys(c.text)) explicitJerseysAnywhere.add(j);
  }

  let currentPlayers = clonePlayers(prevStep.players);
  let currentBall: PlayStepBall = { ...prevStep.ball };
  let activeBeatHasTransfer = false;
  let activeBeatTransfer: BallTransfer | null = null;
  let activeBeatLabels: string[] = [];
  let activeBeatMoved = false;
  let cleanerSlot = 0;
  let cornerSlot = 0;
  let lastPassFrom: number | null = null;
  let lastPassTo: number | null = null;
  let lastActorJersey: number | null = carrierJerseyOf(currentBall);
  let lastActors: number[] = lastActorJersey ? [lastActorJersey] : [];
  let lastCarrierCarriedThisPhase = false;
  let ruckFormedThisPhase = false;
  let scrumHalfReloaded = false;

  const pushLawNote = (msg: string) => {
    if (!lawNotes.includes(msg)) lawNotes.push(msg);
  };

  const commitBeat = (durationSec = 1.1) => {
    if (!activeBeatMoved && !activeBeatHasTransfer) return;
    const label = buildStepLabel(
      phaseNumber,
      activeBeatLabels.join(' · '),
      trimmedDesc || `Phase ${phaseNumber}`,
    );
    const cleanedPlayerNotes: Record<string, string> = {};
    for (const [k, v] of Object.entries(playerInstructions)) {
      if (v.trim().length > 0) cleanedPlayerNotes[k] = v.trim().slice(0, 200);
    }
    steps.push({
      id: `phase-${phaseNumber}-b${steps.length + 1}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 5)}`,
      label,
      durationSec,
      players: clonePlayers(currentPlayers),
      ball: { ...currentBall },
      ballTransfer: activeBeatTransfer,
      drawings: [],
      ...(trimmedDesc ? { notes: trimmedDesc.slice(0, 600) } : {}),
      ...(Object.keys(cleanedPlayerNotes).length > 0 ? { playerNotes: cleanedPlayerNotes } : {}),
    });
    currentPlayers = currentPlayers.map((p) => {
      if (!p.pathStyle) return p;
      const copy = { ...p };
      delete copy.pathStyle;
      return copy;
    });
    activeBeatHasTransfer = false;
    activeBeatTransfer = null;
    activeBeatLabels = [];
    activeBeatMoved = false;
    cleanerSlot = 0;
    cornerSlot = 0;
  };

  const PASS_FORWARD_SURGE = 0.024; // ~3m passer forward step onto the pass
  const RECEIVE_FORWARD_SURGE = 0.032; // ~4m receiver running forward onto the ball
  const BACKLINE_ADVANCE_X = 0.026; // ~3.25m unified backline advance per pass beat

  const holdJerseys = new Set<number>();
  for (const c of parsedClauses) {
    if (isHoldLine(c.text)) {
      if (c.forcedJersey) holdJerseys.add(c.forcedJersey);
      for (const j of extractJerseys(c.text)) holdJerseys.add(j);
    }
  }

  let currentClauseIdx = 0;

  const lookAheadCleaners = (fromIdx: number): number[] => {
    const cleaners: number[] = [];
    for (let i = fromIdx + 1; i < Math.min(parsedClauses.length, fromIdx + 3); i++) {
      const nc = parsedClauses[i];
      if (!isCleanOrSupportLine(nc.text) || isKickLine(nc.text)) break;
      const js = nc.forcedJersey ? [nc.forcedJersey] : extractJerseys(nc.text);
      for (const j of js) {
        if (!cleaners.includes(j)) cleaners.push(j);
      }
    }
    return cleaners;
  };

  const enforceFlatOrBackwardPass = (passFrom: number, passTo: number): boolean => {
    const fp = getHome(currentPlayers, passFrom);
    const tp = getHome(currentPlayers, passTo);
    if (!fp || !tp) return false;
    if (tp.x > fp.x - 0.008) {
      setHomePos(currentPlayers, passTo, fp.x - 0.012, tp.y);
      pushLawNote(`Kept #${passFrom}→#${passTo} flat (no forward pass)`);
      return true;
    }
    return false;
  };

  // Moves passer, receiver, and attacking backline (#10–#15) forward together on pass beats
  // so no player catches static while passes still travel flat/backward relative to the passer.
  const advanceLineForPass = (
    passFrom: number,
    passTo: number,
    opts?: { keepPasserStatic?: boolean; receiverAlreadyMoved?: boolean; skipBackline?: boolean },
  ): void => {
    const keepPasserStatic = opts?.keepPasserStatic ?? false;
    const receiverAlreadyMoved = opts?.receiverAlreadyMoved ?? false;
    const skipBackline = opts?.skipBackline ?? false;
    const touched = new Set<number>([passFrom, passTo]);

    const fromP = getHome(currentPlayers, passFrom);
    if (fromP && !keepPasserStatic && !holdJerseys.has(passFrom)) {
      setHomePos(currentPlayers, passFrom, fromP.x + PASS_FORWARD_SURGE, fromP.y);
    }

    const toP = getHome(currentPlayers, passTo);
    if (toP && !receiverAlreadyMoved && !holdJerseys.has(passTo)) {
      setHomePos(currentPlayers, passTo, toP.x + RECEIVE_FORWARD_SURGE, toP.y);
    }

    if (!skipBackline) {
      const upcomingCleaners = new Set(lookAheadCleaners(currentClauseIdx));
      for (let j = 10; j <= 15; j++) {
        if (touched.has(j) || holdJerseys.has(j) || upcomingCleaners.has(j)) continue;
        const bp = getHome(currentPlayers, j);
        if (!bp) continue;
        setHomePos(currentPlayers, j, bp.x + BACKLINE_ADVANCE_X, bp.y);
      }
      if (
        passFrom >= 10 &&
        passTo >= 10 &&
        !touched.has(9) &&
        !holdJerseys.has(9) &&
        !upcomingCleaners.has(9)
      ) {
        const p9 = getHome(currentPlayers, 9);
        const updatedPasser = getHome(currentPlayers, passFrom);
        if (p9 && updatedPasser && p9.x < updatedPasser.x - 0.015) {
          setHomePos(currentPlayers, 9, Math.min(updatedPasser.x - 0.012, p9.x + 0.016), p9.y);
        }
      }
      pushLawNote('Backline advancing forward');
    }
  };

  const placeCleanerThroughGate = (jersey: number, ruckX: number, ruckY: number): void => {
    const openDir = getOpenDir(ruckY);
    const side = cleanerSlot % 2 === 0 ? openDir : ((openDir * -1) as 1 | -1);
    const gateDepth = cleanerSlot < 2 ? -0.016 : -0.032;
    const spreadY = cleanerSlot < 2 ? 0.022 : 0.036;
    setHomePos(currentPlayers, jersey, ruckX + gateDepth, ruckY + side * spreadY);
    cleanerSlot++;
    movedSet.add(jersey);
  };

  const reloadScrumHalfBehindRuck = (ruckX: number, ruckY: number): void => {
    if (scrumHalfReloaded) return;
    const nineAlreadyPassedOrWasFree = lastPassFrom === 9 || !explicitJerseysAnywhere.has(9);
    const carrier = carrierJerseyOf(currentBall);
    if (carrier === 9 || !nineAlreadyPassedOrWasFree) return;
    const p9 = getHome(currentPlayers, 9);
    if (!p9) return;
    setHomePos(currentPlayers, 9, ruckX - 0.038, ruckY + getOpenDir(ruckY) * 0.008);
    movedSet.add(9);
    scrumHalfReloaded = true;
    pushLawNote('#9 reloaded behind ruck');
  };

  const executeRuckContact = (carrier: number, targetX?: number, targetY?: number): void => {
    const cp = getHome(currentPlayers, carrier);
    if (!cp) return;
    const destX = clampPitchX(targetX ?? cp.x + 0.056);
    const destY = clampPitchY(targetY ?? cp.y);
    setHomePos(currentPlayers, carrier, destX, destY);
    movedSet.add(carrier);
    currentBall = {
      x: clampPitchX(destX + 0.01),
      y: destY,
      carrierId: null,
    };
    activeBeatTransfer = {
      kind: 'carry',
      fromPlayerId: `home-${carrier}`,
      toPlayerId: `home-${carrier}`,
      peakZ: DEFAULT_TRANSFER_PEAK_Z.carry,
    };
    activeBeatHasTransfer = true;
    activeBeatMoved = true;
    lastCarrierCarriedThisPhase = true;
    ruckFormedThisPhase = true;
    lastActorJersey = carrier;
    lastActors = [carrier];
    transfers.push({ kind: 'carry', from: carrier, to: carrier });
  };

  const resolvePronouns = (norm: string): string => {
    const fallbackSingle = carrierJerseyOf(currentBall) ?? lastPassTo ?? lastActorJersey;
    let out = norm;
    if (fallbackSingle) {
      out = out.replace(
        /\b(?:he|him|himself|the\s+ball\s+carrier|ball\s+carrier|the\s+carrier|the\s+runner)\b/gi,
        ` ${fallbackSingle} `,
      );
    }
    if (lastActors.length > 0) {
      const groupStr = lastActors.join(' and ');
      out = out.replace(
        /\b(?:they|them|the\s+pod|both\s+of\s+them|those\s+two)\b/gi,
        ` ${groupStr} `,
      );
    }
    return out.replace(/\s+/g, ' ').trim();
  };

  const applyMovementToJersey = (
    jersey: number,
    normText: string,
    rawClause: string,
    meters: number[],
  ): { moved: boolean; desc: string } => {
    const p = getHome(currentPlayers, jersey);
    if (!p) return { moved: false, desc: '' };
    if (isHoldLine(normText)) {
      movedSet.add(jersey);
      return { moved: true, desc: 'holds position' };
    }

    const explicitMeters = extractMeters(normText, meters);
    const openDir = getOpenDir(currentBall.y);
    const blindDir = getBlindDir(currentBall.y);
    let nx = p.x;
    let ny = p.y;
    let moved = false;
    let useCorner = false;
    const notes: string[] = [];

    // 1. Named pitch lines / 15m vacuum channel
    if (/\b__OUTSIDE15__\b/.test(normText) || /\b__INSIDE15__\b/.test(normText)) {
      const wantOutside = /\b__OUTSIDE15__\b/.test(normText);
      ny = tram15Y(currentBall.y, wantOutside);
      moved = true;
      notes.push(wantOutside ? 'outside 15m' : 'inside 15m');
    } else if (/__M(\d+)__/.test(normText) && /\bline\b/i.test(normText) && explicitMeters) {
      if (explicitMeters === 15) {
        ny = p.y <= 0.5 ? PITCH_BOUNDS.TRAM_TOP_15 : PITCH_BOUNDS.TRAM_BOTTOM_15;
        moved = true;
        notes.push('to 15m line');
      } else if (explicitMeters === 5) {
        if (/\bown\b/i.test(normText)) nx = PITCH_BOUNDS.FIVE_M_LEFT;
        else if (/\bopp|try|attack/i.test(normText)) nx = PITCH_BOUNDS.FIVE_M_RIGHT;
        else ny = p.y <= 0.5 ? PITCH_BOUNDS.TRAM_TOP_5 : PITCH_BOUNDS.TRAM_BOTTOM_5;
        moved = true;
        notes.push('to 5m line');
      }
    }
    if (/\b__LINE22__\b/.test(normText)) {
      nx = /\bown\b/i.test(normText) ? PITCH_BOUNDS.TWENTY_TWO_LEFT : PITCH_BOUNDS.TWENTY_TWO_RIGHT;
      moved = true;
      notes.push('to 22m');
    }
    if (/\b__HALFWAY__\b/.test(normText)) {
      nx = PITCH_BOUNDS.HALFWAY;
      moved = true;
      notes.push('to halfway');
    }
    if (/\b(?:try\s*line|goal\s*line|over\s+the\s+line|scores?(?:\s+a\s+try)?)\b/i.test(normText)) {
      nx = PITCH_BOUNDS.TRY_RIGHT;
      moved = true;
      notes.push('try line');
    }

    // 2. Relative to another jersey
    const relMatch = normText.match(
      /\b(behind|outside|inside|left\s+of|right\s+of|in\s+front\s+of|next\s+to|beside|short\s+off|off|around|round)\s+(?:the\s+)?([1-9]|1[0-5])\b/i,
    );
    if (relMatch) {
      const relation = relMatch[1].toLowerCase().replace(/\s+/g, ' ');
      const refJersey = Number(relMatch[2]);
      const ref = getHome(currentPlayers, refJersey);
      if (ref && refJersey !== jersey) {
        if (relation === 'behind') {
          nx = ref.x - (explicitMeters ? explicitMeters * METER_TO_X : 0.038);
          ny = ref.y + openDir * 0.022;
          notes.push(`behind #${refJersey}`);
        } else if (relation === 'outside') {
          nx = ref.x - 0.012;
          ny = ref.y + openDir * (explicitMeters ? explicitMeters * METER_TO_Y : 0.075);
          notes.push(`outside #${refJersey}`);
        } else if (relation === 'inside') {
          nx = ref.x - 0.008;
          ny = ref.y - openDir * (explicitMeters ? explicitMeters * METER_TO_Y : 0.068);
          notes.push(`inside #${refJersey}`);
        } else if (relation === 'left of') {
          nx = ref.x;
          ny = ref.y - (explicitMeters ? explicitMeters * METER_TO_Y : 0.072);
          notes.push(`left of #${refJersey}`);
        } else if (relation === 'right of') {
          nx = ref.x;
          ny = ref.y + (explicitMeters ? explicitMeters * METER_TO_Y : 0.072);
          notes.push(`right of #${refJersey}`);
        } else if (relation === 'in front of') {
          nx = ref.x + (explicitMeters ? explicitMeters * METER_TO_X : 0.042);
          ny = ref.y;
          notes.push(`ahead of #${refJersey}`);
        } else if (relation === 'next to' || relation === 'beside') {
          nx = ref.x;
          ny = ref.y + openDir * 0.042;
          notes.push(`beside #${refJersey}`);
        } else if (relation === 'short off' || relation === 'off') {
          nx = ref.x + (explicitMeters ? explicitMeters * METER_TO_X : 0.034);
          ny = ref.y + openDir * 0.048;
          notes.push(`short line off #${refJersey}`);
        } else if (relation === 'around' || relation === 'round') {
          nx = ref.x - 0.018;
          ny = ref.y + openDir * 0.082;
          useCorner = true;
          notes.push(`wraps #${refJersey}`);
        }
        moved = true;
      }
    }

    // 3. Cleanout / Support through the gate
    if (isCleanOrSupportLine(normText) && !relMatch) {
      placeCleanerThroughGate(jersey, currentBall.x, currentBall.y);
      return { moved: true, desc: 'enters through gate' };
    }

    // 4. Blindside / Openside sweep & Corner wrap / fold
    const hasBlind = isBlindLine(normText);
    const hasOpen = isOpenLine(normText);
    if (isCornerWrapLine(normText) && !relMatch) {
      const wrapDir = hasBlind ? blindDir : openDir;
      nx = currentBall.x - 0.028 - cornerSlot * 0.012;
      ny = currentBall.y + wrapDir * (0.078 + cornerSlot * 0.056);
      cornerSlot++;
      useCorner = true;
      moved = true;
      notes.push(hasBlind ? 'sweeps blind' : 'around the corner');
    } else if (hasBlind) {
      ny += blindDir * (explicitMeters ? explicitMeters * METER_TO_Y : 0.105);
      nx += isBackLine(normText) ? -0.02 : 0.018;
      moved = true;
      notes.push('blindside');
    } else if (hasOpen) {
      ny += openDir * (explicitMeters ? explicitMeters * METER_TO_Y : 0.105);
      nx += isBackLine(normText) ? -0.018 : 0.018;
      moved = true;
      notes.push('openside');
    }

    // 5. Special rugby lines: decoy, unders, overs, arc/drift/fade, realign/pocket
    if (/\b(?:decoy|dummy\s+line|hard\s+line|flat\s+line)\b/i.test(normText) && !relMatch) {
      nx += explicitMeters ? explicitMeters * METER_TO_X : 0.054;
      ny += openDir * 0.018;
      moved = true;
      notes.push('hard/decoy line');
    } else if (/\bunders?\b/i.test(normText) && !relMatch) {
      nx += explicitMeters ? explicitMeters * METER_TO_X : 0.054;
      const towardBall = currentBall.y >= p.y ? 1 : -1;
      ny += towardBall * 0.052;
      moved = true;
      notes.push('unders line');
    } else if (/\b(?:overs?|outside\s+arc|arc(?:s|ing)?)\b/i.test(normText) && !relMatch) {
      nx += explicitMeters ? explicitMeters * METER_TO_X : 0.048;
      ny += openDir * 0.088;
      moved = true;
      notes.push('overs/arc line');
    } else if (/\b(?:drift(?:s|ing)?|fade(?:s|ing)?)\b/i.test(normText) && !relMatch) {
      nx += 0.02;
      ny += (hasBlind ? blindDir : openDir) * (explicitMeters ? explicitMeters * METER_TO_Y : 0.075);
      moved = true;
      notes.push('drifts wide');
    } else if (/\b(?:realign(?:s|ing)?|reload(?:s|ing)?|pocket|keep(?:s)?\s+depth)\b/i.test(normText)) {
      nx = Math.min(nx, currentBall.x - 0.044);
      moved = true;
      notes.push('realigns in depth');
    }

    // 6. Directional vectors
    const hasForward = isForwardLine(normText);
    const hasBack = isBackLine(normText) && !/\bbehind\s+([1-9]|1[0-5])\b/i.test(normText);
    const hasLeft = isLeftLine(normText) && !/\bleft\s+of\b/i.test(normText);
    const hasRight = isRightLine(normText) && !/\bright\s+of\b/i.test(normText);
    const hasWide = isWideLine(normText) && !hasBlind && !hasOpen;
    const hasInside =
      isInsideLine(normText) && !/\binside\s+([1-9]|1[0-5])\b/i.test(normText) && !/\bunders?\b/i.test(normText);

    const dxDefault = /\bpick\s*(?:and|&|n)\s*go\b|\bpicks?\s+(?:up|from\s+the\s+base)\b/i.test(normText)
      ? 0.042
      : 0.068;
    const dxAmt = explicitMeters ? explicitMeters * METER_TO_X : dxDefault;
    const dyAmt = explicitMeters ? explicitMeters * METER_TO_Y : 0.088;

    if (hasForward && !moved) {
      nx += dxAmt;
      moved = true;
      notes.push('forward');
    } else if (
      hasForward &&
      /\b(forward|straight|ahead|attack|carries?|crashes?|runs?|vacuum|scores?)\b/i.test(normText) &&
      (explicitMeters || !relMatch)
    ) {
      nx += explicitMeters ? explicitMeters * METER_TO_X : 0.052;
    }

    if (hasBack && !relMatch && !/\b(?:realign|reload|pocket|keep(?:s)?\s+depth)\b/i.test(normText)) {
      nx -= explicitMeters ? explicitMeters * METER_TO_X : 0.058;
      moved = true;
      notes.push('drops back');
    }

    if (hasLeft) {
      ny -= dyAmt;
      moved = true;
      notes.push('left');
    } else if (hasRight) {
      ny += dyAmt;
      moved = true;
      notes.push('right');
    } else if (hasWide && !/\b(?:overs?|arc|drift|fade)\b/i.test(normText)) {
      ny += openDir * (explicitMeters ? explicitMeters * METER_TO_Y : 0.105);
      moved = true;
      notes.push('wide');
    } else if (hasInside && !relMatch) {
      const towardBall = currentBall.y >= p.y ? 1 : -1;
      ny += towardBall * (explicitMeters ? explicitMeters * METER_TO_Y : 0.068);
      moved = true;
      notes.push('inside');
    }

    if (!moved && /\b(runs?|moves?|goes?|sprints?|pushes?|chases?|slides?)\b/i.test(rawClause)) {
      nx += explicitMeters ? explicitMeters * METER_TO_X : 0.056;
      moved = true;
      notes.push('advances');
    }

    if (!moved) return { moved: false, desc: '' };

    setHomePos(currentPlayers, jersey, nx, ny, useCorner ? 'corner' : undefined);
    movedSet.add(jersey);

    // If #8 (or another forward) picks up from the base while #9 holds it at a scrum, transfer ball cleanly
    const currentCarrier = carrierJerseyOf(currentBall);
    if (
      /\bpicks?\s+(?:up|from\s+the\s+base|and\s+go)\b/i.test(normText) &&
      currentCarrier !== null &&
      currentCarrier !== jersey
    ) {
      currentBall = ballOn(currentPlayers, jersey);
      activeBeatTransfer = {
        kind: 'pass',
        fromPlayerId: `home-${currentCarrier}`,
        toPlayerId: `home-${jersey}`,
        peakZ: DEFAULT_TRANSFER_PEAK_Z.pass,
      };
      activeBeatHasTransfer = true;
      lastPassFrom = currentCarrier;
      lastPassTo = jersey;
      transfers.push({ kind: 'pass', from: currentCarrier, to: jersey });
      notes.push(`picks from #${currentCarrier}`);
    } else if (currentCarrier === jersey) {
      currentBall = ballOn(currentPlayers, jersey);
      lastCarrierCarriedThisPhase = true;
      if (!activeBeatHasTransfer) {
        activeBeatTransfer = {
          kind: 'carry',
          fromPlayerId: `home-${jersey}`,
          toPlayerId: `home-${jersey}`,
          peakZ: DEFAULT_TRANSFER_PEAK_Z.carry,
        };
        activeBeatHasTransfer = true;
        transfers.push({ kind: 'carry', from: jersey, to: jersey });
      }
    }

    if (isRuckSetupPhrase(normText)) {
      const updated = getHome(currentPlayers, jersey);
      if (updated) {
        currentBall = {
          x: clampPitchX(updated.x + 0.01),
          y: clampPitchY(updated.y),
          carrierId: null,
        };
        ruckFormedThisPhase = true;
        reloadScrumHalfBehindRuck(currentBall.x, currentBall.y);
        notes.push('sets ruck');
      }
    }

    return { moved: true, desc: notes.join(', ') || 'moved' };
  };

  for (let clauseIdx = 0; clauseIdx < parsedClauses.length; clauseIdx++) {
    currentClauseIdx = clauseIdx;
    const entry = parsedClauses[clauseIdx];
    const { meters, raw } = entry;
    const norm = resolvePronouns(entry.text);
    if (!norm) continue;

    // Context-only openers like "From the lineout" or "Off the scrum"
    if (CONTEXT_ONLY_CLAUSE_RE.test(raw.trim())) {
      clauseFeedback.push({
        raw,
        status: 'understood',
        movedJerseys: [],
        note: 'Set-piece context noted',
      });
      continue;
    }

    // 0. Classic "switch" / "scissors": "10 switches with 12"
    const switchMatch = norm.match(
      /\b([1-9]|1[0-5])\s+(?:switches?|scissors?)(?:\s+with)?\s+([1-9]|1[0-5])\b/i,
    );
    if (switchMatch) {
      const a = Number(switchMatch[1]);
      const b = Number(switchMatch[2]);
      const pa = getHome(currentPlayers, a);
      const pb = getHome(currentPlayers, b);
      if (pa && pb && a !== b) {
        if (activeBeatMoved || activeBeatHasTransfer) commitBeat(0.95);
        const openDir = getOpenDir(pa.y);
        const crossX = pa.x + 0.032;
        const crossY = pa.y + openDir * 0.048;
        setHomePos(currentPlayers, a, crossX, crossY);
        setHomePos(currentPlayers, b, crossX - 0.018, pa.y + openDir * 0.018, 'corner');
        advanceLineForPass(a, b, { keepPasserStatic: true, receiverAlreadyMoved: true });
        currentBall = ballOn(currentPlayers, b);
        activeBeatTransfer = {
          kind: 'pass',
          fromPlayerId: `home-${a}`,
          toPlayerId: `home-${b}`,
          peakZ: DEFAULT_TRANSFER_PEAK_Z.pass,
        };
        activeBeatHasTransfer = true;
        activeBeatMoved = true;
        movedSet.add(a);
        movedSet.add(b);
        lastPassFrom = a;
        lastPassTo = b;
        lastActorJersey = b;
        lastActors = [a, b];
        lastCarrierCarriedThisPhase = false;
        transfers.push({ kind: 'pass', from: a, to: b });
        activeBeatLabels.push(raw);
        commitBeat(1.1);
        clauseFeedback.push({
          raw,
          status: 'understood',
          movedJerseys: [a, b],
          note: `Switch pass #${a} → #${b}`,
        });
        continue;
      }
    }

    // 0b. Classic "loop": "10 loops around 12"
    const loopMatch = norm.match(
      /\b([1-9]|1[0-5])\s+loops?(?:\s+(?:around|round))?\s+([1-9]|1[0-5])\b/i,
    );
    if (loopMatch) {
      const looper = Number(loopMatch[1]);
      const pivot = Number(loopMatch[2]);
      const pLoop = getHome(currentPlayers, looper);
      const pPivot = getHome(currentPlayers, pivot);
      if (pLoop && pPivot && looper !== pivot) {
        if (activeBeatMoved || activeBeatHasTransfer) commitBeat(0.95);
        const openDir = getOpenDir(pPivot.y);
        if (carrierJerseyOf(currentBall) === looper) {
          advanceLineForPass(looper, pivot);
          enforceFlatOrBackwardPass(looper, pivot);
          currentBall = ballOn(currentPlayers, pivot);
          activeBeatTransfer = {
            kind: 'pass',
            fromPlayerId: `home-${looper}`,
            toPlayerId: `home-${pivot}`,
            peakZ: DEFAULT_TRANSFER_PEAK_Z.pass,
          };
          activeBeatHasTransfer = true;
          activeBeatMoved = true;
          movedSet.add(looper);
          movedSet.add(pivot);
          lastPassFrom = looper;
          lastPassTo = pivot;
          transfers.push({ kind: 'pass', from: looper, to: pivot });
          activeBeatLabels.push(`#${looper} passes to #${pivot}`);
          commitBeat(0.85);
        }
        const curPivot = getHome(currentPlayers, pivot)!;
        setHomePos(currentPlayers, looper, curPivot.x + 0.008, curPivot.y + openDir * 0.088, 'corner');
        advanceLineForPass(pivot, looper, { receiverAlreadyMoved: true });
        enforceFlatOrBackwardPass(pivot, looper);
        currentBall = ballOn(currentPlayers, looper);
        activeBeatTransfer = {
          kind: 'pass',
          fromPlayerId: `home-${pivot}`,
          toPlayerId: `home-${looper}`,
          peakZ: DEFAULT_TRANSFER_PEAK_Z.pass,
        };
        activeBeatHasTransfer = true;
        activeBeatMoved = true;
        movedSet.add(looper);
        movedSet.add(pivot);
        lastPassFrom = pivot;
        lastPassTo = looper;
        lastActorJersey = looper;
        lastActors = [looper, pivot];
        transfers.push({ kind: 'pass', from: pivot, to: looper });
        activeBeatLabels.push(raw);
        commitBeat(1.1);
        clauseFeedback.push({
          raw,
          status: 'understood',
          movedJerseys: [looper, pivot],
          note: `Loop #${looper} around #${pivot}`,
        });
        continue;
      }
    }

    // 0c. Skip / Miss pass over a named player: "9 misses 10 to 12", "10 skips 12 to 13", "10 fires a cutout over 12 to 14"
    const skipMatch = norm.match(
      /\b([1-9]|1[0-5])\s+(?:miss(?:es)?|skips?|(?:fires?|throws?|plays?|sends?|passes?)\s+(?:a\s+)?(?:skip|miss|cutout)(?:\s+pass)?(?:\s+over)?)\s+(?:over\s+)?([1-9]|1[0-5])\s+(?:to|and\s+(?:hits?|finds?|plays?|passes?\s+to))\s+([1-9]|1[0-5])\b/i,
    );
    if (skipMatch) {
      const passFrom = Number(skipMatch[1]);
      const skipped = Number(skipMatch[2]);
      const passTo = Number(skipMatch[3]);
      if (passFrom !== passTo && getHome(currentPlayers, passFrom) && getHome(currentPlayers, passTo)) {
        if (activeBeatMoved || activeBeatHasTransfer) commitBeat(0.95);
        advanceLineForPass(passFrom, passTo);
        const flatFixed = enforceFlatOrBackwardPass(passFrom, passTo);
        currentBall = ballOn(currentPlayers, passTo);
        activeBeatTransfer = {
          kind: 'pass',
          fromPlayerId: `home-${passFrom}`,
          toPlayerId: `home-${passTo}`,
          peakZ: 0.14,
        };
        activeBeatHasTransfer = true;
        activeBeatMoved = true;
        movedSet.add(passFrom);
        movedSet.add(passTo);
        lastPassFrom = passFrom;
        lastPassTo = passTo;
        lastActorJersey = passTo;
        lastActors = [passTo];
        lastCarrierCarriedThisPhase = false;
        transfers.push({ kind: 'pass', from: passFrom, to: passTo });
        activeBeatLabels.push(raw);
        commitBeat(1.0);
        pushLawNote(`Skip pass #${passFrom}→#${passTo} (missed #${skipped})`);
        clauseFeedback.push({
          raw,
          status: 'understood',
          movedJerseys: [passFrom, passTo],
          note: `Skip pass #${passFrom} → #${passTo} (over #${skipped})${flatFixed ? ' · kept flat' : ''}`,
        });
        continue;
      }
    }

    // 1. Lineout "off the top" shorthand
    if (
      isOffTheTopLine(norm) &&
      !new RegExp(`\\b([1-9]|1[0-5])\\s+(?:${TRANSFER_VERB_RE})\\b`, 'i').test(norm)
    ) {
      const receiver = entry.forcedJersey ?? extractJerseys(norm)[0] ?? 9;
      const source = lineoutJumper ?? carrierJerseyOf(currentBall);
      if (source && source !== receiver) {
        const sp = getHome(currentPlayers, source);
        const rp = getHome(currentPlayers, receiver);
        if (sp && rp) {
          if (activeBeatMoved || activeBeatHasTransfer) commitBeat(0.95);
          advanceLineForPass(source, receiver, { keepPasserStatic: true });
          const curSource = getHome(currentPlayers, source)!;
          const curReceiver = getHome(currentPlayers, receiver)!;
          if (curReceiver.x > curSource.x - 0.01) {
            setHomePos(currentPlayers, receiver, curSource.x - 0.025, curReceiver.y);
          }
          currentBall = ballOn(currentPlayers, receiver);
          activeBeatTransfer = {
            kind: 'pass',
            fromPlayerId: `home-${source}`,
            toPlayerId: `home-${receiver}`,
            peakZ: 0.14,
          };
          activeBeatHasTransfer = true;
          activeBeatMoved = true;
          movedSet.add(source);
          movedSet.add(receiver);
          lastPassFrom = source;
          lastPassTo = receiver;
          lastActorJersey = receiver;
          lastActors = [receiver];
          lastCarrierCarriedThisPhase = false;
          transfers.push({ kind: 'pass', from: source, to: receiver });
          activeBeatLabels.push(raw);
          commitBeat(0.9);
          clauseFeedback.push({
            raw,
            status: 'understood',
            movedJerseys: [source, receiver],
            note: `Off the top #${source} → #${receiver}`,
          });
          continue;
        }
      }
    }

    // 1b. Driving Maul
    if (isMaulLine(norm)) {
      const explicitJs = entry.forcedJersey ? [entry.forcedJersey] : extractJerseys(norm);
      const maulPack =
        explicitJs.length > 0
          ? explicitJs
          : getNearestForwards(currentPlayers, currentBall.x, currentBall.y, 4);
      const carrier = carrierJerseyOf(currentBall) ?? maulPack[0];
      const explicitMeters = extractMeters(norm, meters);
      const driveX = explicitMeters ? explicitMeters * METER_TO_X : 0.048;
      const baseX = clampPitchX(currentBall.x + driveX);
      const baseY = currentBall.y;
      maulPack.forEach((j, idx) => {
        const offsetX = idx === 0 ? -0.01 : idx === 1 ? -0.024 : -0.036;
        const offsetY = (idx % 2 === 0 ? 1 : -1) * (idx < 2 ? 0.016 : 0.03);
        setHomePos(currentPlayers, j, baseX + offsetX, baseY + offsetY);
        movedSet.add(j);
      });
      if (carrier) {
        currentBall = ballOn(currentPlayers, maulPack[maulPack.length - 1] ?? carrier);
        lastActorJersey = carrier;
      }
      lastActors = [...maulPack];
      activeBeatMoved = true;
      activeBeatLabels.push(raw);
      clauseFeedback.push({
        raw,
        status: 'understood',
        movedJerseys: [...maulPack],
        note: `Driving maul forward (${maulPack.map((j) => `#${j}`).join(', ')})`,
      });
      continue;
    }

    // 2. Kick (with optional target jersey or touchline)
    const kickToMatch = norm.match(
      /\b([1-9]|1[0-5])\s+(?:kicks?|grubbers?|chips?|punts?|bombs?|boots?|box[\s-]?kicks?)(?:\s+(?:deep|high|forward|left|right|wide|cross[\s-]?field|blind|open|__DIR_BLIND__|__DIR_OPEN__))?(?:\s+to)?\s+([1-9]|1[0-5])\b/i,
    );
    const soloKickMatch = norm.match(
      /\b([1-9]|1[0-5])?\s*(?:kicks?|grubbers?|chips?(?:\s+and\s+chase)?|punts?|bombs?|boots?|exits?|clearing\s+kick|box[\s-]?kicks?|up\s+and\s+under|garryowen|__KICK5022__)\b/i,
    );
    if (isKickLine(norm) && (kickToMatch || soloKickMatch)) {
      if (activeBeatMoved || activeBeatHasTransfer) commitBeat(1.0);
      const kicker =
        (kickToMatch && Number(kickToMatch[1])) ||
        (soloKickMatch?.[1] && Number(soloKickMatch[1])) ||
        entry.forcedJersey ||
        carrierJerseyOf(currentBall) ||
        lastActorJersey;
      const target = kickToMatch ? Number(kickToMatch[2]) : null;
      const explicitMeters = extractMeters(norm, meters);

      if (kicker) {
        movedSet.add(kicker);
        const kp = getHome(currentPlayers, kicker);
        if (kp) {
          const kickDistX = explicitMeters
            ? explicitMeters * METER_TO_X
            : /__KICK5022__|clearing|exit/i.test(norm)
              ? 0.24
              : 0.16;
          const tx = target ? (getHome(currentPlayers, target)?.x ?? kp.x + kickDistX) : kp.x + kickDistX;
          let ty = target ? (getHome(currentPlayers, target)?.y ?? kp.y) : kp.y;
          if (!target) {
            if (isLeftLine(norm)) ty -= 0.12;
            else if (isRightLine(norm)) ty += 0.12;
            else if (isBlindLine(norm)) ty += getBlindDir(kp.y) * 0.14;
            else if (isOpenLine(norm) || isWideLine(norm)) ty += getOpenDir(kp.y) * 0.14;
            else if (/\btouch\b|__KICK5022__/i.test(norm)) ty = tram5Y(kp.y);
          }
          currentBall = {
            x: clampPitchX(tx),
            y: clampPitchY(ty),
            carrierId: target ? `home-${target}` : null,
          };
          const movedList = target ? [kicker, target] : [kicker];
          if (target) {
            movedSet.add(target);
            lastActorJersey = target;
            lastActors = [target];
          } else {
            lastActorJersey = kicker;
            lastActors = [kicker];
          }
          activeBeatTransfer = {
            kind: 'kick',
            fromPlayerId: `home-${kicker}`,
            toPlayerId: target ? `home-${target}` : null,
            peakZ: DEFAULT_TRANSFER_PEAK_Z.kick,
          };
          activeBeatHasTransfer = true;
          activeBeatMoved = true;
          activeBeatLabels.push(raw);
          transfers.push({ kind: 'kick', from: kicker, to: target });
          commitBeat(1.45);
          clauseFeedback.push({
            raw,
            status: 'understood',
            movedJerseys: movedList,
            note: target ? `Kick #${kicker} → #${target}` : `Kick from #${kicker}`,
          });
          continue;
        }
      }
    }

    // 3. Pass / Lineout throw between two explicit jerseys (or implicit carrier -> receiver)
    const forwardPairRe = new RegExp(
      `\\b([1-9]|1[0-5])\\s+(?:${TRANSFER_VERB_RE})(?:\\s+(?:a\\s+)?(?:the\\s+)?(?:ball|it|flat\\s+ball|short\\s+ball|pop\\s+pass|pop|screen\\s+pass|screen|backdoor\\s+pass|backdoor|tip-on|skip\\s+pass|miss\\s+pass|no-look\\s+pass|no-look|cutout))?(?:\\s+behind\\s+(?:his|the)?\\s*back|\\s+out\\s+(?:the\\s+)?back|\\s+short|\\s+wide|\\s+long|\\s+flat|\\s+backdoor|\\s+screen|\\s+behind\\s+(?:[1-9]|1[0-5])|\\s+off\\s+the\\s+top)?(?:\\s+(?:to|at))?\\s+([1-9]|1[0-5])\\b`,
      'i',
    );
    const shortToPairRe = /\b([1-9]|1[0-5])\s+to\s+([1-9]|1[0-5])\b/i;
    const receivePairRe =
      /\b([1-9]|1[0-5])\s+(?:gets?|receives?|takes?|catches?)(?:\s+(?:the\s+)?ball|\s+it)?(?:\s+off\s+the\s+top)?\s+(?:off|from)\s+([1-9]|1[0-5])\b/i;
    const forcedTransferRe = new RegExp(
      `^\\s*(?:${TRANSFER_VERB_RE})(?:\\s+(?:a\\s+)?(?:the\\s+)?(?:ball|it|flat\\s+ball|short\\s+ball|pop|screen|backdoor|tip-on))?(?:\\s+behind\\s+(?:his|the)?\\s*back|\\s+out\\s+(?:the\\s+)?back|\\s+behind\\s+(?:[1-9]|1[0-5]))?(?:\\s+(?:to|at))?\\s+([1-9]|1[0-5])\\b`,
      'i',
    );

    const fpMatch = norm.match(forwardPairRe);
    const recMatch = norm.match(receivePairRe);
    const toMatch = norm.match(shortToPairRe);
    const implicitCarrier: number | null =
      carrierJerseyOf(currentBall) ?? lastPassTo ?? lastActorJersey;
    const forcedMatch: RegExpMatchArray | null =
      entry.forcedJersey || (implicitCarrier && !fpMatch && !recMatch && !toMatch)
        ? norm.match(forcedTransferRe)
        : null;

    let passFrom: number | null = null;
    let passTo: number | null = null;
    const isThrow = /\bthrows?\b/i.test(norm);

    if (fpMatch) {
      passFrom = Number(fpMatch[1]);
      passTo = Number(fpMatch[2]);
    } else if (recMatch) {
      passTo = Number(recMatch[1]);
      passFrom = Number(recMatch[2]);
    } else if (forcedMatch) {
      passFrom = entry.forcedJersey ?? implicitCarrier;
      passTo = Number(forcedMatch[1]);
    } else if (toMatch && !isCleanOrSupportLine(norm) && !isForwardLine(norm)) {
      passFrom = Number(toMatch[1]);
      passTo = Number(toMatch[2]);
    }

    if (passFrom && passTo && passFrom !== passTo) {
      if (activeBeatMoved || activeBeatHasTransfer) commitBeat(0.95);
      const fromP = getHome(currentPlayers, passFrom);
      const toP = getHome(currentPlayers, passTo);
      if (fromP && toP) {
        let extraNote = '';
        if (isThrow) {
          if (Math.abs(toP.x - fromP.x) > 0.01) {
            setHomePos(currentPlayers, passTo, fromP.x, toP.y);
            pushLawNote(`Straight throw #${passFrom}→#${passTo}`);
            extraNote = ' (straight lineout throw)';
          }
        } else {
          let hasExplicitCatchSpot = false;
          const behindRef = norm.match(/\bbehind\s+([1-9]|1[0-5])\b/i);
          if (behindRef && Number(behindRef[1]) !== passTo && Number(behindRef[1]) !== passFrom) {
            const decoyP = getHome(currentPlayers, Number(behindRef[1]));
            if (decoyP) {
              setHomePos(
                currentPlayers,
                passTo,
                Math.min(fromP.x - 0.012, decoyP.x - 0.036),
                decoyP.y + getOpenDir(decoyP.y) * 0.035,
              );
              hasExplicitCatchSpot = true;
              extraNote = ` behind #${behindRef[1]}`;
            }
          } else if (/\b(?:screen|backdoor|out\s+(?:the\s+)?back)\b/i.test(norm)) {
            setHomePos(
              currentPlayers,
              passTo,
              Math.min(fromP.x - 0.022, toP.x),
              toP.y + getOpenDir(fromP.y) * 0.018,
            );
            hasExplicitCatchSpot = true;
            extraNote = ' (backdoor/screen)';
          }
          if (isVacuumLine(norm)) {
            const curTo = getHome(currentPlayers, passTo)!;
            setHomePos(currentPlayers, passTo, curTo.x, tram15Y(fromP.y, true));
            extraNote += ' in vacuum';
          }
          advanceLineForPass(passFrom, passTo, { receiverAlreadyMoved: hasExplicitCatchSpot });
          const wasFlattened = enforceFlatOrBackwardPass(passFrom, passTo);
          if (wasFlattened) extraNote += ' · kept flat';
        }

        // Ball-in-the-air early support flow
        const upcomingCleaners = lookAheadCleaners(clauseIdx);
        const catchPos = getHome(currentPlayers, passTo)!;
        for (const cj of upcomingCleaners) {
          if (cj === passFrom || cj === passTo) continue;
          const cp = getHome(currentPlayers, cj);
          if (!cp) continue;
          setHomePos(
            currentPlayers,
            cj,
            cp.x + (catchPos.x - cp.x) * 0.45,
            cp.y + (catchPos.y - cp.y) * 0.45,
          );
          movedSet.add(cj);
        }

        currentBall = ballOn(currentPlayers, passTo);
        const kind: BallTransfer['kind'] = isThrow ? 'throw' : 'pass';
        activeBeatTransfer = {
          kind,
          fromPlayerId: `home-${passFrom}`,
          toPlayerId: `home-${passTo}`,
          peakZ: DEFAULT_TRANSFER_PEAK_Z[kind],
        };
        activeBeatHasTransfer = true;
        activeBeatMoved = true;
        movedSet.add(passFrom);
        movedSet.add(passTo);
        lastPassFrom = passFrom;
        lastPassTo = passTo;
        lastActorJersey = passTo;
        lastActors = [passTo];
        lastCarrierCarriedThisPhase = false;
        transfers.push({ kind, from: passFrom, to: passTo });
        activeBeatLabels.push(raw);
        commitBeat(isThrow ? 1.05 : 0.95);

        // If the SAME clause also says "to set up a ruck / into contact / goes to ground",
        // add the carry-and-ruck beat right after the catch and reload #9!
        if (isRuckSetupPhrase(norm)) {
          const recPos = getHome(currentPlayers, passTo)!;
          executeRuckContact(passTo, recPos.x + 0.056, recPos.y);
          reloadScrumHalfBehindRuck(currentBall.x, currentBall.y);
          activeBeatLabels.push(`#${passTo} sets ruck`);
          commitBeat(1.0);
          pushLawNote(`#${passTo} carried into contact & set ruck`);
          extraNote += ' + sets ruck';
        }

        clauseFeedback.push({
          raw,
          status: 'understood',
          movedJerseys: [passFrom, passTo],
          note: `${isThrow ? 'Throw' : 'Pass'} #${passFrom} → #${passTo}${extraNote}`,
        });
        continue;
      }
    }

    // 4. Clean / Ruck clause OR general movement clause
    const subjectPart = entry.forcedJersey
      ? ''
      : norm.replace(
          /\b(?:behind|outside|inside|left\s+of|right\s+of|in\s+front\s+of|next\s+to|beside|short\s+off|off|around|round)\s+(?:the\s+)?([1-9]|1[0-5])\b/gi,
          ' ',
        );
    let targetJerseys = entry.forcedJersey ? [entry.forcedJersey] : extractJerseys(subjectPart);

    // Implicit subject fallback: clause starts with a rugby verb (e.g., "hits the line", "sets a ruck", "sweeps blind")
    if (
      targetJerseys.length === 0 &&
      (isForwardLine(norm) ||
        isBackLine(norm) ||
        isBlindLine(norm) ||
        isOpenLine(norm) ||
        isWideLine(norm) ||
        isInsideLine(norm) ||
        isCornerWrapLine(norm) ||
        isRuckSetupPhrase(norm))
    ) {
      const implicit = carrierJerseyOf(currentBall) ?? lastPassTo ?? lastActorJersey;
      if (implicit) targetJerseys = [implicit];
    }

    if (targetJerseys.length === 0) {
      clauseFeedback.push({
        raw,
        status: 'unrecognized',
        movedJerseys: [],
        note: 'No player # or unit matched (try e.g. "9 plays 10", "locks clean", or "10, 13, 15 sweep blind").',
      });
      continue;
    }

    if (isCleanOrSupportLine(norm)) {
      const carrier = carrierJerseyOf(currentBall);
      if (carrier !== null && !lastCarrierCarriedThisPhase && lastPassTo === carrier) {
        const cp = getHome(currentPlayers, carrier)!;
        const contactY = isVacuumLine(norm) ? tram15Y(cp.y, true) : cp.y;
        executeRuckContact(carrier, cp.x + 0.056, contactY);
        pushLawNote(`#${carrier} carried into contact & set ruck`);
      } else if (carrier !== null && !ruckFormedThisPhase) {
        const cp = getHome(currentPlayers, carrier)!;
        currentBall = {
          x: clampPitchX(cp.x + 0.01),
          y: cp.y,
          carrierId: null,
        };
        ruckFormedThisPhase = true;
      }

      for (const j of targetJerseys) {
        placeCleanerThroughGate(j, currentBall.x, currentBall.y);
      }
      if (ruckFormedThisPhase) {
        reloadScrumHalfBehindRuck(currentBall.x, currentBall.y);
        pushLawNote(`${targetJerseys.map((j) => `#${j}`).join(', ')} entered through gate`);
      }
      lastActors = [...targetJerseys];
      lastActorJersey = targetJerseys[targetJerseys.length - 1];
      activeBeatMoved = true;
      activeBeatLabels.push(raw);
      clauseFeedback.push({
        raw,
        status: 'understood',
        movedJerseys: [...targetJerseys],
        note: `Cleanout through gate (${targetJerseys.map((j) => `#${j}`).join(', ')})`,
      });
      continue;
    }

    // 5. General movement clause for named jerseys
    const carrier = carrierJerseyOf(currentBall);
    if (
      activeBeatMoved &&
      carrier !== null &&
      targetJerseys.includes(carrier) &&
      isForwardLine(norm)
    ) {
      commitBeat(1.0);
    }

    const movedHere: number[] = [];
    const descs: string[] = [];
    for (const j of targetJerseys) {
      const res = applyMovementToJersey(j, norm, raw, meters);
      if (res.moved) {
        movedHere.push(j);
        if (res.desc && !descs.includes(res.desc)) descs.push(res.desc);
      }
    }

    if (movedHere.length > 0) {
      activeBeatMoved = true;
      activeBeatLabels.push(raw);
      lastActors = [...movedHere];
      lastActorJersey = movedHere[movedHere.length - 1];
      clauseFeedback.push({
        raw,
        status: 'understood',
        movedJerseys: movedHere,
        note: `${movedHere.map((j) => `#${j}`).join(', ')}: ${descs.join(' · ') || 'moved'}`,
      });
    } else {
      clauseFeedback.push({
        raw,
        status: 'partial',
        movedJerseys: [],
        note: `Spotted ${targetJerseys.map((j) => `#${j}`).join(', ')}, but no action matched (add e.g. "runs 5m", "cleans", "sweeps blind", "passes to 12").`,
      });
    }
  }

  commitBeat(1.1);

  const movedJerseys = Array.from(movedSet).sort((a, b) => a - b);
  const missedClauses = clauseFeedback.filter((c) => c.status !== 'understood');

  if (steps.length === 0) {
    const cleanedPlayerNotes: Record<string, string> = {};
    for (const [k, v] of Object.entries(playerInstructions)) {
      if (v.trim().length > 0) cleanedPlayerNotes[k] = v.trim().slice(0, 200);
    }
    const fallbackStep: PlayStep = {
      id: `phase-${phaseNumber}-manual-${Date.now()}`,
      label: buildStepLabel(phaseNumber, trimmedDesc, `Phase ${phaseNumber}`),
      durationSec: 1.4,
      players: clonePlayers(prevStep.players),
      ball: { ...prevStep.ball },
      ballTransfer: null,
      drawings: [],
      ...(trimmedDesc ? { notes: trimmedDesc.slice(0, 600) } : {}),
      ...(Object.keys(cleanedPlayerNotes).length > 0 ? { playerNotes: cleanedPlayerNotes } : {}),
    };
    const hasAnyInput = trimmedDesc.length > 0 || Object.keys(cleanedPlayerNotes).length > 0;
    return {
      steps: [fallbackStep],
      movedJerseys: [],
      transfers: [],
      summary: hasAnyInput
        ? 'Notes saved. No player movement matched.'
        : `Phase ${phaseNumber} added — drag players & ball into place.`,
      warning: hasAnyInput
        ? 'Include player numbers or units (like "locks", "back row", "midfield") plus actions (like "clean", "sweep blind", "passes to 12") — or drag players directly.'
        : null,
      clauses: clauseFeedback,
      voiceCorrections,
    };
  }

  const movedText = movedJerseys.map((j) => `#${j}`).join(', ');
  const transferText = transfers
    .filter((t) => t.kind !== 'carry')
    .map((t) => {
      const label = t.kind === 'kick' ? 'Kick' : t.kind === 'throw' ? 'Throw' : 'Pass';
      return t.to ? `${label} #${t.from}→#${t.to}` : `${label} #${t.from}`;
    })
    .join(' · ');

  const parts = [`Moved ${movedText}`];
  if (transferText) parts.push(transferText);
  if (lawNotes.length > 0) parts.push(lawNotes.join(' · '));
  else parts.push('Unmentioned players stayed put.');

  const warning =
    missedClauses.length > 0
      ? `Couldn't match ${missedClauses.length} phrase${missedClauses.length === 1 ? '' : 's'}: ${missedClauses
          .map((c) => `"${c.raw}"`)
          .join(', ')}. See the breakdown below to adjust or drag those players.`
      : null;

  return {
    steps,
    movedJerseys,
    transfers,
    summary: parts.join(' · '),
    warning,
    clauses: clauseFeedback,
    voiceCorrections,
  };
}
