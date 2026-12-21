import React, { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Cloud,
  CloudDownload,
  CloudUpload,
  Download,
  LogOut,
  Pencil,
  Play,
  Radio,
  RefreshCw,
  Save,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  DriveAuthError,
  initDriveAuth,
  readPlaybookFromDrive,
  signInToGoogleDrive,
  signOutFromGoogleDrive,
  writePlaybookToDrive,
} from '../lib/googleDrive';
import { loadLocalCustomPlays, saveLocalCustomPlays } from '../lib/playStorage';
import { exportPlayToVideo } from '../lib/videoExporter';
import { LINEOUT_NUMBERS } from '../shared/formations';
import {
  buildReplayFramesFromPlay,
  BUILTIN_PLAYS,
  createPlayFromRoomState,
  FORMATION_LABELS,
  getCategoryFromFormation,
  mergePlaybooks,
  remapPlayToAnchor,
  ZONE_LABELS,
} from '../shared/plays';
import type {
  ClientMessage,
  FieldZone,
  FormationType,
  LineoutSize,
  PlayCategory,
  RoomConfig,
  RoomStatePayload,
  TacticalPlay,
  UserRole,
} from '../shared/types';
import { MiniPlayPreview } from './MiniPlayPreview';
import { PlayConfirmDialog } from './PlayConfirmDialog';
import { PlayDesignerModal } from './PlayDesignerModal';
import { PlaySequenceModal } from './PlaySequenceModal';

interface PlaysDrawerProps {
  roomState: RoomStatePayload;
  selfClientId: string | null;
  role: UserRole;
  send: (msg: ClientMessage) => void;
  onClose: () => void;
}

type FilterTab = 'all' | 'scrum' | 'lineout' | 'kickoff' | 'open_play' | 'dropouts' | 'custom';

const FILTER_TABS: Array<{ value: FilterTab; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'scrum', label: 'Scrum' },
  { value: 'lineout', label: 'Lineout' },
  { value: 'kickoff', label: 'Kick-off / Restart' },
  { value: 'open_play', label: 'Open Play' },
  { value: 'dropouts', label: 'Dropouts' },
  { value: 'custom', label: 'Custom' },
];

const START_FORMATIONS: Array<{ value: FormationType; label: string }> = [
  { value: 'scrum_left', label: 'Scrum Left' },
  { value: 'scrum_center', label: 'Scrum Center' },
  { value: 'scrum_right', label: 'Scrum Right' },
  { value: 'lineout_left', label: 'Lineout Left' },
  { value: 'lineout_right', label: 'Lineout Right' },
  { value: 'kickoff', label: 'Kick-off' },
  { value: 'dropout_22', label: '22m Dropout' },
  { value: 'dropout_goalline', label: 'Goal Line' },
  { value: 'open_play_left', label: 'Open Left' },
  { value: 'open_play_center', label: 'Open Mid' },
  { value: 'open_play_right', label: 'Open Right' },
];

const ZONES: Array<{ value: FieldZone; label: string }> = [
  { value: 'own5', label: 'Own 5m' },
  { value: 'own22', label: 'Own 22m' },
  { value: 'own10', label: 'Own 10m' },
  { value: 'halfway', label: '50m' },
  { value: 'opp10', label: 'Opp 10m' },
  { value: 'opp22', label: 'Opp 22m' },
  { value: 'opp5', label: 'Opp 5m' },
];

const LINEOUT_SIZES: LineoutSize[] = [3, 4, 5, 6, 7];

interface ConfirmState {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => void | Promise<void>;
}

const GoogleIcon: React.FC = () => (
  <svg viewBox="0 0 48 48" className="w-4 h-4 shrink-0" aria-hidden="true">
    <path
      fill="#EA4335"
      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    />
    <path
      fill="#4285F4"
      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    />
    <path
      fill="#FBBC05"
      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    />
    <path
      fill="#34A853"
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
    />
  </svg>
);

