import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
export const SCOPES = [DRIVE_SCOPE];

export type AuthProviderMode = 'firebase' | 'gis';

export interface GoogleSessionUser {
  email: string;
  displayName: string;
  photoURL?: string;
  providerMode: AuthProviderMode;
}

export interface PersistedGoogleSession {
  accessToken: string;
  expiresAt: number;
  user: GoogleSessionUser;
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string; hint?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            hint?: string;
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

const GOOGLE_AUTH_SESSION_KEY = 'kinledger_google_auth_session';
const GOOGLE_USER_HINT_KEY = 'kinledger_google_user_hint';
const DEFAULT_TOKEN_LIFETIME_MS = 55 * 60 * 1000; // 55 min safety buffer for ~1h Google access tokens
const EXPIRY_BUFFER_MS = 60 * 1000; // Refresh/expire 60s before hard Google expiry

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

function buildFirebaseGoogleProvider(loginHint?: string): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.addScope(DRIVE_SCOPE);
  const cleanHint = loginHint?.trim();
  // Never pass prompt: 'select_account' or 'consent' on returning sign-ins
  if (cleanHint) {
    provider.setCustomParameters({
      login_hint: cleanHint,
    });
  }
  return provider;
}

// In-memory mirror of the active session
let cachedAccessToken: string | null = null;
let cachedExpiresAt = 0;
let cachedUser: GoogleSessionUser | null = null;
let silentRenewalInFlight: Promise<{ user: GoogleSessionUser; accessToken: string } | null> | null = null;

function persistGoogleSession(user: GoogleSessionUser, accessToken: string, expiresAt: number): void {
  cachedAccessToken = accessToken;
  cachedExpiresAt = expiresAt;
  cachedUser = user;

  if (typeof window === 'undefined') return;
  try {
    const payload: PersistedGoogleSession = {
      accessToken,
      expiresAt,
      user,
    };
    localStorage.setItem(GOOGLE_AUTH_SESSION_KEY, JSON.stringify(payload));
    localStorage.setItem(GOOGLE_USER_HINT_KEY, JSON.stringify(user));
  } catch {
    // Ignore storage quota/access errors
  }
}

function clearPersistedTokenOnly(): void {
  cachedAccessToken = null;
  cachedExpiresAt = 0;
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(GOOGLE_AUTH_SESSION_KEY);
  } catch {
    // Ignore storage errors
  }
}

