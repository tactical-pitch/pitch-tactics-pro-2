import React, { useEffect, useState } from 'react';
import { Monitor, PlusCircle, Shield, User, Users, Wand2 } from 'lucide-react';
import { unlockAudio } from '../lib/audio';
import type { TeamSide, UserRole } from '../shared/types';
import { FullScreenButton } from './FullScreenButton';

interface TakenJerseyInfo {
  team: TeamSide;
  jersey: number;
  name: string | null;
}

interface RoomSummary {
  pin: string;
  twoTeams: boolean;
  playersPerTeam: number;
  memberCount: number;
  takenJerseys: TakenJerseyInfo[];
}

interface JoinModalProps {
  initialPin?: string;
  compact?: boolean;
  errorMessage?: string | null;
  onJoin: (params: {
    pin: string;
    createRoom?: boolean;
    name: string;
    role: UserRole;
    passcode?: string;
    team: TeamSide | null;
    jersey: number | null;
  }) => void;
  onClearError?: () => void;
  onHostTv?: () => void;
  onEnterFullscreen?: () => void;
  onOpenDesigner?: () => void;
}

export const JoinModal: React.FC<JoinModalProps> = ({
  initialPin = '',
  compact = false,
  errorMessage = null,
  onJoin,
  onClearError,
  onHostTv,
  onEnterFullscreen,
  onOpenDesigner,
}) => {
  const [pin, setPin] = useState(initialPin.toUpperCase());
  const [createNewRoom, setCreateNewRoom] = useState(false);
  const [name, setName] = useState('');
  const [role, setRole] = useState<UserRole>('player');
  const [passcode, setPasscode] = useState('');
  const [team, setTeam] = useState<TeamSide | null>('home');
  const [jersey, setJersey] = useState<number | null>(10);
  const [roomSummary, setRoomSummary] = useState<RoomSummary | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

  useEffect(() => {
    if (initialPin) {
      setPin(initialPin.toUpperCase());
    }
  }, [initialPin]);

  useEffect(() => {
    const clean = pin.trim().toUpperCase();
    if (clean.length !== 6) {
      setRoomSummary(null);
      setLookupError(null);
      return;
    }

    let cancelled = false;
    fetch(`/api/room/${encodeURIComponent(clean)}`)
      .then(async (res) => {
        if (!res.ok) {
          throw new Error('Room not active yet');
        }
        return (await res.json()) as RoomSummary;
      })
      .then((data) => {
        if (cancelled) return;
        setRoomSummary(data);
        setLookupError(null);
        if (!data.twoTeams && team === 'away') {
          setTeam('home');
        }
        if (jersey !== null && jersey > data.playersPerTeam) {
          setJersey(1);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRoomSummary(null);
          setLookupError('Room PIN not found yet');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [pin, team, jersey]);

  const twoTeams = roomSummary ? roomSummary.twoTeams : true;
  const maxPlayers = roomSummary ? roomSummary.playersPerTeam : 15;

  const isJerseyTaken = (t: TeamSide, j: number): TakenJerseyInfo | undefined =>
    roomSummary?.takenJerseys.find((item) => item.team === t && item.jersey === j);

  // Auto-select first open jersey if current one is taken
  useEffect(() => {
    if (!roomSummary || team === null || jersey === null) return;
    if (!isJerseyTaken(team, jersey)) return;
    for (let j = 1; j <= roomSummary.playersPerTeam; j++) {
      if (!isJerseyTaken(team, j)) {
        setJersey(j);
        return;
      }
    }
    setTeam(null);
    setJersey(null);
  }, [roomSummary]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    unlockAudio();
    onEnterFullscreen?.();
    onClearError?.();
    const cleanPin = pin.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    const isCoachCreating = role === 'coach' && createNewRoom;
    if (isCoachCreating && cleanPin.length > 0 && cleanPin.length !== 6) return;
    if (!isCoachCreating && cleanPin.length !== 6) return;
    onJoin({
      pin: cleanPin,
      createRoom: isCoachCreating,
      name: name.trim() || (role === 'coach' ? 'Coach' : 'Player'),
      role,
      passcode: role === 'coach' ? passcode : undefined,
      team,
      jersey,
    });
  };

  const cleanPin = pin.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const isCoachCreating = role === 'coach' && createNewRoom;
  const hasPartialCustomPin = isCoachCreating && cleanPin.length > 0 && cleanPin.length < 6;

  return (
    <form
      onSubmit={handleSubmit}
      className={`w-full h-full bg-[#F8FAFC] text-[#0F172A] flex flex-col justify-between overflow-y-auto ${
        compact ? 'p-3 gap-2.5' : 'p-5 sm:p-6 gap-4 max-w-2xl mx-auto rounded-2xl bg-white border border-[#E2E8F0] shadow-[0_8px_30px_-12px_rgba(15,23,42,0.12)]'
      }`}
    >
      {/* Header Row with CN obsidian logo plinth — stacked cleanly on portrait/Android phones */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 bg-white border border-[#E2E8F0] rounded-2xl px-3.5 py-2.5 shrink-0 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-2 w-full sm:w-auto">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="bg-[#181818] px-2.5 py-1 rounded-lg flex items-center shrink-0">
              <img
                src="/assets/aistudio/CN_Coach_Neps_Logo__1__733d1d79.png"
                alt="Pitch Tactics"
                className={compact ? 'h-5 w-auto object-contain' : 'h-7 w-auto object-contain'}
              />
            </div>
            {roomSummary && (
              <span className="inline-flex items-center gap-1 font-mono-tabular text-xs font-semibold text-[#0F172A]">
                <Users className="w-3.5 h-3.5 text-[#1A6FC4]" />
                {roomSummary.memberCount}
              </span>
            )}
          </div>
          {!compact && (
            <div className="flex flex-wrap items-center justify-end gap-1.5 sm:hidden">
              <FullScreenButton compact showInstallOption />
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:justify-end text-xs text-[#475569]">
          {!compact && (
            <div className="hidden sm:flex sm:flex-wrap sm:items-center sm:gap-2">
              <FullScreenButton compact showInstallOption />
            </div>
          )}
          {(onOpenDesigner || onHostTv) && (
            <div
              className={`grid gap-2 w-full sm:w-auto sm:flex sm:flex-wrap sm:items-center ${
                onOpenDesigner && onHostTv ? 'grid-cols-2' : 'grid-cols-1'
              }`}
            >
              {onOpenDesigner && (
                <button
                  type="button"
                  onClick={() => {
                    unlockAudio();
                    onOpenDesigner();
                  }}
                  className="min-h-10 sm:h-9 px-3 py-1.5 rounded-xl bg-[#EBF4FE] border border-[#62A9F1] hover:bg-[#DBEAFE] text-xs font-bold text-[#0F172A] flex items-center justify-center gap-1.5 text-center leading-tight cursor-pointer transition-colors"
                >
                  <Wand2 className="w-3.5 h-3.5 text-[#1A6FC4] shrink-0" />
                  <span>Play Designer</span>
                </button>
              )}
              {onHostTv && (
                <button
                  type="button"
                  onClick={() => {
                    unlockAudio();
                    onEnterFullscreen?.();
                    onHostTv();
                  }}
                  className="min-h-10 sm:h-9 px-3 py-1.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#EBF4FE] text-xs font-semibold text-[#0F172A] flex items-center justify-center gap-1.5 text-center leading-tight cursor-pointer transition-colors"
                >
                  <Monitor className="w-3.5 h-3.5 text-[#1A6FC4] shrink-0" />
                  <span>Host TV Screen</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Main Responsive Two-Column Form Grid */}
      <div
        className={`grid gap-3 ${compact ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 md:grid-cols-2'}`}
      >
        {/* Left Column: PIN, Name, Role */}
        <div className="flex flex-col gap-2.5 bg-white border border-[#E2E8F0] rounded-2xl p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                {isCoachCreating ? 'Custom PIN (optional)' : 'Room PIN'}
              </label>
              <input
                type="text"
                value={pin}
                maxLength={6}
                required={!isCoachCreating}
                onChange={(e) => {
                  onClearError?.();
                  setPin(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''));
                }}
                placeholder={isCoachCreating ? 'AUTO' : '6-CHAR'}
                className="w-full h-10 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] focus:bg-white focus:border-[#1A6FC4] focus:ring-2 focus:ring-[#62A9F1]/30 focus:outline-none font-mono-tabular text-sm font-bold tracking-widest text-[#0F172A] uppercase placeholder:text-[#94A3B8]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                Short Name (max 14)
              </label>
              <input
                type="text"
                value={name}
                maxLength={14}
                required
                onChange={(e) => setName(e.target.value.slice(0, 14))}
                placeholder="e.g. Siya"
                className="w-full h-10 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] focus:bg-white focus:border-[#1A6FC4] focus:ring-2 focus:ring-[#62A9F1]/30 focus:outline-none text-sm text-[#0F172A] placeholder:text-[#94A3B8]"
              />
            </div>
          </div>

          {/* Role Toggle */}
          <div>
            <span className="block text-[11px] font-semibold text-[#475569] mb-1">Role</span>
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#F1F5F9]">
              <button
                type="button"
                onClick={() => {
                  onClearError?.();
                  setRole('player');
                }}
                className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all whitespace-nowrap cursor-pointer ${
                  role === 'player'
                    ? 'bg-white text-[#0F172A] shadow-[0_1px_3px_rgba(15,23,42,0.1)]'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <User className={`w-3.5 h-3.5 ${role === 'player' ? 'text-[#1A6FC4]' : ''}`} />
                Player
              </button>
              <button
                type="button"
                onClick={() => {
                  onClearError?.();
                  setRole('coach');
                }}
                className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all whitespace-nowrap cursor-pointer ${
                  role === 'coach'
                    ? 'bg-white text-[#0F172A] shadow-[0_1px_3px_rgba(15,23,42,0.1)]'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <Shield className={`w-3.5 h-3.5 ${role === 'coach' ? 'text-[#1A6FC4]' : ''}`} />
                Coach
              </button>
            </div>
          </div>

          {role === 'coach' && (
            <div className="flex flex-col gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                  Coach Passcode
                </label>
                <input
                  type="password"
                  value={passcode}
                  required
                  onChange={(e) => {
                    onClearError?.();
                    setPasscode(e.target.value);
                  }}
                  placeholder="Enter coach passcode"
                  className="w-full h-10 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] focus:bg-white focus:border-[#1A6FC4] focus:ring-2 focus:ring-[#62A9F1]/30 focus:outline-none font-mono-tabular text-sm text-[#0F172A] placeholder:text-[#94A3B8]"
                />
              </div>

              {!compact && (
                <button
                  type="button"
                  onClick={() => {
                    onClearError?.();
                    setCreateNewRoom((prev) => !prev);
                  }}
                  className={`h-9 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    createNewRoom
                      ? 'bg-[#EBF4FE] text-[#1558B0] border-[#62A9F1]'
                      : 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1] hover:border-[#62A9F1]'
                  }`}
                >
                  <PlusCircle className="w-3.5 h-3.5 text-[#1A6FC4]" />
                  {createNewRoom
                    ? 'Creating New Room (blank = auto PIN)'
                    : 'Or Create New Room PIN from Phone'}
                </button>
              )}
            </div>
          )}

          {(errorMessage || (!isCoachCreating && lookupError) || hasPartialCustomPin) && (
            <p className="text-xs text-[#DC2626] font-medium" role="alert">
              {errorMessage ||
                (hasPartialCustomPin
                  ? 'Custom PIN must be 6 letters/numbers, or leave blank for auto.'
                  : lookupError)}
            </p>
          )}
          {!errorMessage && isCoachCreating && !hasPartialCustomPin && (
            <p
              className={`text-xs font-medium ${
                cleanPin.length === 6
                  ? roomSummary
                    ? 'text-[#1A6FC4]'
                    : 'text-[#15803D]'
                  : 'text-[#64748B]'
              }`}
            >
              {cleanPin.length === 6
                ? roomSummary
                  ? `Room ${cleanPin} is already active — you will join it.`
                  : `Custom PIN ${cleanPin} is available.`
                : 'Leave Custom PIN blank to auto-generate, or enter 6 letters/numbers.'}
            </p>
          )}
        </div>

        {/* Right Column: Team & Jersey Selection */}
        <div className="flex flex-col gap-2 bg-white border border-[#E2E8F0] rounded-2xl p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#475569]">Team & Jersey</span>
            <button
              type="button"
              onClick={() => {
                setTeam(null);
                setJersey(null);
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap cursor-pointer ${
                jersey === null
                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                  : 'bg-[#F8FAFC] text-[#475569] border-[#CBD5E1] hover:border-[#62A9F1]'
              }`}
            >
              Observer
            </button>
          </div>

          {/* Team Selector (Player colors Light Blue & Red kept crisp) */}
          <div className={`grid gap-1.5 ${twoTeams ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <button
              type="button"
              onClick={() => {
                setTeam('home');
                if (jersey === null) setJersey(10);
              }}
              className={`h-8 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 cursor-pointer ${
                team === 'home' && jersey !== null
                  ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#3D8CE0]'
                  : 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1] hover:border-[#62A9F1]'
              }`}
            >
              <span className="w-2.5 h-2.5 rounded-full bg-[#62A9F1] border border-[#0D0D0D]/30" />
              Light Blue (L→R)
            </button>
            {twoTeams && (
              <button
                type="button"
                onClick={() => {
                  setTeam('away');
                  if (jersey === null) setJersey(10);
                }}
                className={`h-8 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 cursor-pointer ${
                  team === 'away' && jersey !== null
                    ? 'bg-[#EF4444] text-white border-[#DC2626]'
                    : 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1] hover:border-[#EF4444]'
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-full bg-[#EF4444] border border-white/80" />
                Red (R→L)
              </button>
            )}
          </div>

          {/* Jersey Grid 1..maxPlayers */}
          <div className="grid grid-cols-5 gap-1.5">
            {Array.from({ length: maxPlayers }, (_, idx) => idx + 1).map((num) => {
              const activeTeam = team ?? 'home';
              const taken = isJerseyTaken(activeTeam, num);
              const selected = jersey === num && team === activeTeam;
              return (
                <button
                  key={num}
                  type="button"
                  disabled={Boolean(taken)}
                  title={taken ? `Taken by ${taken.name ?? 'player'}` : `Jersey #${num}`}
                  onClick={() => {
                    setTeam(activeTeam);
                    setJersey(num);
                  }}
                  className={`h-9 rounded-lg font-mono-tabular text-xs font-bold border transition-colors cursor-pointer ${
                    taken
                      ? 'bg-[#F1F5F9] text-[#94A3B8] border-[#E2E8F0] cursor-not-allowed line-through'
                      : selected
                        ? activeTeam === 'away'
                          ? 'bg-[#EF4444] text-white border-[#DC2626] shadow-sm'
                          : 'bg-[#62A9F1] text-[#0D0D0D] border-[#3D8CE0] shadow-sm'
                        : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC]'
                  }`}
                >
                  #{num}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Join CTA */}
      <button
        type="submit"
        disabled={
          isCoachCreating ? hasPartialCustomPin : cleanPin.length !== 6
        }
        className="w-full h-11 rounded-xl bg-[#62A9F1] hover:bg-[#4B97E8] disabled:opacity-45 disabled:cursor-not-allowed text-[#0D0D0D] font-display font-bold text-sm transition-colors cursor-pointer shrink-0 shadow-[0_1px_2px_rgba(15,23,42,0.08)]"
      >
        {isCoachCreating
          ? cleanPin.length === 6
            ? roomSummary
              ? `Join Active Room ${cleanPin}`
              : `Create & Join Room ${cleanPin}`
            : 'Create Room & Join as Coach'
          : 'Join Live Pitch Room'}
      </button>
    </form>
  );
};