export const PlaysDrawer: React.FC<PlaysDrawerProps> = ({
  roomState,
  selfClientId,
  role,
  send,
  onClose,
}) => {
  const isCoach = role === 'coach';

  const [filter, setFilter] = useState<FilterTab>('all');
  const [customPlays, setCustomPlays] = useState<TacticalPlay[]>(() => loadLocalCustomPlays());

  // Starting point override (Coach) — null = Play Default
  const [overrideAnchor, setOverrideAnchor] = useState<boolean>(false);
  const [anchorFormation, setAnchorFormation] = useState<FormationType>(
    roomState.config.formation,
  );
  const [anchorZone, setAnchorZone] = useState<FieldZone>(roomState.config.zone);
  const [anchorLineoutSize, setAnchorLineoutSize] = useState<LineoutSize>(
    roomState.config.lineoutSize,
  );
  const [includeDrawings, setIncludeDrawings] = useState<boolean>(true);

  // Save current board inline form
  const [saveOpen, setSaveOpen] = useState(false);
  const [newPlayName, setNewPlayName] = useState('');
  const [newPlayNotes, setNewPlayNotes] = useState('');
  const [newPlayCategory, setNewPlayCategory] = useState<PlayCategory>(
    getCategoryFromFormation(roomState.config.formation),
  );
  const [saveError, setSaveError] = useState<string | null>(null);

  // Feedback & modal states
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [loadedPlayId, setLoadedPlayId] = useState<string | null>(null);
  const [exportingPlayId, setExportingPlayId] = useState<string | null>(null);
  const [exportPct, setExportPct] = useState(0);
  const [sequenceModal, setSequenceModal] = useState<{
    play: TacticalPlay;
    mode: 'edit' | 'review';
  } | null>(null);
  const [designerPlay, setDesignerPlay] = useState<TacticalPlay | null | undefined>(undefined);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmState | null>(null);

  // Opt-in Google Drive Cloud Sync (Coach only)
  const [driveUser, setDriveUser] = useState<User | null>(null);
  const [driveToken, setDriveToken] = useState<string | null>(null);
  const [driveFileId, setDriveFileId] = useState<string | null>(null);
  const [driveLastSync, setDriveLastSync] = useState<string | null>(null);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [drivePanelOpen, setDrivePanelOpen] = useState(false);

  const selfPlayer = useMemo(
    () => roomState.players.find((p) => p.controlledByClientId === selfClientId) ?? null,
    [roomState.players, selfClientId],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !sequenceModal && !confirmDialog && designerPlay === undefined) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, sequenceModal, confirmDialog, designerPlay]);

  useEffect(() => {
    if (!isCoach) return;
    return initDriveAuth(
      ({ user, accessToken }) => {
        setDriveUser(user);
        setDriveToken(accessToken);
      },
      () => {
        setDriveUser(null);
        setDriveToken(null);
      },
    );
  }, [isCoach]);

  const showNotice = (text: string) => {
    setStatusNotice(text);
    window.setTimeout(() => {
      setStatusNotice((curr) => (curr === text ? null : curr));
    }, 2600);
  };

  const persistCustomPlays = (next: TacticalPlay[]) => {
    setCustomPlays(next);
    saveLocalCustomPlays(next);
  };

  const effectiveAnchorConfig: Partial<RoomConfig> | null = useMemo(() => {
    if (!isCoach || !overrideAnchor) return null;
    return {
      formation: anchorFormation,
      zone: anchorZone,
      lineoutSize: anchorLineoutSize,
      twoTeams: roomState.config.twoTeams,
      playersPerTeam: roomState.config.playersPerTeam,
    };
  }, [
    isCoach,
    overrideAnchor,
    anchorFormation,
    anchorZone,
    anchorLineoutSize,
    roomState.config.twoTeams,
    roomState.config.playersPerTeam,
  ]);

  const allPlays = useMemo(() => {
    const combined = [...customPlays, ...BUILTIN_PLAYS];
    return combined.filter((p) => {
      if (filter === 'all') return true;
      if (filter === 'custom') return p.source === 'custom';
      if (filter === 'dropouts') {
        return p.category === 'dropout_22' || p.category === 'dropout_goalline';
      }
      return p.category === filter;
    });
  }, [customPlays, filter]);

  const handleLoadToPitch = (play: TacticalPlay, autoPlay: boolean, skipRemap = false) => {
    if (!isCoach) return;
    const remapped = skipRemap
      ? play
      : remapPlayToAnchor(play, effectiveAnchorConfig, includeDrawings);
    const startStep = remapped.steps[0];
    if (!startStep) return;

    const sequenceFrames =
      remapped.steps.length > 1 ? buildReplayFramesFromPlay(remapped, 30) : undefined;

    send({
      type: 'coach:load_play',
      config: remapped.anchorConfig,
      players: startStep.players,
      ball: startStep.ball,
      drawings: includeDrawings ? startStep.drawings : [],
      sequenceFrames,
      autoPlay: autoPlay && Boolean(sequenceFrames && sequenceFrames.length > 0),
    });

    setLoadedPlayId(play.id);
    window.setTimeout(() => setLoadedPlayId((curr) => (curr === play.id ? null : curr)), 1800);
    showNotice(autoPlay ? `Running "${play.name}" live on pitch` : `Loaded "${play.name}" to pitch`);
  };

  const handleSaveCurrentBoard = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPlayName.trim();
    if (!trimmed) {
      setSaveError('Enter a name for this play.');
      return;
    }
    setSaveError(null);
    const created = createPlayFromRoomState({
      name: trimmed,
      category: newPlayCategory,
      notes: newPlayNotes,
      config: roomState.config,
      players: roomState.players,
      ball: {
        x: roomState.ball.x,
        y: roomState.ball.y,
        carrierId: roomState.ball.carrierId,
      },
      drawings: roomState.drawings,
    });
    const next = [created, ...customPlays];
    persistCustomPlays(next);
    setNewPlayName('');
    setNewPlayNotes('');
    setSaveOpen(false);
    setFilter('custom');
    showNotice(`Saved "${created.name}" to this device`);
  };

  const handleSaveFromEditor = (updated: TacticalPlay) => {
    const isCustomCopy = updated.source === 'builtin';
    const nextPlay: TacticalPlay = isCustomCopy
      ? {
          ...updated,
          id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          source: 'custom',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }
      : { ...updated, updatedAt: new Date().toISOString() };

    const exists = customPlays.some((p) => p.id === nextPlay.id);
    const next = exists
      ? customPlays.map((p) => (p.id === nextPlay.id ? nextPlay : p))
      : [nextPlay, ...customPlays];
    persistCustomPlays(next);
    showNotice(
      isCustomCopy
        ? `Saved copy "${nextPlay.name}" to Custom plays`
        : `Updated "${nextPlay.name}" on this device`,
    );
  };

  const requestDeleteCustomPlay = (play: TacticalPlay) => {
    const cloudConnected = Boolean(driveToken && driveUser);
    setConfirmDialog({
      title: `Delete "${play.name}"?`,
      description: cloudConnected
        ? 'This removes the play from this device immediately. Use Sync to Drive afterward if you also want to update your Google Drive backup.'
        : 'This permanently removes this custom play from your device.',
      confirmLabel: 'Delete Play',
      destructive: true,
      onConfirm: () => {
        const next = customPlays.filter((p) => p.id !== play.id);
        persistCustomPlays(next);
        setConfirmDialog(null);
        showNotice(`Deleted "${play.name}"`);
      },
    });
  };

  const handleQuickVideoExport = async (play: TacticalPlay) => {
    if (exportingPlayId) return;
    const remapped = remapPlayToAnchor(play, effectiveAnchorConfig, includeDrawings);
    setExportingPlayId(play.id);
    setExportPct(0);
    try {
      const res = await exportPlayToVideo({
        play: remapped,
        highlightPlayerId: selfPlayer?.id ?? null,
        onProgress: (pct) => setExportPct(pct),
      });
      showNotice(`Downloaded ${res.filename}`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Video export failed.');
    } finally {
      setExportingPlayId(null);
      setExportPct(0);
    }
  };

  // Google Drive handlers
  const handleDriveSignIn = async () => {
    setDriveError(null);
    setDriveBusy(true);
    try {
      const { user, accessToken } = await signInToGoogleDrive();
      setDriveUser(user);
      setDriveToken(accessToken);
      const { file } = await readPlaybookFromDrive(accessToken);
      setDriveFileId(file?.id ?? null);
      if (file?.modifiedTime) setDriveLastSync(new Date(file.modifiedTime).toLocaleTimeString());
      showNotice(`Connected Google Drive (${user.email ?? 'signed in'})`);
    } catch (err) {
      if (err instanceof DriveAuthError && err.status === 401) {
        setDriveToken(null);
      }
      setDriveError(
        err instanceof Error
          ? err.message
          : 'Sign-in was cancelled or blocked. Allow pop-ups and try again.',
      );
    } finally {
      setDriveBusy(false);
    }
  };

  const handleDriveSignOut = async () => {
    await signOutFromGoogleDrive();
    setDriveUser(null);
    setDriveToken(null);
    setDriveFileId(null);
    setDriveLastSync(null);
    setDriveError(null);
    showNotice('Disconnected Google Drive');
  };

  const executePushToDrive = async () => {
    if (!driveToken) return;
    setConfirmDialog(null);
    setDriveBusy(true);
    setDriveError(null);
    try {
      const { file: remoteFile, plays: remotePlays } = await readPlaybookFromDrive(driveToken);
      const merged = mergePlaybooks(customPlays, remotePlays);
      const saved = await writePlaybookToDrive(driveToken, merged, remoteFile?.id ?? driveFileId);
      persistCustomPlays(merged);
      setDriveFileId(saved.id);
      setDriveLastSync(new Date().toLocaleTimeString());
      showNotice(`Synced ${merged.length} custom play(s) to Google Drive`);
    } catch (err) {
      if (err instanceof DriveAuthError && err.status === 401) {
        setDriveToken(null);
      }
      setDriveError(err instanceof Error ? err.message : 'Google Drive sync failed.');
    } finally {
      setDriveBusy(false);
    }
  };

  const requestPushToDrive = () => {
    setConfirmDialog({
      title: 'Sync playbook to Google Drive?',
      description: `This will merge and update "pitch-tactics-plays.json" in your personal Google Drive (${customPlays.length} local custom play${customPlays.length === 1 ? '' : 's'}).`,
      confirmLabel: 'Sync to Drive',
      onConfirm: executePushToDrive,
    });
  };

  const executePullFromDrive = async () => {
    if (!driveToken) return;
    setConfirmDialog(null);
    setDriveBusy(true);
    setDriveError(null);
    try {
      const { file, plays: remotePlays } = await readPlaybookFromDrive(driveToken);
      setDriveFileId(file?.id ?? null);
      if (!file) {
        showNotice('No playbook file found in Google Drive yet.');
        return;
      }
      const merged = mergePlaybooks(customPlays, remotePlays);
      persistCustomPlays(merged);
      setDriveLastSync(new Date().toLocaleTimeString());
      showNotice(`Pulled ${remotePlays.length} play(s) from Google Drive`);
    } catch (err) {
      if (err instanceof DriveAuthError && err.status === 401) {
        setDriveToken(null);
      }
      setDriveError(err instanceof Error ? err.message : 'Could not load from Google Drive.');
    } finally {
      setDriveBusy(false);
    }
  };

  const requestPullFromDrive = () => {
    setConfirmDialog({
      title: 'Refresh plays from Google Drive?',
      description:
        'Downloads "pitch-tactics-plays.json" from your Google Drive and merges newer updates into your device library.',
      confirmLabel: 'Refresh Plays',
      onConfirm: executePullFromDrive,
    });
  };

  return (
    <>
      <div
        className="fixed inset-0 z-[58] bg-slate-900/40 backdrop-blur-xs"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={isCoach ? 'Saved Tactical Plays Drawer' : 'Team Playbook'}
        className="fixed inset-y-0 right-0 z-[60] w-full max-w-[440px] bg-white border-l border-[#E2E8F0] shadow-2xl flex flex-col text-[#0F172A]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 py-3.5 bg-white border-b border-[#E2E8F0] shrink-0">
          <div>
            <h2 className="font-display font-bold text-base text-[#0F172A] leading-tight">
              {isCoach ? 'Tactical Plays' : 'Team Playbook'}
            </h2>
            <p className="text-[11px] text-[#64748B] mt-0.5">
              {isCoach
                ? `${BUILTIN_PLAYS.length} presets · ${customPlays.length} custom`
                : 'Watch sequences & download videos'}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {isCoach && (
              <button
                type="button"
                onClick={() => setDrivePanelOpen((v) => !v)}
                title="Google Drive cloud backup"
                className={`h-9 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
                  driveToken
                    ? 'bg-[#EBF4FE] text-[#1558B0] border-[#62A9F1]'
                    : drivePanelOpen
                      ? 'bg-[#F8FAFC] text-[#0F172A] border-[#62A9F1]'
                      : 'bg-white text-[#475569] border-[#CBD5E1] hover:border-[#62A9F1] hover:text-[#0F172A]'
                }`}
              >
                <Cloud className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{driveToken ? 'Drive On' : 'Drive'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close plays drawer"
              className="h-9 w-9 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC] text-[#475569] hover:text-[#0F172A] flex items-center justify-center cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Status Feedback Toast */}
        {statusNotice && (
          <div className="px-4 py-2 bg-[#EBF4FE] border-b border-[#BFDBFE] text-xs font-semibold text-[#1558B0] shrink-0">
            {statusNotice}
          </div>
        )}

        {/* Opt-in Google Drive Sync Panel (Coach only) */}
        {isCoach && drivePanelOpen && (
          <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-col gap-2.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#0F172A]">Google Drive Cloud Sync</span>
              <span className="text-[11px] text-[#64748B]">
                {driveToken ? driveUser?.email || 'Connected' : 'On this device only'}
              </span>
            </div>

            {!driveToken ? (
              <div className="flex flex-col gap-2">
                <p className="text-[11px] text-[#475569] leading-relaxed">
                  Back up your custom plays to your personal Google Drive. Pitch Tactics Pro only
                  accesses its own playbook file (<span className="font-mono-tabular">pitch-tactics-plays.json</span>).
                </p>
                <button
                  type="button"
                  disabled={driveBusy}
                  onClick={handleDriveSignIn}
                  className="h-10 px-4 rounded-lg bg-white hover:bg-[#F1F5F9] border border-[#CBD5E1] text-[#0F172A] text-xs font-semibold shadow-xs flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <GoogleIcon />
                  <span>{driveBusy ? 'Connecting…' : 'Sign in with Google'}</span>
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {driveBusy ? (
                  <div className="h-9 rounded-lg bg-[#E2E8F0] animate-pulse" />
                ) : (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={requestPushToDrive}
                      className="flex-1 h-9 px-2.5 rounded-lg bg-[#62A9F1] hover:bg-[#4B97E8] text-[#0D0D0D] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                    >
                      <CloudUpload className="w-3.5 h-3.5" />
                      Sync to Drive
                    </button>
                    <button
                      type="button"
                      onClick={requestPullFromDrive}
                      className="flex-1 h-9 px-2.5 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] text-[#0F172A] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                    >
                      <CloudDownload className="w-3.5 h-3.5 text-[#1A6FC4]" />
                      Refresh
                    </button>
                    <button
                      type="button"
                      onClick={handleDriveSignOut}
                      title="Disconnect Google Drive"
                      aria-label="Disconnect Google Drive"
                      className="h-9 w-9 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#FCA5A5] hover:bg-[#FEF2F2] text-[#475569] hover:text-[#DC2626] flex items-center justify-center cursor-pointer transition-colors"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                {driveLastSync && (
                  <div className="text-[11px] text-[#64748B]">
                    Last synced <span className="font-mono-tabular">{driveLastSync}</span>
                  </div>
                )}
              </div>
            )}

            {driveError && (
              <div className="text-[11px] text-[#DC2626] flex items-center justify-between gap-2">
                <span>{driveError}</span>
                <button
                  type="button"
                  onClick={handleDriveSignIn}
                  className="underline font-semibold shrink-0 cursor-pointer flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" />
                  Retry
                </button>
              </div>
            )}
          </div>
        )}

        {/* Coach Action Row: Save Board / New Sequence */}
        {isCoach && (
          <div className="px-4 py-2.5 bg-white border-b border-[#E2E8F0] flex flex-col gap-2 shrink-0">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setSaveOpen((v) => !v);
                  setNewPlayCategory(getCategoryFromFormation(roomState.config.formation));
                  setSaveError(null);
                }}
                className="h-9 px-3 rounded-lg bg-[#62A9F1] hover:bg-[#4B97E8] text-[#0D0D0D] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                Save Current Board
              </button>
              <button
                type="button"
                onClick={() => setDesignerPlay(null)}
                className="h-9 px-3 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC] text-[#0F172A] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
              >
                <Wand2 className="w-3.5 h-3.5 text-[#1A6FC4]" />
                Play Designer
              </button>
            </div>

            {saveOpen && (
              <form
                onSubmit={handleSaveCurrentBoard}
                className="mt-1 p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col gap-2"
              >
                <input
                  type="text"
                  value={newPlayName}
                  onChange={(e) => setNewPlayName(e.target.value)}
                  placeholder="Play name (e.g. Blindside 8-9-11)"
                  aria-label="New play name"
                  className="h-9 px-2.5 rounded-lg bg-white border border-[#CBD5E1] focus:border-[#1A6FC4] focus:ring-2 focus:ring-[#62A9F1]/25 focus:outline-none text-xs text-[#0F172A] placeholder:text-[#94A3B8]"
                />
                <div className="flex items-center gap-2">
                  <select
                    aria-label="New play category"
                    value={newPlayCategory}
                    onChange={(e) => setNewPlayCategory(e.target.value as PlayCategory)}
                    className="h-9 px-2 rounded-lg bg-white border border-[#CBD5E1] text-xs text-[#0F172A] focus:border-[#1A6FC4] focus:outline-none"
                  >
                    <option value="scrum">Scrum</option>
                    <option value="lineout">Lineout</option>
                    <option value="kickoff">Kick-off</option>
                    <option value="open_play">Open Play</option>
                    <option value="dropout_22">22m Dropout</option>
                    <option value="dropout_goalline">Goal Line</option>
                  </select>
                  <button
                    type="submit"
                    className="flex-1 h-9 rounded-lg bg-[#62A9F1] hover:bg-[#4B97E8] text-[#0D0D0D] text-xs font-bold cursor-pointer transition-colors"
                  >
                    Save to Device
                  </button>
                </div>
                <input
                  type="text"
                  value={newPlayNotes}
                  onChange={(e) => setNewPlayNotes(e.target.value)}
                  placeholder="Optional coaching cue"
                  aria-label="Optional coaching cue"
                  className="h-8 px-2.5 rounded-lg bg-white border border-[#CBD5E1] focus:border-[#1A6FC4] focus:outline-none text-xs text-[#0F172A] placeholder:text-[#94A3B8]"
                />
                {saveError && <p className="text-[11px] font-medium text-[#DC2626]">{saveError}</p>}
              </form>
            )}
          </div>
        )}

        {/* Starting Point Selector (Coach only — matches CoachDrawer presets) */}
        {isCoach && (
          <div className="px-4 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-col gap-2 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#475569]">Starting Point</span>
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-[11px] font-medium text-[#475569] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={includeDrawings}
                    onChange={(e) => setIncludeDrawings(e.target.checked)}
                    className="accent-[#1A6FC4]"
                  />
                  Arrows
                </label>
                <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#F1F5F9] border border-[#E2E8F0]">
                  <button
                    type="button"
                    onClick={() => setOverrideAnchor(false)}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-all ${
                      !overrideAnchor
                        ? 'bg-white text-[#1558B0] shadow-xs'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    Default
                  </button>
                  <button
                    type="button"
                    onClick={() => setOverrideAnchor(true)}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-all ${
                      overrideAnchor
                        ? 'bg-white text-[#1558B0] shadow-xs'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    Custom Spot
                  </button>
                </div>
              </div>
            </div>

            {overrideAnchor && (
              <div className="flex flex-col gap-1.5 pt-1">
                <div className="grid grid-cols-4 gap-1">
                  {START_FORMATIONS.map((f) => (
                    <button
                      key={f.value}
                      type="button"
                      onClick={() => {
                        setAnchorFormation(f.value);
                        if (f.value === 'dropout_22') setAnchorZone('own22');
                        if (f.value === 'dropout_goalline') setAnchorZone('own5');
                      }}
                      className={`h-8 px-1.5 rounded-lg text-[10px] font-semibold border truncate cursor-pointer transition-colors ${
                        anchorFormation === f.value
                          ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1] font-bold'
                          : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {ZONES.map((z) => (
                    <button
                      key={z.value}
                      type="button"
                      onClick={() => setAnchorZone(z.value)}
                      className={`h-7 px-1 rounded-md text-[10px] font-semibold border cursor-pointer whitespace-nowrap transition-colors ${
                        anchorZone === z.value
                          ? 'bg-[#EBF4FE] text-[#1558B0] border-[#62A9F1]'
                          : 'bg-white text-[#475569] border-[#CBD5E1] hover:border-[#62A9F1]'
                      }`}
                    >
                      {z.label}
                    </button>
                  ))}
                </div>
                {(anchorFormation === 'lineout_left' || anchorFormation === 'lineout_right') && (
                  <div className="flex items-center gap-1 pt-0.5">
                    <span className="text-[10px] text-[#64748B] mr-1">Lineout:</span>
                    {LINEOUT_SIZES.map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        title={`Jumpers: ${LINEOUT_NUMBERS[sz].join(', ')}`}
                        onClick={() => setAnchorLineoutSize(sz)}
                        className={`h-7 px-2 rounded-md text-[10px] font-mono-tabular font-semibold border cursor-pointer transition-colors ${
                          anchorLineoutSize === sz
                            ? 'bg-[#EBF4FE] text-[#1558B0] border-[#62A9F1]'
                            : 'bg-white text-[#475569] border-[#CBD5E1] hover:border-[#62A9F1]'
                        }`}
                      >
                        {sz}-man
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Category Filter Tabs */}
        <div className="px-4 py-2 bg-white border-b border-[#E2E8F0] flex items-center gap-1 overflow-x-auto shrink-0">
          {FILTER_TABS.filter((t) => isCoach || t.value !== 'custom' || customPlays.length > 0).map(
            (tab) => (
              <button
                key={tab.value}
                type="button"
                onClick={() => setFilter(tab.value)}
                className={`h-8 px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  filter === tab.value
                    ? 'bg-[#EBF4FE] text-[#1558B0]'
                    : 'text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9]'
                }`}
              >
                {tab.label}
              </button>
            ),
          )}
        </div>

        {/* Play Cards List */}
        <div className="flex-1 overflow-y-auto p-3 bg-[#F8FAFC] flex flex-col gap-3">
          {allPlays.length === 0 ? (
            <div className="py-12 px-4 text-center flex flex-col items-center gap-2">
              <p className="font-display font-bold text-sm text-[#0F172A]">No custom plays yet</p>
              <p className="text-xs text-[#64748B] max-w-[260px]">
                Set up a shape on the pitch and tap Save Current Board, or open New Sequence to link
                passes step by step.
              </p>
            </div>
          ) : (
            allPlays.map((play) => {
              const previewPlay = remapPlayToAnchor(play, effectiveAnchorConfig, includeDrawings);
              const isLoaded = loadedPlayId === play.id;
              const isExportingThis = exportingPlayId === play.id;
              const seqCount = previewPlay.steps.length;

              return (
                <div
                  key={play.id}
                  className="rounded-2xl bg-white border border-[#E2E8F0] p-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col gap-2.5"
                >
                  <div className="flex items-start gap-3">
                    <div className="w-32 shrink-0">
                      <MiniPlayPreview play={previewPlay} />
                    </div>
                    <div className="flex-1 min-w-0 flex flex-col gap-1">
                      <h3 className="font-display font-bold text-sm text-[#0F172A] leading-snug truncate">
                        {play.name}
                      </h3>
                      <div className="text-[11px] text-[#64748B] flex flex-wrap items-center gap-x-1.5">
                        <span>{FORMATION_LABELS[previewPlay.anchorConfig.formation]}</span>
                        <span aria-hidden="true">·</span>
                        <span>{ZONE_LABELS[previewPlay.anchorConfig.zone]}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular">
                          {seqCount} {seqCount === 1 ? 'step' : 'steps'}
                        </span>
                        {play.source === 'custom' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-[#1A6FC4]">Custom</span>
                          </>
                        )}
                      </div>
                      {play.notes && (
                        <p className="text-[11px] text-[#475569] line-clamp-2 leading-relaxed">
                          {play.notes}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {isCoach ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleLoadToPitch(play, false)}
                          className="h-9 px-3 rounded-lg bg-[#62A9F1] hover:bg-[#4B97E8] text-[#0D0D0D] text-xs font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
                        >
                          {isLoaded ? 'Loaded' : 'Load to Pitch'}
                        </button>
                        {seqCount > 1 && (
                          <button
                            type="button"
                            onClick={() => handleLoadToPitch(play, true)}
                            title="Run animated sequence live on TV & phones"
                            className="h-9 px-2.5 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC] text-[#0F172A] text-xs font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
                          >
                            <Radio className="w-3.5 h-3.5 text-[#1A6FC4]" />
                            Run Live
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSequenceModal({ play: previewPlay, mode: 'edit' })}
                          className="h-9 px-2.5 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC] text-[#0F172A] text-xs font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5 text-[#1A6FC4]" />
                          Edit Steps
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(exportingPlayId)}
                          onClick={() => handleQuickVideoExport(play)}
                          title="Download video clip"
                          aria-label={`Download video for ${play.name}`}
                          className="h-9 px-2.5 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC] disabled:opacity-50 text-[#0F172A] text-xs font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
                        >
                          <Download className="w-3.5 h-3.5 text-[#475569]" />
                          {isExportingThis ? `${exportPct}%` : ''}
                        </button>
                        {play.source === 'custom' && (
                          <button
                            type="button"
                            onClick={() => requestDeleteCustomPlay(play)}
                            aria-label={`Delete ${play.name}`}
                            className="ml-auto h-9 w-9 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#FCA5A5] hover:bg-[#FEF2F2] text-[#64748B] hover:text-[#DC2626] flex items-center justify-center cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => setSequenceModal({ play: previewPlay, mode: 'review' })}
                          className="flex-1 h-9 px-3 rounded-lg bg-[#62A9F1] hover:bg-[#4B97E8] text-[#0D0D0D] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          Watch Sequence
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(exportingPlayId)}
                          onClick={() => handleQuickVideoExport(play)}
                          className="h-9 px-3 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC] disabled:opacity-50 text-[#0F172A] text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                        >
                          <Download className="w-3.5 h-3.5 text-[#475569]" />
                          {isExportingThis ? `${exportPct}%` : 'Video'}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {sequenceModal && (
        <PlaySequenceModal
          play={sequenceModal.play}
          mode={sequenceModal.mode}
          highlightPlayerId={selfPlayer?.id ?? null}
          onSavePlay={isCoach ? handleSaveFromEditor : undefined}
          onLoadToPitch={
            isCoach
              ? (updated, autoPlay) => {
                  handleLoadToPitch(updated, autoPlay, true);
                  setSequenceModal(null);
                }
              : undefined
          }
          onClose={() => setSequenceModal(null)}
        />
      )}

      {designerPlay !== undefined && (
        <PlayDesignerModal
          initialPlay={designerPlay}
          onSaved={(saved) => {
            setCustomPlays(loadLocalCustomPlays());
            showNotice(`Saved "${saved.name}" to this device`);
          }}
          onLoadToPitch={
            isCoach
              ? (updated, autoPlay) => {
                  handleLoadToPitch(updated, autoPlay, true);
                  setDesignerPlay(undefined);
                }
              : undefined
          }
          onClose={() => {
            setCustomPlays(loadLocalCustomPlays());
            setDesignerPlay(undefined);
          }}
        />
      )}

      {confirmDialog && (
        <PlayConfirmDialog
          title={confirmDialog.title}
          description={confirmDialog.description}
          confirmLabel={confirmDialog.confirmLabel}
          destructive={confirmDialog.destructive}
          onConfirm={confirmDialog.onConfirm}
          onCancel={() => setConfirmDialog(null)}
        />
      )}
    </>
  );
};
