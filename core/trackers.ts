import { SettingsStore } from './settings';

/**
 * Trackers, ported from Android src/services/Trackers/* +
 * hooks/persisted/{useTracker,useTrackedNovel}.ts.
 * See understanding/platform/trackers.md.
 *
 * Persistence is identical to Android so backups round-trip:
 *  - TRACKERS: { AniList: {name, auth}, MyAnimeList: {...}, ... }
 *  - ACTIVE_TRACKER: tracker name string
 *  - TRACKED_NOVEL_PREFIX_<novelId>_<TrackerName>: SearchResult & UserListEntry
 * Auth expiresAt is stored as an ISO string (what MMKV JSON held on
 * Android, where the Date was serialized).
 *
 * AniList/MyAnimeList client IDs come from the build env on Android
 * (ANILIST_CLIENT_ID / MYANIMELIST_CLIENT_ID); on Windows the user
 * supplies their own registered client ID in Settings (stored under
 * those same names). Kitsu uses the public client credentials Android
 * ships in source; MangaUpdates/Kitsu log in with username/password.
 */

export type TrackerName = 'AniList' | 'MyAnimeList' | 'MangaUpdates' | 'Kitsu';
export const TRACKER_NAMES: TrackerName[] = [
  'AniList',
  'MyAnimeList',
  'MangaUpdates',
  'Kitsu',
];

export type UserListStatus =
  | 'CURRENT'
  | 'PLANNING'
  | 'COMPLETED'
  | 'DROPPED'
  | 'PAUSED'
  | 'REPEATING';

export const STATUS_LABELS: Record<UserListStatus, string> = {
  CURRENT: 'Reading',
  PLANNING: 'Plan to read',
  COMPLETED: 'Completed',
  DROPPED: 'Dropped',
  PAUSED: 'On Hold',
  REPEATING: 'Rereading',
};

export interface AuthenticationResult<Meta = Record<string, unknown>> {
  accessToken: string;
  refreshToken?: string;
  /** ISO date string (Android stored the serialized Date). */
  expiresAt: string;
  meta?: Meta;
}

export interface SearchResult {
  id: string | number;
  title: string;
  coverImage: string;
  totalChapters?: number;
}

export interface UserListEntry {
  status: UserListStatus;
  progress: number;
  score: number;
  totalChapters?: number | null;
}

export type TrackedNovel = SearchResult & UserListEntry;

export interface TrackerMetadata {
  name: TrackerName;
  auth: AuthenticationResult;
}

export type FetchImpl = typeof fetch;

export interface TrackerClient {
  handleSearch(search: string, auth: AuthenticationResult): Promise<SearchResult[]>;
  getUserListEntry(
    id: number | string,
    auth: AuthenticationResult,
  ): Promise<UserListEntry>;
  updateUserListEntry(
    id: number | string,
    payload: Partial<UserListEntry>,
    auth: AuthenticationResult,
  ): Promise<UserListEntry>;
  revalidate?(
    auth: AuthenticationResult,
    clientId?: string,
    clientSecret?: string,
  ): Promise<AuthenticationResult>;
}

const bearer = (auth: AuthenticationResult) => ({
  Authorization: `Bearer ${auth.accessToken}`,
});

// ---------------------------------------------------------------- AniList

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const ANILIST_SEARCH_QUERY = `query($search: String) {
  Page {
    media(search: $search, type: MANGA, format: NOVEL, sort: POPULARITY_DESC) {
      id
      chapters
      title { userPreferred }
      coverImage { extraLarge }
    }
  }
}`;
const ANILIST_GET_QUERY = `query($userId: Int!, $mediaId: Int!) {
  MediaList(userId: $userId, mediaId: $mediaId) {
    id
    status
    progress
    score
    media { chapters }
  }
}`;
const ANILIST_UPDATE_MUTATION = `mutation($id: Int!, $status: MediaListStatus, $progress: Int, $score: Float) {
  SaveMediaListEntry(mediaId: $id, status: $status, progress: $progress, score: $score) {
    id
    status
    progress
    score
  }
}`;

