import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const SCOPES = [DRIVE_SCOPE];

export type AuthProviderMode = 'firebase' | 'gis';

export interface GoogleSessionUser {
  email: string;
  displayName: string;
  photoURL?: string;
  providerMode: AuthProviderMode;
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (resp: GisTokenResponse) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }) => GisTokenClient;
          revoke?: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

const PLACEHOLDER_CLIENT_ID = 'YOUR_GOOGLE_OAUTH_WEB_CLIENT_ID.apps.googleusercontent.com';
const ENV_GIS_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() || '';

export function hasCustomGisClientId(): boolean {
  return Boolean(
    ENV_GIS_CLIENT_ID &&
      ENV_GIS_CLIENT_ID !== PLACEHOLDER_CLIENT_ID &&
      ENV_GIS_CLIENT_ID.endsWith('.apps.googleusercontent.com')
  );
}

export function getActiveGisClientId(): string {
  if (hasCustomGisClientId()) return ENV_GIS_CLIENT_ID;
  const cfg = firebaseConfig as { oAuthClientId?: string };
  return cfg.oAuthClientId || PLACEHOLDER_CLIENT_ID;
}

// Initialize Firebase App safely once
const existingApps = getApps();
const firebaseApp = existingApps.length > 0 ? existingApps[0] : initializeApp(firebaseConfig);
const firebaseAuth = getAuth(firebaseApp);

const googleProvider = new GoogleAuthProvider();
googleProvider.addScope(DRIVE_SCOPE);
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

// Strict in-memory token cache (NEVER persisted to localStorage/sessionStorage)
let cachedAccessToken: string | null = null;
let cachedUser: GoogleSessionUser | null = null;
let isSigningIn = false;

export function getAccessToken(): string | null {
  return cachedAccessToken;
}

export function getCachedGoogleUser(): GoogleSessionUser | null {
  return cachedUser;
}

export function clearInMemoryToken(): void {
  cachedAccessToken = null;
}

export function initAuth(
  onAuthSuccess?: (user: GoogleSessionUser, token: string) => void,
  onAuthFailure?: () => void
): () => void {
  return onAuthStateChanged(firebaseAuth, (fbUser: User | null) => {
    if (fbUser && cachedAccessToken) {
      const mapped: GoogleSessionUser = {
        email: fbUser.email || '',
        displayName: fbUser.displayName || fbUser.email || 'Google User',
        photoURL: fbUser.photoURL || undefined,
        providerMode: 'firebase',
      };
      cachedUser = mapped;
      onAuthSuccess?.(mapped, cachedAccessToken);
    } else if (cachedUser?.providerMode === 'gis' && cachedAccessToken) {
      onAuthSuccess?.(cachedUser, cachedAccessToken);
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      cachedUser = null;
      onAuthFailure?.();
    }
  });
}

/**
 * Primary sign-in using Firebase Auth + GoogleAuthProvider (drive.file scope).
 * Works seamlessly in AI Studio preview and deployed Firebase-backed hosts.
 */
export async function googleSignInFirebase(): Promise<{ user: GoogleSessionUser; accessToken: string }> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(firebaseAuth, googleProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not retrieve a Google Drive access token. Please try signing in again.');
    }
    cachedAccessToken = credential.accessToken;
    const sessionUser: GoogleSessionUser = {
      email: result.user.email || '',
      displayName: result.user.displayName || result.user.email || 'Google User',
      photoURL: result.user.photoURL || undefined,
      providerMode: 'firebase',
    };
    cachedUser = sessionUser;
    return { user: sessionUser, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

/**
 * Direct Google Identity Services (GIS) OAuth 2.0 token flow for static GitHub Pages hosting.
 * Uses VITE_GOOGLE_CLIENT_ID (or provisioned oAuthClientId) with drive.file scope.
 */
export async function googleSignInGis(explicitClientId?: string): Promise<{ user: GoogleSessionUser; accessToken: string }> {
  const clientId = (explicitClientId || getActiveGisClientId()).trim();
  if (!clientId || clientId === PLACEHOLDER_CLIENT_ID) {
    throw new Error(
      'Google Identity Services Client ID is not configured. Set VITE_GOOGLE_CLIENT_ID in your deployment environment.'
    );
  }
  if (!window.google?.accounts?.oauth2) {
    throw new Error('Google Identity Services script is still loading. Please try again in a moment.');
  }

  isSigningIn = true;
  try {
    const token = await new Promise<string>((resolve, reject) => {
      const tokenClient = window.google!.accounts!.oauth2!.initTokenClient({
        client_id: clientId,
        scope: DRIVE_SCOPE,
        callback: (resp: GisTokenResponse) => {
          if (resp.error || !resp.access_token) {
            reject(new Error(resp.error_description || resp.error || 'Google Drive sign-in was cancelled.'));
            return;
          }
          resolve(resp.access_token);
        },
        error_callback: (err) => {
          reject(new Error(err?.message || 'Google Identity Services popup was closed or blocked.'));
        },
      });
      tokenClient.requestAccessToken({ prompt: 'consent' });
    });

    cachedAccessToken = token;

    // Fetch minimal user profile via Drive About endpoint (covered by drive.file scope)
    let email = '';
    let displayName = 'Google Drive User';
    try {
      const aboutRes = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress,photoLink)', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (aboutRes.ok) {
        const about = await aboutRes.json();
        email = about?.user?.emailAddress || '';
        displayName = about?.user?.displayName || email || displayName;
      }
    } catch {
      // Non-fatal: email will still be verified on the Member Login step
    }

    const sessionUser: GoogleSessionUser = {
      email,
      displayName,
      providerMode: 'gis',
    };
    cachedUser = sessionUser;
    return { user: sessionUser, accessToken: token };
  } finally {
    isSigningIn = false;
  }
}

/**
 * Unified sign-in entry point: uses GIS automatically if a custom VITE_GOOGLE_CLIENT_ID
 * is configured for static GitHub Pages hosting, otherwise uses provisioned Firebase Auth.
 */
export async function googleSignIn(preferredMode?: AuthProviderMode): Promise<{ user: GoogleSessionUser; accessToken: string }> {
  const mode: AuthProviderMode = preferredMode || (hasCustomGisClientId() ? 'gis' : 'firebase');
  if (mode === 'gis') {
    return googleSignInGis();
  }
  return googleSignInFirebase();
}

export async function googleSignOut(): Promise<void> {
  const tokenToRevoke = cachedAccessToken;
  const wasGis = cachedUser?.providerMode === 'gis';
  cachedAccessToken = null;
  cachedUser = null;

  if (wasGis && tokenToRevoke && window.google?.accounts?.oauth2?.revoke) {
    try {
      window.google.accounts.oauth2.revoke(tokenToRevoke);
    } catch {
      // Ignore revoke errors
    }
  }
  try {
    await firebaseAuth.signOut();
  } catch {
    // Ignore sign-out errors if not signed into Firebase
  }
}
