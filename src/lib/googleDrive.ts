import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { sanitizeTacticalPlay } from '../shared/plays';
import type { PlaybookEnvelope, TacticalPlay } from '../shared/types';

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'];
const PLAYBOOK_FILENAME = 'pitch-tactics-plays.json';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of DRIVE_SCOPES) {
  provider.addScope(scope);
}

let isSigningIn = false;
// Strictly in-memory OAuth access token cache — never stored in localStorage/sessionStorage
let cachedAccessToken: string | null = null;

export interface DriveAuthState {
  user: User | null;
  accessToken: string | null;
}

export function initDriveAuth(
  onSignedIn: (state: DriveAuthState) => void,
  onSignedOut: () => void,
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (user && cachedAccessToken) {
      onSignedIn({ user, accessToken: cachedAccessToken });
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      onSignedOut();
    }
  });
}

export async function signInToGoogleDrive(): Promise<{ user: User; accessToken: string }> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain Google Drive permission token.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function signOutFromGoogleDrive(): Promise<void> {
  cachedAccessToken = null;
  await auth.signOut();
}

export function getCachedDriveToken(): string | null {
  return cachedAccessToken;
}

export function clearCachedDriveToken(): void {
  cachedAccessToken = null;
}

export class DriveAuthError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function driveFetch(url: string, init: RequestInit, token: string): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init.headers || {}),
      Authorization: `Bearer ${token}`,
    },
  });
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new DriveAuthError('Your Google Drive session expired. Please sign in again.', 401);
  }
  return res;
}

export interface DriveFileSummary {
  id: string;
  name: string;
  modifiedTime?: string;
}

export async function findPlaybookFile(token: string): Promise<DriveFileSummary | null> {
  const q = encodeURIComponent(`name = '${PLAYBOOK_FILENAME}' and trashed = false`);
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)&spaces=drive`;
  const res = await driveFetch(url, { method: 'GET' }, token);
  if (!res.ok) {
    throw new DriveAuthError('Could not check your Google Drive playbook file.', res.status);
  }
  const data = (await res.json()) as { files?: DriveFileSummary[] };
  return data.files && data.files.length > 0 ? data.files[0] : null;
}

export async function readPlaybookFromDrive(
  token: string,
): Promise<{ file: DriveFileSummary | null; plays: TacticalPlay[] }> {
  const file = await findPlaybookFile(token);
  if (!file) {
    return { file: null, plays: [] };
  }
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`,
    { method: 'GET' },
    token,
  );
  if (!res.ok) {
    throw new DriveAuthError('Could not download plays from Google Drive.', res.status);
  }
  const raw = (await res.json()) as Partial<PlaybookEnvelope> | TacticalPlay[];
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.plays) ? raw.plays : [];
  const plays = list
    .map((item) => sanitizeTacticalPlay(item))
    .filter((p): p is TacticalPlay => p !== null && p.source === 'custom');
  return { file, plays };
}

export async function writePlaybookToDrive(
  token: string,
  plays: TacticalPlay[],
  existingFileId?: string | null,
): Promise<DriveFileSummary> {
  const customOnly = plays.filter((p) => p.source === 'custom');
  const envelope: PlaybookEnvelope = {
    version: 2,
    updatedAt: new Date().toISOString(),
    plays: customOnly,
  };
  const body = JSON.stringify(envelope, null, 2);

  if (existingFileId) {
    const res = await driveFetch(
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=media&fields=id,name,modifiedTime`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body,
      },
      token,
    );
    if (!res.ok) {
      throw new DriveAuthError('Could not update your Google Drive playbook file.', res.status);
    }
    return (await res.json()) as DriveFileSummary;
  }

  // Create new file via multipart upload
  const boundary = `pitch_tactics_${Date.now()}`;
  const metadata = JSON.stringify({
    name: PLAYBOOK_FILENAME,
    mimeType: 'application/json',
  });
  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    metadata,
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    body,
    `--${boundary}--`,
  ].join('\r\n');

  const res = await driveFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime',
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    },
    token,
  );
  if (!res.ok) {
    throw new DriveAuthError('Could not create your Google Drive playbook file.', res.status);
  }
  return (await res.json()) as DriveFileSummary;
}