function clearAllPersistedAuth(): void {
  cachedAccessToken = null;
  cachedExpiresAt = 0;
  cachedUser = null;
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(GOOGLE_AUTH_SESSION_KEY);
    localStorage.removeItem(GOOGLE_USER_HINT_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function getSavedGoogleUserHint(): GoogleSessionUser | null {
  if (cachedUser) return cachedUser;
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(GOOGLE_USER_HINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GoogleSessionUser>;
    if (!parsed || typeof parsed !== 'object') return null;
    const providerMode: AuthProviderMode = parsed.providerMode === 'gis' ? 'gis' : 'firebase';
    return {
      email: typeof parsed.email === 'string' ? parsed.email : '',
      displayName: typeof parsed.displayName === 'string' ? parsed.displayName : parsed.email || 'Google User',
      photoURL: typeof parsed.photoURL === 'string' ? parsed.photoURL : undefined,
      providerMode,
    };
  } catch {
    return null;
  }
}

/**
 * Restores a persisted Google OAuth access token from localStorage if it is still
 * within its valid ~1 hour window. Clears only the expired token if past expiresAt.
 */
export function restorePersistedSession(): PersistedGoogleSession | null {
  if (cachedAccessToken && cachedExpiresAt > Date.now() && cachedUser) {
    return {
      accessToken: cachedAccessToken,
      expiresAt: cachedExpiresAt,
      user: cachedUser,
    };
  }

  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(GOOGLE_AUTH_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedGoogleSession>;
    if (
      !parsed ||
      typeof parsed.accessToken !== 'string' ||
      !parsed.accessToken.trim() ||
      typeof parsed.expiresAt !== 'number' ||
      !parsed.user ||
      typeof parsed.user !== 'object'
    ) {
      clearPersistedTokenOnly();
      return null;
    }

    if (parsed.expiresAt <= Date.now()) {
      clearPersistedTokenOnly();
      return null;
    }

    const user: GoogleSessionUser = {
      email: typeof parsed.user.email === 'string' ? parsed.user.email : '',
      displayName:
        typeof parsed.user.displayName === 'string'
          ? parsed.user.displayName
          : parsed.user.email || 'Google User',
      photoURL: typeof parsed.user.photoURL === 'string' ? parsed.user.photoURL : undefined,
      providerMode: parsed.user.providerMode === 'gis' ? 'gis' : 'firebase',
    };

    cachedAccessToken = parsed.accessToken;
    cachedExpiresAt = parsed.expiresAt;
    cachedUser = user;

    return {
      accessToken: parsed.accessToken,
      expiresAt: parsed.expiresAt,
      user,
    };
  } catch {
    clearPersistedTokenOnly();
    return null;
  }
}

export function getAccessToken(): string | null {
  if (cachedAccessToken && cachedExpiresAt > Date.now()) {
    return cachedAccessToken;
  }
  const restored = restorePersistedSession();
  return restored ? restored.accessToken : null;
}

export function getCachedGoogleUser(): GoogleSessionUser | null {
  return cachedUser || getSavedGoogleUserHint();
}

export function clearInMemoryToken(): void {
  clearPersistedTokenOnly();
}

async function waitForGisReady(timeoutMs = 3000): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (window.google?.accounts?.oauth2) return true;

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((resolve) => window.setTimeout(resolve, 120));
    if (window.google?.accounts?.oauth2) return true;
  }
  return Boolean(window.google?.accounts?.oauth2);
}

async function fetchDriveUserProfile(
  token: string,
  fallback?: GoogleSessionUser | null
): Promise<{ email: string; displayName: string; photoURL?: string }> {
  let email = fallback?.email || '';
  let displayName = fallback?.displayName || email || 'Google Drive User';
  let photoURL = fallback?.photoURL;

  try {
    const aboutRes = await fetch(
      'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress,photoLink)',
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    if (aboutRes.ok) {
      const about = await aboutRes.json();
      if (about?.user?.emailAddress) email = about.user.emailAddress;
      if (about?.user?.displayName) displayName = about.user.displayName;
      else if (email && displayName === 'Google Drive User') displayName = email;
      if (about?.user?.photoLink) photoURL = about.user.photoLink;
    }
  } catch {
    // Non-fatal: fallback to saved user hint
  }

  return { email, displayName, photoURL };
}

/**
 * Attempts a silent Google OAuth token renewal using GIS with prompt: '' and the user's saved login_hint.
 * Never throws; resolves to null if GIS is unavailable, unconfigured, or browser blocks background renewal.
 */
export async function trySilentTokenRenewal(
  loginHint?: string
): Promise<{ user: GoogleSessionUser; accessToken: string } | null> {
  const existing = restorePersistedSession();
  if (existing) {
    return { user: existing.user, accessToken: existing.accessToken };
  }

  if (silentRenewalInFlight) {
    return silentRenewalInFlight;
  }

  const savedHint = getSavedGoogleUserHint();
  const hintEmail = (loginHint || savedHint?.email || '').trim();
  const clientId = getActiveGisClientId().trim();

  if (!hintEmail || !clientId || clientId === PLACEHOLDER_CLIENT_ID) {
    return null;
  }

  silentRenewalInFlight = (async () => {
    const ready = await waitForGisReady(2500);
    if (!ready || !window.google?.accounts?.oauth2) {
      return null;
    }

    const tokenResp = await new Promise<GisTokenResponse | null>((resolve) => {
      let settled = false;
      const finish = (val: GisTokenResponse | null) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(val);
      };

      const timer = window.setTimeout(() => finish(null), 5500);

      try {
        const tokenClient = window.google!.accounts!.oauth2!.initTokenClient({
          client_id: clientId,
          scope: DRIVE_SCOPE,
          hint: hintEmail,
          callback: (resp: GisTokenResponse) => {
            if (resp.error || !resp.access_token) {
              finish(null);
              return;
            }
            finish(resp);
          },
          error_callback: () => {
            finish(null);
          },
        });
        // Silent/returning request: prompt: '' with login_hint, never 'select_account' or 'consent'
        tokenClient.requestAccessToken({ prompt: '', hint: hintEmail });
      } catch {
        finish(null);
      }
    });

    if (!tokenResp?.access_token) {
      return null;
    }

    const expiresInSec =
      typeof tokenResp.expires_in === 'number' && Number.isFinite(tokenResp.expires_in)
        ? tokenResp.expires_in
        : 3540;
    const expiresAt = Date.now() + Math.max(60 * 1000, expiresInSec * 1000 - EXPIRY_BUFFER_MS);
    const profile = await fetchDriveUserProfile(tokenResp.access_token, savedHint);
    const sessionUser: GoogleSessionUser = {
      email: profile.email || hintEmail,
      displayName: profile.displayName || hintEmail,
      photoURL: profile.photoURL,
      providerMode: 'gis',
    };

    persistGoogleSession(sessionUser, tokenResp.access_token, expiresAt);
    return { user: sessionUser, accessToken: tokenResp.access_token };
  })().finally(() => {
    silentRenewalInFlight = null;
  });

  return silentRenewalInFlight;
}

