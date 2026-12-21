import { sanitizeTacticalPlay } from '../shared/plays';
import type { PlaybookEnvelope, TacticalPlay } from '../shared/types';

const STORAGE_KEY = 'pitch-tactics-plays.v2';

export function loadLocalCustomPlays(): TacticalPlay[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Partial<PlaybookEnvelope> | TacticalPlay[];
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.plays) ? parsed.plays : [];
    return list
      .map((item) => sanitizeTacticalPlay(item))
      .filter((p): p is TacticalPlay => p !== null && p.source === 'custom');
  } catch {
    return [];
  }
}

export function saveLocalCustomPlays(plays: TacticalPlay[]): void {
  if (typeof window === 'undefined') return;
  try {
    const customOnly = plays.filter((p) => p.source === 'custom');
    const envelope: PlaybookEnvelope = {
      version: 2,
      updatedAt: new Date().toISOString(),
      plays: customOnly,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(envelope));
  } catch {
    // Ignore quota errors gracefully
  }
}
