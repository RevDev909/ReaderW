import * as crypto from 'crypto';
import { SecretStore } from './secrets';
import { DRIVE_SCOPE, FetchImpl } from './cloudBackup';

/**
 * Google Drive OAuth for desktop. Android uses Google Sign-In with the
 * drive.file scope; Windows has no equivalent SDK and the Android
 * client credentials cannot be reused, so the user supplies their own
 * Google Cloud "Desktop app" OAuth client ID/secret. The flow is the
 * standard loopback redirect + PKCE (S256), scope drive.file only —
 * same scope and Drive layout as Android, so backups interchange.
 *
 * Client secret and tokens live in the SecretStore (DPAPI), never in
 * settings, so they are excluded from backups.
 */

const DRIVE_CLIENT_ID_KEY = 'lnreader_drive_client_id';
const DRIVE_CLIENT_SECRET_KEY = 'lnreader_drive_client_secret';
const DRIVE_TOKENS_KEY = 'lnreader_drive_tokens';
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

export interface DriveTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number; // epoch ms
}

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto
    .createHash('sha256')
    .update(verifier)
    .digest('base64url');
  return { verifier, challenge };
}

export function driveAuthUrl(
  clientId: string,
  redirectUri: string,
  codeChallenge: string,
): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: DRIVE_SCOPE,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    access_type: 'offline',
    prompt: 'consent',
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

async function tokenRequest(
  fetchImpl: FetchImpl,
  params: Record<string, string>,
): Promise<DriveTokens> {
  const res = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  const data = (await res.json()) as Record<string, any>;
  if (!res.ok || !data.access_token) {
    throw new Error(
      `Google token request failed (${res.status})` +
        (data.error_description || data.error
          ? `: ${data.error_description || data.error}`
          : ''),
    );
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + Number(data.expires_in ?? 3600) * 1000,
  };
}

export class DriveAuth {
  constructor(
    private secrets: SecretStore,
    private fetchImpl: FetchImpl = fetch,
  ) {}

  clientId(): string {
    return this.secrets.get(DRIVE_CLIENT_ID_KEY) ?? '';
  }

  hasClientCredentials(): boolean {
    return !!this.clientId() && !!this.secrets.get(DRIVE_CLIENT_SECRET_KEY);
  }

  saveClientCredentials(clientId: string, clientSecret: string): void {
    this.secrets.set(DRIVE_CLIENT_ID_KEY, clientId.trim());
    this.secrets.set(DRIVE_CLIENT_SECRET_KEY, clientSecret.trim());
  }

  clearClientCredentials(): void {
    this.secrets.delete(DRIVE_CLIENT_ID_KEY);
    this.secrets.delete(DRIVE_CLIENT_SECRET_KEY);
    this.logout();
  }

  tokens(): DriveTokens | null {
    const raw = this.secrets.get(DRIVE_TOKENS_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as DriveTokens;
    } catch {
      return null;
    }
  }

  isLoggedIn(): boolean {
    return !!this.tokens()?.refreshToken || !!this.tokens()?.accessToken;
  }

  logout(): void {
    this.secrets.delete(DRIVE_TOKENS_KEY);
  }

  async exchangeCode(
    code: string,
    redirectUri: string,
    codeVerifier: string,
  ): Promise<void> {
    const tokens = await tokenRequest(this.fetchImpl, {
      code,
      client_id: this.clientId(),
      client_secret: this.secrets.get(DRIVE_CLIENT_SECRET_KEY) ?? '',
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: codeVerifier,
    });
    this.secrets.set(DRIVE_TOKENS_KEY, JSON.stringify(tokens));
  }

  /** Valid access token, refreshing via the refresh token when expired. */
  async accessToken(): Promise<string> {
    const tokens = this.tokens();
    if (!tokens) {
      throw new Error('Not signed in to Google Drive');
    }
    if (tokens.expiresAt > Date.now() + 60_000) {
      return tokens.accessToken;
    }
    if (!tokens.refreshToken) {
      throw new Error('Google Drive session expired — sign in again');
    }
    const refreshed = await tokenRequest(this.fetchImpl, {
      client_id: this.clientId(),
      client_secret: this.secrets.get(DRIVE_CLIENT_SECRET_KEY) ?? '',
      refresh_token: tokens.refreshToken,
      grant_type: 'refresh_token',
    });
    const merged: DriveTokens = {
      ...refreshed,
      refreshToken: refreshed.refreshToken ?? tokens.refreshToken,
    };
    this.secrets.set(DRIVE_TOKENS_KEY, JSON.stringify(merged));
    return merged.accessToken;
  }
}