/**
 * Initializes Google auth on app launch:
 * 1. Immediately restores a valid persisted token from localStorage (zero popup).
 * 2. If expired and a saved user email exists, attempts a silent GIS token renewal (prompt: '' + login_hint).
 * 3. Otherwise notifies caller with the saved user hint (if any) so the app can stay open with a reconnect banner.
 */
export function initAuth(
  onAuthSuccess?: (user: GoogleSessionUser, token: string) => void,
  onAuthUnavailable?: (savedUserHint: GoogleSessionUser | null) => void
): () => void {
  let cancelled = false;

  const restored = restorePersistedSession();
  if (restored) {
    onAuthSuccess?.(restored.user, restored.accessToken);
    return () => {
      cancelled = true;
    };
  }

  const savedHint = getSavedGoogleUserHint();
  if (savedHint?.email) {
    trySilentTokenRenewal(savedHint.email)
      .then((renewed) => {
        if (cancelled) return;
        if (renewed) {
          onAuthSuccess?.(renewed.user, renewed.accessToken);
        } else {
          onAuthUnavailable?.(savedHint);
        }
      })
      .catch(() => {
        if (!cancelled) onAuthUnavailable?.(savedHint);
      });
  } else {
    onAuthUnavailable?.(null);
  }

  return () => {
    cancelled = true;
  };
}

export interface GoogleSignInOptions {
  clientId?: string;
  loginHint?: string;
}

/**
 * Sign-in using Firebase Auth + GoogleAuthProvider (Drive scope).
 * Passes login_hint when known and never forces select_account or consent on returning users.
 */
export async function googleSignInFirebase(
  options?: GoogleSignInOptions
): Promise<{ user: GoogleSessionUser; accessToken: string }> {
  const hint = options?.loginHint || getSavedGoogleUserHint()?.email;
  const provider = buildFirebaseGoogleProvider(hint);
  const result = await signInWithPopup(firebaseAuth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Could not retrieve a Google Drive access token. Please try signing in again.');
  }

  const sessionUser: GoogleSessionUser = {
    email: result.user.email || hint || '',
    displayName: result.user.displayName || result.user.email || 'Google User',
    photoURL: result.user.photoURL || undefined,
    providerMode: 'firebase',
  };
  const expiresAt = Date.now() + DEFAULT_TOKEN_LIFETIME_MS;
  persistGoogleSession(sessionUser, credential.accessToken, expiresAt);
  return { user: sessionUser, accessToken: credential.accessToken };
}