export async function queryAniList(
  fetchImpl: FetchImpl,
  query: string,
  variables: Record<string, unknown>,
  auth: Pick<AuthenticationResult, 'accessToken'>,
): Promise<{ data: Record<string, any> }> {
  const res = await fetchImpl(ANILIST_ENDPOINT, {
    method: 'POST',
    headers: {
      ...bearer(auth as AuthenticationResult),
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = (await res.json()) as {
    data?: Record<string, any>;
    errors?: { message: string }[];
  };
  if (!res.ok || json.errors?.length) {
    throw new Error(
      `AniList request failed (${res.status})` +
        (json.errors?.[0]?.message ? `: ${json.errors[0].message}` : ''),
    );
  }
  return { data: json.data ?? {} };
}

/** Parse the implicit-flow redirect fragment (#access_token=…&expires_at=…). */
export function parseAniListRedirect(url: string): {
  accessToken: string;
  expiresAt: string;
} {
  const fragment = url.split('#')[1] ?? '';
  const keyVal: Record<string, string> = {};
  for (const pair of fragment.split('&')) {
    const [key, value] = pair.split('=');
    if (key) keyVal[key] = decodeURIComponent(value ?? '');
  }
  if (!keyVal.access_token) {
    throw new Error('AniList login did not return an access token');
  }
  return {
    accessToken: keyVal.access_token,
    expiresAt: new Date(Number(keyVal.expires_at) * 1000).toISOString(),
  };
}

export async function completeAniListAuth(
  fetchImpl: FetchImpl,
  redirectUrl: string,
): Promise<AuthenticationResult> {
  const { accessToken, expiresAt } = parseAniListRedirect(redirectUrl);
  const { data } = await queryAniList(
    fetchImpl,
    '{ Viewer { id mediaListOptions { scoreFormat } } }',
    {},
    { accessToken },
  );
  return {
    accessToken,
    refreshToken: undefined,
    expiresAt,
    meta: {
      userId: data.Viewer.id,
      scoreFormat: data.Viewer.mediaListOptions.scoreFormat,
    },
  };
}

export function aniListAuthUrl(clientId: string, redirectUri: string): string {
  return (
    `https://anilist.co/api/v2/oauth/authorize?client_id=${encodeURIComponent(clientId)}` +
    `&response_type=token&redirect_uri=${encodeURIComponent(redirectUri)}`
  );
}

const createAniListClient = (fetchImpl: FetchImpl): TrackerClient => ({
  handleSearch: async (search, auth) => {
    const { data } = await queryAniList(
      fetchImpl,
      ANILIST_SEARCH_QUERY,
      { search },
      auth,
    );
    return (data.Page.media as any[]).map(m => ({
      id: m.id,
      title: m.title.userPreferred,
      coverImage: m.coverImage.extraLarge,
      totalChapters: m.chapters || undefined,
    }));
  },
  getUserListEntry: async (id, auth) => {
    const { data } = await queryAniList(
      fetchImpl,
      ANILIST_GET_QUERY,
      { userId: (auth.meta as any)?.userId, mediaId: id },
      auth,
    );
    return {
      status: data.MediaList?.status || 'CURRENT',
      progress: data.MediaList?.progress || 0,
      score: data.MediaList?.score || 0,
      totalChapters: data.MediaList?.media?.chapters || null,
    };
  },
  updateUserListEntry: async (id, payload, auth) => {
    const { data } = await queryAniList(
      fetchImpl,
      ANILIST_UPDATE_MUTATION,
      {
        id,
        status: payload.status,
        progress: Math.round(payload.progress || 1),
        score: payload.score,
      },
      auth,
    );
    return {
      status: data.SaveMediaListEntry?.status || 'CURRENT',
      progress: data.SaveMediaListEntry?.progress || 0,
      score: data.SaveMediaListEntry?.score || 0,
    };
  },
  // AniList does not support refresh tokens.
});

// ---------------------------------------------------------------- MyAnimeList

const MAL_OAUTH_URL = 'https://myanimelist.net/v1/oauth2/authorize';
const MAL_TOKEN_URL = 'https://myanimelist.net/v1/oauth2/token';
const MAL_API_URL = 'https://api.myanimelist.net/v2';

export const malToNormalized: Record<string, UserListStatus> = {
  reading: 'CURRENT',
  completed: 'COMPLETED',
  on_hold: 'PAUSED',
  dropped: 'DROPPED',
  plan_to_read: 'PLANNING',
};
const normalizedToMal: Record<UserListStatus, string> = {
  CURRENT: 'reading',
  COMPLETED: 'completed',
  PAUSED: 'on_hold',
  DROPPED: 'dropped',
  PLANNING: 'plan_to_read',
  REPEATING: 'reading;true',
};

/** Android's plain PKCE challenge generator (88 alphanumeric chars). */
export function malPkceChallenge(random: () => number = Math.random): string {
  const codes =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let code = '';
  for (let i = 0; i < 88; i++) {
    code += codes.charAt(Math.floor(random() * codes.length));
  }
  return code;
}

export function malAuthUrl(
  clientId: string,
  redirectUri: string,
  challenge: string,
): string {
  return (
    `${MAL_OAUTH_URL}?response_type=code&client_id=${encodeURIComponent(clientId)}` +
    `&code_challenge_method=plain&code_challenge=${challenge}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}`
  );
}

async function malTokenRequest(
  fetchImpl: FetchImpl,
  params: Record<string, string>,
): Promise<AuthenticationResult> {
  const response = await fetchImpl(MAL_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  const tokenResponse = (await response.json()) as Record<string, any>;
  if (!response.ok || !tokenResponse.access_token) {
    throw new Error(
      `MyAnimeList token request failed (${response.status})` +
        (tokenResponse.message ? `: ${tokenResponse.message}` : ''),
    );
  }
  return {
    accessToken: tokenResponse.access_token,
    refreshToken: tokenResponse.refresh_token,
    // Android adds expires_in (seconds) to Date.now() without scaling;
    // that makes the token look expired immediately, so scale correctly.
    expiresAt: new Date(Date.now() + Number(tokenResponse.expires_in) * 1000).toISOString(),
  };
}

export async function completeMalAuth(
  fetchImpl: FetchImpl,
  redirectUrl: string,
  clientId: string,
  challenge: string,
  redirectUri: string,
  clientSecret?: string,
): Promise<AuthenticationResult> {
  const code = new URL(redirectUrl).searchParams.get('code');
  if (!code) throw new Error('Failed to extract authorization code from URL');
  const params: Record<string, string> = {
    client_id: clientId,
    grant_type: 'authorization_code',
    code,
    code_verifier: challenge,
    redirect_uri: redirectUri,
  };
  if (clientSecret) params.client_secret = clientSecret;
  return malTokenRequest(fetchImpl, params);
}

const createMalClient = (fetchImpl: FetchImpl): TrackerClient => {
  const updateEntry = async (
    id: number | string,
    payload: Partial<UserListEntry>,
    auth: AuthenticationResult,
  ): Promise<UserListEntry> => {
    let status = payload.status
      ? normalizedToMal[payload.status]
      : normalizedToMal.CURRENT;
    let repeating = 'false';
    if (status.includes(';')) {
      const split = status.split(';');
      status = split[0];
      repeating = split[1];
    }
    const res = await fetchImpl(`${MAL_API_URL}/manga/${id}/my_list_status`, {
      method: 'PUT',
      headers: {
        ...bearer(auth),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        status,
        is_rereading: repeating,
        num_chapters_read: String(payload.progress ?? 0),
        score: String(payload.score ?? 0),
      }).toString(),
    });
    const data = (await res.json()) as Record<string, any>;
    if (!res.ok) {
      throw new Error(
        `MyAnimeList update failed (${res.status})` +
          (data.message ? `: ${data.message}` : ''),
      );
    }
    let normalizedStatus = malToNormalized[data.status];
    if (!normalizedStatus && data.is_rereading) normalizedStatus = 'REPEATING';
    return {
      status: normalizedStatus || payload.status || 'CURRENT',
      progress: data.num_chapters_read ?? payload.progress ?? 0,
      score: data.score ?? payload.score ?? 0,
    };
  };

  return {
    revalidate: async (auth, clientId, clientSecret) => {
      if (!clientId) throw new Error('MyAnimeList client ID is not configured');
      if (!auth.refreshToken) throw new Error('No refresh token available');
      const params: Record<string, string> = {
        client_id: clientId,
        grant_type: 'refresh_token',
        refresh_token: auth.refreshToken,
      };
      if (clientSecret) params.client_secret = clientSecret;
      return malTokenRequest(fetchImpl, params);
    },
    handleSearch: async (search, auth) => {
      const searchUrl =
        `${MAL_API_URL}/manga?q=${encodeURIComponent(search)}` +
        `&fields=id,title,main_picture,media_type`;
      const response = await fetchImpl(searchUrl, { headers: bearer(auth) });
      if (response.status !== 200) return [];
      const { data } = (await response.json()) as { data: any[] };
      return data
        .filter(e => e.node.media_type === 'light_novel')
        .map(e => ({
          id: e.node.id,
          title: e.node.title,
          coverImage: e.node.main_picture?.large ?? '',
        }));
    },
    getUserListEntry: async (id, auth) => {
      const url =
        `${MAL_API_URL}/manga/${id}` +
        `?fields=id,num_chapters,my_list_status{start_date,finish_date}`;
      const response = await fetchImpl(url, {
        headers: {
          ...bearer(auth),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      });
      const data = (await response.json()) as Record<string, any>;
      if (!data.my_list_status) {
        const created = await updateEntry(
          id,
          { status: 'CURRENT', progress: 0, score: 0 },
          auth,
        );
        return { ...created, totalChapters: data.num_chapters };
      }
      return {
        status: malToNormalized[data.my_list_status.status] || 'CURRENT',
        score: data.my_list_status.score || 0,
        progress: data.my_list_status.num_chapters_read || 0,
        totalChapters: data.num_chapters,
      };
    },
    updateUserListEntry: updateEntry,
  };
};

// ---------------------------------------------------------------- MangaUpdates

const MU_API_URL = 'https://api.mangaupdates.com/v1';
const MU_CONTENT_TYPE = 'application/vnd.api+json';

export const mangaUpdatesToNormalized: Record<number, UserListStatus> = {
  0: 'CURRENT',
  2: 'COMPLETED',
  4: 'PAUSED',
  3: 'DROPPED',
  1: 'PLANNING',
};
const normalizedToMangaUpdates: Record<UserListStatus, number> = {
  CURRENT: 0,
  COMPLETED: 2,
  PAUSED: 4,
  DROPPED: 3,
  PLANNING: 1,
  REPEATING: 0,
};

export async function mangaUpdatesAuthenticate(
  fetchImpl: FetchImpl,
  username: string,
  password: string,
): Promise<AuthenticationResult> {
  const loginResponse = await fetchImpl(`${MU_API_URL}/account/login`, {
    method: 'PUT',
    headers: { 'Content-Type': MU_CONTENT_TYPE },
    body: JSON.stringify({ username, password }),
  });
  if (loginResponse.status !== 200) {
    const error = (await loginResponse.json().catch(() => ({}))) as {
      message?: string;
    };
    throw new Error(error.message || 'Invalid username or password');
  }
  const loginData = (await loginResponse.json()) as {
    context?: { session_token?: string };
  };
  const sessionToken = loginData.context?.session_token;
  if (!sessionToken) throw new Error('Failed to obtain session token');
  return {
    accessToken: sessionToken,
    refreshToken: undefined,
    expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
  };
}

const createMangaUpdatesClient = (fetchImpl: FetchImpl): TrackerClient => ({
  revalidate: async auth => {
    const response = await fetchImpl(`${MU_API_URL}/account/profile`, {
      headers: bearer(auth),
    });
    if (response.status === 200) return auth;
    throw new Error('Session expired, please re-authenticate');
  },
  handleSearch: async search => {
    const response = await fetchImpl(`${MU_API_URL}/series/search`, {
      method: 'POST',
      headers: { 'Content-Type': MU_CONTENT_TYPE },
      body: JSON.stringify({ search, filter_types: ['drama cd', 'novel'] }),
    });
    if (response.status !== 200) return [];
    const data = (await response.json()) as { results?: any[] };
    return (data.results || []).map(item => ({
      id: item.record.series_id,
      title: item.record.title,
      coverImage: item.record.image?.url?.original || '',
      totalChapters: undefined,
    }));
  },
  getUserListEntry: async (id, auth) => {
    try {
      const listResponse = await fetchImpl(`${MU_API_URL}/lists/series/${id}`, {
        headers: bearer(auth),
      });
      let status: UserListStatus = 'CURRENT';
      let progress = 0;
      if (listResponse.status === 200) {
        const listData = (await listResponse.json()) as any;
        status = mangaUpdatesToNormalized[listData.list_id] || 'CURRENT';
        progress = listData.status?.chapter || 0;
      }
      let score = 0;
      try {
        const ratingResponse = await fetchImpl(
          `${MU_API_URL}/series/${id}/rating`,
          { headers: bearer(auth) },
        );
        if (ratingResponse.status === 200) {
          const ratingData = (await ratingResponse.json()) as any;
          score = ratingData.rating || 0;
        }
      } catch {
        /* rating might not exist yet */
      }
      return { status, progress, score };
    } catch {
      return { status: 'CURRENT', progress: 0, score: 0 };
    }
  },
  updateUserListEntry: async (id, payload, auth) => {
    const statusCode = payload.status
      ? normalizedToMangaUpdates[payload.status]
      : normalizedToMangaUpdates.CURRENT;
    const headers = { ...bearer(auth), 'Content-Type': MU_CONTENT_TYPE };
    const updateBody = [
      {
        series: { id: Number(id) },
        list_id: statusCode,
        status: { chapter: Math.round(payload.progress || 0) },
      },
    ];
    let updateResponse = await fetchImpl(`${MU_API_URL}/lists/series/update`, {
      method: 'POST',
      headers,
      body: JSON.stringify(updateBody),
    });
    if (updateResponse.status !== 200) {
      const addResponse = await fetchImpl(`${MU_API_URL}/lists/series`, {
        method: 'POST',
        headers,
        body: JSON.stringify([{ series: { id: Number(id) }, list_id: statusCode }]),
      });
      if (addResponse.status === 200) {
        updateResponse = await fetchImpl(`${MU_API_URL}/lists/series/update`, {
          method: 'POST',
          headers,
          body: JSON.stringify(updateBody),
        });
      }
    }
    if (updateResponse.status !== 200) {
      throw new Error(
        `Failed to update MangaUpdates entry (${updateResponse.status})`,
      );
    }
    if (payload.score !== undefined) {
      if (payload.score > 0) {
        await fetchImpl(`${MU_API_URL}/series/${id}/rating`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ rating: payload.score }),
        });
      } else {
        await fetchImpl(`${MU_API_URL}/series/${id}/rating`, {
          method: 'DELETE',
          headers: bearer(auth),
        });
      }
    }
    return {
      status: payload.status || 'CURRENT',
      progress: Math.round(payload.progress || 0),
      score: payload.score !== undefined ? payload.score : 0,
    };
  },
});

// ---------------------------------------------------------------- Kitsu

const KITSU_BASE = 'https://kitsu.app/api/edge/';
const KITSU_LOGIN = 'https://kitsu.app/api/oauth/token';
const KITSU_ALGOLIA_KEY_URL = 'https://kitsu.app/api/edge/algolia-keys/media/';
const KITSU_ALGOLIA_APP_ID = 'AWQO5J657S';
const KITSU_ALGOLIA_URL = `https://${KITSU_ALGOLIA_APP_ID}-dsn.algolia.net/1/indexes/production_media/query/`;
const KITSU_ALGOLIA_FILTER =
  '&facetFilters=%5B%22kind%3Amanga%22%5D&attributesToRetrieve=' +
  '%5B%22synopsis%22%2C%22averageRating%22%2C%22canonicalTitle%22%2C%22chapterCount%22%2C%22' +
  'posterImage%22%2C%22startDate%22%2C%22subtype%22%2C%22endDate%22%2C%20%22id%22%5D';
/* Kitsu public OAuth credentials, as shipped in the Android source. */
const KITSU_CLIENT_ID =
  'dd031b32d2f56c990b1425efe6c42ad847e7fe3ab46bf1299f05ecd856bdb7dd';
const KITSU_CLIENT_SECRET =
  '54d7307928f63414defd96399fc31ba847961ceaecef3a5fd93144e960c0e151';
const VND_API_JSON = 'application/vnd.api+json';

export const kitsuToNormalized: Record<string, UserListStatus> = {
  current: 'CURRENT',
  completed: 'COMPLETED',
  on_hold: 'PAUSED',
  dropped: 'DROPPED',
  planned: 'PLANNING',
};
const normalizedToKitsu: Record<UserListStatus, string> = {
  CURRENT: 'current',
  COMPLETED: 'completed',
  PAUSED: 'on_hold',
  DROPPED: 'dropped',
  PLANNING: 'planned',
  REPEATING: 'current',
};

export const kitsuScoreToRatingTwenty = (score: number): number | null =>
  score <= 0 ? null : Math.max(2, Math.round(score * 2));
export const kitsuRatingTwentyToScore = (ratingTwenty: number | null): number =>
  ratingTwenty === null || ratingTwenty <= 0 ? 0 : ratingTwenty / 2;

interface KitsuOAuth {
  access_token: string;
  created_at: number;
  expires_in: number;
  refresh_token: string;
}

async function kitsuCurrentUser(
  fetchImpl: FetchImpl,
  accessToken: string,
): Promise<string> {
  const response = await fetchImpl(`${KITSU_BASE}users?filter[self]=true`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: VND_API_JSON },
  });
  if (response.status !== 200) throw new Error('Failed to get current user');
  const data = (await response.json()) as any;
  return data.data[0].id;
}