/**
 * Direct Google Identity Services (GIS) OAuth 2.0 token flow for static GitHub Pages hosting.
 * Uses VITE_GOOGLE_CLIENT_ID (or provisioned oAuthClientId) with Drive scope,
 * passing login_hint and prompt: '' so returning users avoid unnecessary consent/account pickers.
 */
export async function googleSignInGis(
  options?: GoogleSignInOptions | string
): Promise<{ user: GoogleSessionUser; accessToken: string }> {
  const opts: GoogleSignInOptions = typeof options === 'string' ? { clientId: options } : options || {};
  const clientId = (opts.clientId || getActiveGisClientId()).trim();
  if (!clientId || clientId === PLACEHOLDER_CLIENT_ID) {
    throw new Error(
      'Google Identity Services Client ID is not configured. Set VITE_GOOGLE_CLIENT_ID in your deployment environment.'
    );
  }

  const ready = await waitForGisReady(2500);
  if (!ready || !window.google?.accounts?.oauth2) {
    throw new Error('Google Identity Services script is still loading. Please try again in a moment.');
  }

  const savedHint = getSavedGoogleUserHint();
  const hintEmail = (opts.loginHint || savedHint?.email || '').trim();

  const tokenResp = await new Promise<GisTokenResponse>((resolve, reject) => {
    const tokenClient = window.google!.accounts!.oauth2!.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      ...(hintEmail ? { hint: hintEmail } : {}),
      callback: (resp: GisTokenResponse) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || 'Google Drive sign-in was cancelled.'));
          return;
        }
        resolve(resp);
      },
      error_callback: (err) => {
        reject(new Error(err?.message || 'Google Identity Services popup was closed or blocked.'));
      },
    });
    tokenClient.requestAccessToken({
      prompt: '',
      ...(hintEmail ? { hint: hintEmail } : {}),
    });
  });

  const token = tokenResp.access_token!;
  const expiresInSec =
    typeof tokenResp.expires_in === 'number' && Number.isFinite(tokenResp.expires_in)
      ? tokenResp.expires_in
      : 3540;
  const expiresAt = Date.now() + Math.max(60 * 1000, expiresInSec * 1000 - EXPIRY_BUFFER_MS);

  const profile = await fetchDriveUserProfile(token, savedHint);
  const sessionUser: GoogleSessionUser = {
    email: profile.email || hintEmail,
    displayName: profile.displayName || hintEmail || 'Google Drive User',
    photoURL: profile.photoURL,
    providerMode: 'gis',
  };

  persistGoogleSession(sessionUser, token, expiresAt);
  return { user: sessionUser, accessToken: token };
}

/**
 * Unified sign-in entry point: uses GIS automatically if a custom VITE_GOOGLE_CLIENT_ID
 * is configured for static GitHub Pages hosting, otherwise uses provisioned Firebase Auth.
 */
export async function googleSignIn(
  preferredMode?: AuthProviderMode,
  options?: GoogleSignInOptions
): Promise<{ user: GoogleSessionUser; accessToken: string }> {
  const mode: AuthProviderMode = preferredMode || (hasCustomGisClientId() ? 'gis' : 'firebase');
  if (mode === 'gis') {
    return googleSignInGis(options);
  }
  return googleSignInFirebase(options);
}

export async function googleSignOut(): Promise<void> {
  const tokenToRevoke = cachedAccessToken;
  const wasGis = cachedUser?.providerMode === 'gis';
  clearAllPersistedAuth();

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