function kitsuAuthFromOAuth(
  oauth: KitsuOAuth,
  userId: string,
): AuthenticationResult {
  return {
    accessToken: oauth.access_token,
    refreshToken: oauth.refresh_token,
    expiresAt: new Date((oauth.created_at + oauth.expires_in) * 1000).toISOString(),
    meta: {
      userId,
      refreshToken: oauth.refresh_token,
      createdAt: oauth.created_at,
    },
  };
}

export async function kitsuAuthenticate(
  fetchImpl: FetchImpl,
  username: string,
  password: string,
): Promise<AuthenticationResult> {
  const response = await fetchImpl(KITSU_LOGIN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      username,
      password,
      grant_type: 'password',
      client_id: KITSU_CLIENT_ID,
      client_secret: KITSU_CLIENT_SECRET,
    }).toString(),
  });
  if (response.status !== 200) {
    const error = (await response.json().catch(() => ({}))) as {
      error_description?: string;
    };
    throw new Error(error.error_description || 'Invalid username or password');
  }
  const oauth = (await response.json()) as KitsuOAuth;
  const userId = await kitsuCurrentUser(fetchImpl, oauth.access_token);
  return kitsuAuthFromOAuth(oauth, userId);
}

const createKitsuClient = (fetchImpl: FetchImpl): TrackerClient => {
  const findLibraryEntry = async (
    mediaId: number | string,
    userId: string,
    accessToken: string,
  ): Promise<{ libraryId: string; entry: any } | null> => {
    const url =
      `${KITSU_BASE}library-entries?filter[manga_id]=${mediaId}` +
      `&filter[user_id]=${userId}&include=manga`;
    const response = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: VND_API_JSON },
    });
    if (response.status !== 200) return null;
    const data = (await response.json()) as any;
    if (data.data && data.data.length > 0) {
      return { libraryId: data.data[0].id, entry: data.data[0] };
    }
    return null;
  };

  const addToLibrary = async (
    mediaId: number | string,
    userId: string,
    status: string,
    progress: number,
    accessToken: string,
  ): Promise<string> => {
    const response = await fetchImpl(`${KITSU_BASE}library-entries`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': VND_API_JSON,
        Accept: VND_API_JSON,
      },
      body: JSON.stringify({
        data: {
          type: 'libraryEntries',
          attributes: { status, progress },
          relationships: {
            user: { data: { id: userId, type: 'users' } },
            media: { data: { id: String(mediaId), type: 'manga' } },
          },
        },
      }),
    });
    if (response.status !== 201 && response.status !== 200) {
      throw new Error('Failed to add to library');
    }
    const data = (await response.json()) as any;
    return data.data.id;
  };

  const updateLibraryEntry = async (
    libraryId: string,
    status: string,
    progress: number,
    ratingTwenty: number | null,
    accessToken: string,
  ): Promise<void> => {
    const response = await fetchImpl(`${KITSU_BASE}library-entries/${libraryId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': VND_API_JSON,
        Accept: VND_API_JSON,
      },
      body: JSON.stringify({
        data: {
          type: 'libraryEntries',
          id: libraryId,
          attributes: { status, progress, ratingTwenty },
        },
      }),
    });
    if (response.status !== 200) throw new Error('Failed to update library entry');
  };

  return {
    revalidate: async auth => {
      const refreshToken =
        (auth.meta as any)?.refreshToken ?? auth.refreshToken;
      if (!refreshToken) throw new Error('No refresh token available');
      const response = await fetchImpl(KITSU_LOGIN, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: KITSU_CLIENT_ID,
          client_secret: KITSU_CLIENT_SECRET,
        }).toString(),
      });
      if (response.status !== 200) {
        throw new Error('Session expired, please re-authenticate');
      }
      const oauth = (await response.json()) as KitsuOAuth;
      return kitsuAuthFromOAuth(oauth, (auth.meta as any)?.userId);
    },
    handleSearch: async (search, auth) => {
      try {
        const keyResponse = await fetchImpl(KITSU_ALGOLIA_KEY_URL, {
          headers: { ...bearer(auth), Accept: VND_API_JSON },
        });
        if (keyResponse.status !== 200) throw new Error('Failed to get Algolia key');
        const keyData = (await keyResponse.json()) as any;
        const response = await fetchImpl(KITSU_ALGOLIA_URL, {
          method: 'POST',
          headers: {
            'X-Algolia-Application-Id': KITSU_ALGOLIA_APP_ID,
            'X-Algolia-API-Key': keyData.media.key,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            params: `query=${encodeURIComponent(search)}${KITSU_ALGOLIA_FILTER}`,
          }),
        });
        if (response.status !== 200) return [];
        const data = (await response.json()) as { hits?: any[] };
        return (data.hits || [])
          .filter(hit => hit.subtype === 'novel')
          .map(hit => ({
            id: hit.id,
            title: hit.canonicalTitle,
            coverImage: hit.posterImage?.original || '',
            totalChapters: hit.chapterCount || undefined,
          }));
      } catch {
        return [];
      }
    },
    getUserListEntry: async (id, auth) => {
      try {
        const entry = await findLibraryEntry(
          id,
          (auth.meta as any)?.userId,
          auth.accessToken,
        );
        if (entry) {
          return {
            status:
              kitsuToNormalized[entry.entry.attributes.status] || 'CURRENT',
            progress: entry.entry.attributes.progress || 0,
            score: kitsuRatingTwentyToScore(
              entry.entry.attributes.ratingTwenty,
            ),
          };
        }
        return { status: 'CURRENT', progress: 0, score: 0 };
      } catch {
        return { status: 'CURRENT', progress: 0, score: 0 };
      }
    },
    updateUserListEntry: async (id, payload, auth) => {
      const status = payload.status
        ? normalizedToKitsu[payload.status]
        : 'current';
      const progress = Math.round(payload.progress || 0);
      const ratingTwenty = kitsuScoreToRatingTwenty(payload.score || 0);
      const userId = (auth.meta as any)?.userId;
      const existing = await findLibraryEntry(id, userId, auth.accessToken);
      if (existing) {
        await updateLibraryEntry(
          existing.libraryId,
          status,
          progress,
          ratingTwenty,
          auth.accessToken,
        );
      } else {
        const libraryId = await addToLibrary(
          id,
          userId,
          status,
          progress,
          auth.accessToken,
        );
        if (ratingTwenty !== null) {
          await updateLibraryEntry(
            libraryId,
            status,
            progress,
            ratingTwenty,
            auth.accessToken,
          );
        }
      }
      return {
        status: payload.status || 'CURRENT',
        progress,
        score: payload.score || 0,
      };
    },
  };
};

export function createTrackerClient(
  name: TrackerName,
  fetchImpl: FetchImpl = fetch,
): TrackerClient {
  switch (name) {
    case 'AniList':
      return createAniListClient(fetchImpl);
    case 'MyAnimeList':
      return createMalClient(fetchImpl);
    case 'MangaUpdates':
      return createMangaUpdatesClient(fetchImpl);
    case 'Kitsu':
      return createKitsuClient(fetchImpl);
  }
}

// ---------------------------------------------------------------- chapter number

/** Ported from Android src/utils/parseChapterNumber.ts. */
export function parseChapterNumber(
  novelName: string,
  chapterName: string,
  chapterNumber?: number | null,
): number {
  if (chapterNumber != null && chapterNumber > -1) return chapterNumber;
  if (!chapterName) return chapterNumber ?? -1;
  const basic = /(?<=ch[^\d]*[\s]*)([0-9]+)(\.[0-9]+)?(\.?[a-z]+)?/;
  const number = /([0-9]+)(\.[0-9]+)?(\.?[a-z]+)?/;
  const unwantedWhiteSpace = /\s(?=extra|special|omake)/g;
  const unwanted = /\b(?:v|ver|vol|version|volume|season|s)[^a-z]?[0-9]+/g;
  let name = chapterName.toLowerCase();
  name = name.replace((novelName ?? '').toLowerCase(), '').trim();
  name = name.replace(',', '.').replace('-', '.');
  name = name.replace(unwantedWhiteSpace, '');
  name = name.replace(unwanted, '');
  const fromMatch = (match: RegExpMatchArray | null): number | undefined => {
    if (!match) return undefined;
    const initial = Number(match[1]);
    const decimal = match[2];
    const alpha = match[3];
    let addition = 0;
    if (decimal != null) {
      addition = Number(decimal);
    } else if (alpha != null) {
      if (alpha.includes('extra')) addition = 0.99;
      else if (alpha.includes('omake')) addition = 0.98;
      else if (alpha.includes('special')) addition = 0.97;
      else {
        const trimmed = alpha.slice(1);
        if (trimmed.length === 1) {
          const n = trimmed.charCodeAt(0) - ('a'.charCodeAt(0) - 1);
          addition = n >= 10 ? 0 : n / 10;
        }
      }
    }
    return initial + addition;
  };
  return fromMatch(name.match(basic)) ?? fromMatch(name.match(number)) ?? chapterNumber ?? -1;
}

// ---------------------------------------------------------------- service

export const TRACKERS_KEY = 'TRACKERS';
export const ACTIVE_TRACKER_KEY = 'ACTIVE_TRACKER';
export const TRACKED_NOVEL_PREFIX = 'TRACKED_NOVEL_PREFIX';

export const trackedNovelKey = (novelId: number, trackerName: TrackerName) =>
  `${TRACKED_NOVEL_PREFIX}_${novelId}_${trackerName}`;

export interface TrackerState {
  authenticated: Partial<Record<TrackerName, { expiresAt: string }>>;
  activeTracker: string | null;
  clientIds: { AniList: string; MyAnimeList: string };
}

export class TrackerService {
  constructor(
    private settings: SettingsStore,
    private fetchImpl: FetchImpl = fetch,
  ) {}

  private authenticatedTrackers(): Partial<Record<TrackerName, TrackerMetadata>> {
    return this.settings.get(TRACKERS_KEY, {});
  }

  state(): TrackerState {
    const authenticated: TrackerState['authenticated'] = {};
    for (const [name, meta] of Object.entries(this.authenticatedTrackers())) {
      if (meta) {
        authenticated[name as TrackerName] = { expiresAt: meta.auth.expiresAt };
      }
    }
    return {
      authenticated,
      activeTracker: this.settings.get<string | null>(ACTIVE_TRACKER_KEY, null),
      clientIds: {
        AniList: this.settings.get('ANILIST_CLIENT_ID', ''),
        MyAnimeList: this.settings.get('MYANIMELIST_CLIENT_ID', ''),
      },
    };
  }

  setClientId(name: 'AniList' | 'MyAnimeList', clientId: string): void {
    this.settings.set(
      name === 'AniList' ? 'ANILIST_CLIENT_ID' : 'MYANIMELIST_CLIENT_ID',
      clientId.trim(),
    );
  }

  clientId(name: 'AniList' | 'MyAnimeList'): string {
    return this.settings.get(
      name === 'AniList' ? 'ANILIST_CLIENT_ID' : 'MYANIMELIST_CLIENT_ID',
      '',
    );
  }

  setTracker(name: TrackerName, auth: AuthenticationResult): void {
    const updated = { ...this.authenticatedTrackers(), [name]: { name, auth } };
    this.settings.set(TRACKERS_KEY, updated);
    this.settings.set(ACTIVE_TRACKER_KEY, name);
  }

  removeTracker(name: TrackerName): void {
    const trackers = { ...this.authenticatedTrackers() };
    delete trackers[name];
    if (Object.keys(trackers).length > 0) {
      this.settings.set(TRACKERS_KEY, trackers);
    } else {
      this.settings.delete(TRACKERS_KEY);
    }
    if (this.settings.get(ACTIVE_TRACKER_KEY, null) === name) {
      const remaining = Object.keys(trackers);
      if (remaining.length > 0) {
        this.settings.set(ACTIVE_TRACKER_KEY, remaining[0]);
      } else {
        this.settings.delete(ACTIVE_TRACKER_KEY);
      }
    }
  }

  private requireAuth(name: TrackerName): TrackerMetadata {
    const meta = this.authenticatedTrackers()[name];
    if (!meta) throw new Error(`Not logged in to ${name}`);
    return meta;
  }

  async loginWithCredentials(
    name: 'MangaUpdates' | 'Kitsu',
    username: string,
    password: string,
  ): Promise<void> {
    const auth =
      name === 'MangaUpdates'
        ? await mangaUpdatesAuthenticate(this.fetchImpl, username, password)
        : await kitsuAuthenticate(this.fetchImpl, username, password);
    this.setTracker(name, auth);
  }

  async revalidate(
    name: TrackerName,
    clientSecret?: string,
  ): Promise<void> {
    const meta = this.requireAuth(name);
    const client = createTrackerClient(name, this.fetchImpl);
    if (!client.revalidate) {
      throw new Error(`${name} does not support session refresh — log in again`);
    }
    const clientId =
      name === 'MyAnimeList' ? this.clientId('MyAnimeList') : undefined;
    const auth = await client.revalidate(meta.auth, clientId, clientSecret);
    this.setTracker(name, auth);
  }

  async search(name: TrackerName, query: string): Promise<SearchResult[]> {
    const meta = this.requireAuth(name);
    return createTrackerClient(name, this.fetchImpl).handleSearch(query, meta.auth);
  }

  trackedNovels(novelId: number): Partial<Record<TrackerName, TrackedNovel>> {
    const result: Partial<Record<TrackerName, TrackedNovel>> = {};
    for (const name of TRACKER_NAMES) {
      const data = this.settings.get<TrackedNovel | null>(
        trackedNovelKey(novelId, name),
        null,
      );
      if (data) result[name] = data;
    }
    return result;
  }

  async trackNovel(
    novelId: number,
    name: TrackerName,
    novel: SearchResult,
  ): Promise<TrackedNovel> {
    const meta = this.requireAuth(name);
    const entry = await createTrackerClient(name, this.fetchImpl).getUserListEntry(
      novel.id,
      meta.auth,
    );
    const tracked: TrackedNovel = {
      ...novel,
      ...entry,
      totalChapters: entry.totalChapters ?? novel.totalChapters,
    };
    this.settings.set(trackedNovelKey(novelId, name), tracked);
    return tracked;
  }

  untrackNovel(novelId: number, name: TrackerName): void {
    this.settings.delete(trackedNovelKey(novelId, name));
  }

  async updateTrackedNovel(
    novelId: number,
    name: TrackerName,
    data: Partial<UserListEntry>,
  ): Promise<TrackedNovel> {
    const meta = this.requireAuth(name);
    const current = this.trackedNovels(novelId)[name];
    if (!current) throw new Error(`Novel is not tracked on ${name}`);
    // Send the full entry so partial updates (e.g. progress only, as the
    // reader sends) don't reset status/score on trackers that take a
    // complete payload (MAL/MangaUpdates/Kitsu).
    const payload: Partial<UserListEntry> = {
      status: current.status,
      progress: current.progress,
      score: current.score,
      ...data,
    };
    const res = await createTrackerClient(name, this.fetchImpl).updateUserListEntry(
      current.id,
      payload,
      meta.auth,
    );
    const updated: TrackedNovel = {
      ...current,
      progress: res.progress,
      score: res.score,
      status: res.status,
      ...(res.totalChapters !== undefined
        ? { totalChapters: res.totalChapters ?? undefined }
        : {}),
    };
    this.settings.set(trackedNovelKey(novelId, name), updated);
    return updated;
  }

  /**
   * Reader hook (Android useChapter.updateTracker): when a chapter is
   * marked read, push its parsed chapter number as progress to every
   * authenticated tracker tracking this novel, only if it advances.
   * Returns per-tracker errors instead of throwing.
   */
  async updateProgressForChapter(
    novelId: number,
    novelName: string,
    chapterName: string,
    chapterNumber?: number | null,
  ): Promise<{ updated: TrackerName[]; errors: string[] }> {
    const progress = parseChapterNumber(novelName, chapterName, chapterNumber);
    const tracked = this.trackedNovels(novelId);
    const updated: TrackerName[] = [];
    const errors: string[] = [];
    await Promise.all(
      (Object.keys(tracked) as TrackerName[]).map(async name => {
        const current = tracked[name];
        if (!current || progress <= current.progress) return;
        if (!this.authenticatedTrackers()[name]) return;
        try {
          await this.updateTrackedNovel(novelId, name, { progress });
          updated.push(name);
        } catch (e) {
          errors.push(
            `Failed to update ${name}: ${e instanceof Error ? e.message : e}`,
          );
        }
      }),
    );
    return { updated, errors };
  }
}
