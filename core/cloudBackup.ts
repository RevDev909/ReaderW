import * as crypto from 'crypto';
import JSZip from 'jszip';
import { Parser } from 'htmlparser2';
import { SettingsStore } from './settings';
import { SecretStore } from './secrets';

/**
 * Cloud backup transports, ported from Android:
 *  - src/api/s3/{index,signer,xml,types}.ts + hooks/persisted/useS3Backup.ts
 *  - src/api/webdav/{index,types}.ts + hooks/persisted/useWebDavBackup.ts
 *  - src/api/drive/{index,request,types}.ts + services/backup/drive
 * See understanding/data/cloud-sync.md.
 *
 * S3/WebDAV transport the single-archive backup (core/backup.ts) with
 * create-only uploads. Drive stores the same backup as a folder of
 * section zips: LNReader/<name>.backup/{data,plugins,novel-files}.zip,
 * so Android and Windows see each other's Drive backups.
 *
 * Config shapes, MMKV keys, defaults, and the configVersion secret
 * pattern are identical to Android. Secrets live in the SecretStore
 * (DPAPI via safeStorage), never in settings, so backups exclude them.
 */

export type FetchImpl = typeof fetch;

export interface CloudBackupItem {
  name: string;
  /** S3 object key / WebDAV remote path / Drive folder id. */
  id: string;
  lastModified?: string;
  size?: number;
}

// ---------------------------------------------------------------- S3

export const S3_BACKUP_CONFIG = 'S3_BACKUP_CONFIG';
const S3_SECRET_PREFIX = 'lnreader_s3_secret_key_';
export const DEFAULT_S3_PREFIX = 'LNReader/';
export const DEFAULT_S3_REGION = 'us-east-1';

export interface S3StoredConfig {
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  accessKeyId: string;
  forcePathStyle: boolean;
  configVersion?: number;
}
export interface S3Config extends S3StoredConfig {
  secretAccessKey: string;
}
export type S3ResolvedConfig = S3Config & { configVersion: number };

export const normalizeS3Prefix = (prefix?: string): string => {
  const trimmed = (prefix ?? '').trim().replace(/^\/+/, '');
  if (!trimmed) return '';
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
};

export const ensureBackupZipName = (name: string): string => {
  const trimmed = name.trim().replace(/[\\/]+/g, '_');
  return trimmed.toLowerCase().endsWith('.zip') ? trimmed : `${trimmed}.zip`;
};

export function getS3Config(
  settings: SettingsStore,
  secrets: SecretStore,
): S3ResolvedConfig | null {
  const stored = settings.get<S3StoredConfig | null>(S3_BACKUP_CONFIG, null);
  if (
    !stored?.endpoint?.trim() ||
    !stored?.bucket?.trim() ||
    !stored?.accessKeyId?.trim() ||
    typeof stored.configVersion !== 'number'
  ) {
    return null;
  }
  const secretAccessKey = secrets.get(`${S3_SECRET_PREFIX}${stored.configVersion}`);
  if (!secretAccessKey) return null;
  return {
    endpoint: stored.endpoint.trim(),
    region: stored.region?.trim() || DEFAULT_S3_REGION,
    bucket: stored.bucket.trim(),
    prefix: normalizeS3Prefix(stored.prefix ?? DEFAULT_S3_PREFIX),
    accessKeyId: stored.accessKeyId.trim(),
    forcePathStyle: stored.forcePathStyle ?? true,
    configVersion: stored.configVersion,
    secretAccessKey,
  };
}

export function saveS3Config(
  settings: SettingsStore,
  secrets: SecretStore,
  config: S3Config,
): S3ResolvedConfig {
  const previous = settings.get<S3StoredConfig | null>(S3_BACKUP_CONFIG, null);
  const configVersion = Math.max(Date.now(), (previous?.configVersion ?? 0) + 1);
  const stored: S3StoredConfig = {
    endpoint: config.endpoint.trim(),
    region: config.region.trim() || DEFAULT_S3_REGION,
    bucket: config.bucket.trim(),
    prefix: normalizeS3Prefix(config.prefix),
    accessKeyId: config.accessKeyId.trim(),
    forcePathStyle: config.forcePathStyle,
    configVersion,
  };
  // Secret first, then config, then delete the old secret: a crash never
  // leaves config pointing at a missing secret (Android pattern).
  secrets.set(`${S3_SECRET_PREFIX}${configVersion}`, config.secretAccessKey);
  settings.set(S3_BACKUP_CONFIG, stored);
  if (
    typeof previous?.configVersion === 'number' &&
    previous.configVersion !== configVersion
  ) {
    secrets.delete(`${S3_SECRET_PREFIX}${previous.configVersion}`);
  }
  return { ...stored, configVersion, secretAccessKey: config.secretAccessKey };
}

export function clearS3Config(settings: SettingsStore, secrets: SecretStore): void {
  const previous = settings.get<S3StoredConfig | null>(S3_BACKUP_CONFIG, null);
  settings.delete(S3_BACKUP_CONFIG);
  if (typeof previous?.configVersion === 'number') {
    secrets.delete(`${S3_SECRET_PREFIX}${previous.configVersion}`);
  }
}

// --- SigV4 (Android uses @smithy/signature-v4; hand-rolled with node:crypto)

export const EMPTY_SHA256_HEX =
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

export const encodeRfc3986 = (value: string): string =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

export const encodeS3Path = (path: string): string =>
  path.split('/').map(segment => encodeRfc3986(segment)).join('/');

export interface BuiltS3Target {
  protocol: string;
  hostname: string;
  hostHeader: string;
  path: string;
  url: string;
}

export const buildS3Target = (
  config: Pick<S3Config, 'endpoint' | 'bucket' | 'forcePathStyle'>,
  objectKey?: string,
  query?: Record<string, string>,
): BuiltS3Target => {
  const endpointRaw = config.endpoint.trim();
  if (!endpointRaw) throw new Error('S3 endpoint URL is required');
  const bucket = config.bucket.trim();
  if (!bucket) throw new Error('S3 bucket name is required');
  const parsed = new URL(
    /^[a-z][a-z\d+\-.]*:\/\//i.test(endpointRaw)
      ? endpointRaw
      : `https://${endpointRaw}`,
  );
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('S3 endpoint URL must use http:// or https://');
  }
  const basePath = parsed.pathname.replace(/\/+$/, '');
  const cleanKey = objectKey ? objectKey.replace(/^\/+/, '') : '';
  const hostname = config.forcePathStyle
    ? parsed.hostname
    : `${bucket}.${parsed.hostname}`;
  const hostHeader = parsed.port ? `${hostname}:${parsed.port}` : hostname;
  let path: string;
  if (config.forcePathStyle) {
    const encodedBucket = encodeRfc3986(bucket);
    path = cleanKey
      ? `${basePath}/${encodedBucket}/${encodeS3Path(cleanKey)}`
      : `${basePath}/${encodedBucket}`;
  } else {
    path = cleanKey ? `${basePath}/${encodeS3Path(cleanKey)}` : `${basePath}/`;
  }
  if (!path.startsWith('/')) path = `/${path}`;
  let queryString = '';
  if (query && Object.keys(query).length > 0) {
    queryString =
      '?' +
      Object.keys(query)
        .sort()
        .map(k => `${encodeRfc3986(k)}=${encodeRfc3986(query[k])}`)
        .join('&');
  }
  return {
    protocol: parsed.protocol,
    hostname,
    hostHeader,
    path,
    url: `${parsed.protocol}//${hostHeader}${path}${queryString}`,
  };
};

const sha256Hex = (data: string | Buffer): string =>
  crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key: Buffer | string, data: string): Buffer =>
  crypto.createHmac('sha256', key).update(data).digest();

export interface SignedS3Request {
  url: string;
  headers: Record<string, string>;
}

export const signS3Request = ({
  config,
  method,
  objectKey,
  query,
  headers: extraHeaders,
  payloadHash = EMPTY_SHA256_HEX,
  signingDate = new Date(),
}: {
  config: S3Config;
  method: 'GET' | 'PUT' | 'DELETE' | 'HEAD';
  objectKey?: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  payloadHash?: string;
  signingDate?: Date;
}): SignedS3Request => {
  const target = buildS3Target(config, objectKey, query);
  const region = config.region.trim() || DEFAULT_S3_REGION;
  const amzDate = signingDate
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
  const dateStamp = amzDate.slice(0, 8);

  const headers: Record<string, string> = {
    host: target.hostHeader,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...Object.fromEntries(
      Object.entries(extraHeaders ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
    ),
  };
  const signedHeaderNames = Object.keys(headers).sort();
  const canonicalHeaders = signedHeaderNames
    .map(name => `${name}:${headers[name].trim().replace(/\s+/g, ' ')}\n`)
    .join('');
  const canonicalQuery = query
    ? Object.keys(query)
        .sort()
        .map(k => `${encodeRfc3986(k)}=${encodeRfc3986(query[k])}`)
        .join('&')
    : '';
  const canonicalRequest = [
    method,
    target.path,
    canonicalQuery,
    canonicalHeaders,
    signedHeaderNames.join(';'),
    payloadHash,
  ].join('\n');
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    sha256Hex(canonicalRequest),
  ].join('\n');
  const kDate = hmac(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto
    .createHmac('sha256', kSigning)
    .update(stringToSign)
    .digest('hex');
  headers['Authorization'] =
    `AWS4-HMAC-SHA256 Credential=${config.accessKeyId.trim()}/${scope}, ` +
    `SignedHeaders=${signedHeaderNames.join(';')}, Signature=${signature}`;
  return { url: target.url, headers };
};

// --- S3 XML (ported from Android xml.ts, htmlparser2 based)

const localTagName = (name: string): string => {
  const idx = name.lastIndexOf(':');
  return idx >= 0 ? name.slice(idx + 1) : name;
};

export const parseS3ErrorXml = (
  xml: string,
): { code?: string; message?: string } => {
  let code: string | undefined;
  let message: string | undefined;
  const tagStack: string[] = [];
  let currentText = '';
  const isErrorLeaf = () => {
    const depth = tagStack.length;
    const current = tagStack[depth - 1];
    return (
      depth >= 2 &&
      tagStack[depth - 2] === 'Error' &&
      (current === 'Code' || current === 'Message')
    );
  };
  const parser = new Parser(
    {
      onopentag(rawName) {
        tagStack.push(localTagName(rawName));
        currentText = '';
      },
      ontext(text) {
        if (isErrorLeaf()) currentText += text;
      },
      onclosetag(rawName) {
        const tag = localTagName(rawName);
        if (isErrorLeaf() && tagStack[tagStack.length - 1] === tag) {
          const value = currentText.trim();
          if (tag === 'Code' && code === undefined && value) code = value;
          else if (tag === 'Message' && message === undefined && value)
            message = value;
        }
        if (tagStack[tagStack.length - 1] === tag) tagStack.pop();
        currentText = '';
      },
    },
    { xmlMode: true, decodeEntities: true },
  );
  parser.write(xml);
  parser.end();
  return { code, message };
};

export interface S3ListEntry {
  key: string;
  lastModified?: string;
  size?: number;
}

export const parseListObjectsV2Xml = (
  xml: string,
): { entries: S3ListEntry[]; isTruncated: boolean; nextContinuationToken?: string } => {
  const entries: S3ListEntry[] = [];
  let isTruncated = false;
  let nextContinuationToken: string | undefined;
  let sawRoot = false;
  const tagStack: string[] = [];
  let currentText = '';
  let currentEntry: Partial<S3ListEntry> = {};
  const rootLeaves = new Set(['IsTruncated', 'NextContinuationToken']);
  const contentsLeaves = new Set(['Key', 'LastModified', 'Size']);
  const isTrackedLeaf = () => {
    if (tagStack[0] !== 'ListBucketResult') return false;
    if (tagStack.length === 2) return rootLeaves.has(tagStack[1]);
    if (tagStack.length === 3 && tagStack[1] === 'Contents')
      return contentsLeaves.has(tagStack[2]);
    return false;
  };
  const parser = new Parser(
    {
      onopentag(rawName) {
        const tag = localTagName(rawName);
        tagStack.push(tag);
        currentText = '';
        if (tagStack.length === 1 && tag === 'ListBucketResult') sawRoot = true;
        else if (
          tagStack.length === 2 &&
          tagStack[0] === 'ListBucketResult' &&
          tag === 'Contents'
        ) {
          currentEntry = {};
        }
      },
      ontext(text) {
        if (isTrackedLeaf()) currentText += text;
      },
      onclosetag(rawName) {
        const tag = localTagName(rawName);
        if (
          tagStack[0] === 'ListBucketResult' &&
          tagStack[tagStack.length - 1] === tag
        ) {
          if (tagStack.length === 2) {
            if (tag === 'Contents') {
              if (currentEntry.key) {
                entries.push({
                  key: currentEntry.key,
                  lastModified: currentEntry.lastModified,
                  size: currentEntry.size,
                });
              }
              currentEntry = {};
            } else if (tag === 'IsTruncated') {
              isTruncated = currentText.trim().toLowerCase() === 'true';
            } else if (tag === 'NextContinuationToken') {
              nextContinuationToken = currentText.length > 0 ? currentText : undefined;
            }
          } else if (tagStack.length === 3 && tagStack[1] === 'Contents') {
            if (tag === 'Key') currentEntry.key = currentText;
            else if (tag === 'LastModified')
              currentEntry.lastModified = currentText.trim() || undefined;
            else if (tag === 'Size') {
              const parsed = Number(currentText.trim());
              currentEntry.size =
                currentText.trim() !== '' && Number.isFinite(parsed) && parsed >= 0
                  ? parsed
                  : undefined;
            }
          }
        }
        if (tagStack[tagStack.length - 1] === tag) tagStack.pop();
        currentText = '';
      },
    },
    { xmlMode: true, decodeEntities: true },
  );
  parser.write(xml);
  parser.end();
  if (!sawRoot) {
    const error = parseS3ErrorXml(xml);
    if (error.code && error.message)
      throw new Error(`S3 error: ${error.code} - ${error.message}`);
    if (error.code || error.message)
      throw new Error(`S3 error: ${error.code ?? error.message}`);
    throw new Error('Invalid S3 ListObjectsV2 XML response');
  }
  return { entries, isTruncated, nextContinuationToken };
};

const formatS3Error = (action: string, status: number, body?: string): Error => {
  if (body) {
    const parsed = parseS3ErrorXml(body);
    if (parsed.code && parsed.message)
      return new Error(`S3 ${action} failed (${status}): ${parsed.code} - ${parsed.message}`);
    if (parsed.code || parsed.message)
      return new Error(`S3 ${action} failed (${status}): ${parsed.code ?? parsed.message}`);
  }
  return new Error(`S3 ${action} failed (${status})`);
};

const parseTimestamp = (value?: string): number => {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
};

const sortNewestFirst = (items: CloudBackupItem[]): CloudBackupItem[] =>
  items.sort((a, b) => {
    const diff = parseTimestamp(b.lastModified) - parseTimestamp(a.lastModified);
    return diff !== 0 ? diff : b.name.localeCompare(a.name);
  });

export class S3BackupClient {
  constructor(
    private config: S3Config,
    private fetchImpl: FetchImpl = fetch,
  ) {}

  async testConnection(): Promise<void> {
    const prefix = normalizeS3Prefix(this.config.prefix);
    const query: Record<string, string> = { 'list-type': '2', 'max-keys': '1' };
    if (prefix) query.prefix = prefix;
    const signed = signS3Request({ config: this.config, method: 'GET', query });
    const res = await this.fetchImpl(signed.url, {
      method: 'GET',
      headers: signed.headers,
    });
    const body = await res.text().catch(() => '');
    if (!res.ok) throw formatS3Error('connection test', res.status, body);
    parseListObjectsV2Xml(body);
  }

  async listBackups(): Promise<CloudBackupItem[]> {
    const prefix = normalizeS3Prefix(this.config.prefix);
    const backups: CloudBackupItem[] = [];
    let continuationToken: string | undefined;
    const seenTokens = new Set<string>();
    do {
      const query: Record<string, string> = { 'list-type': '2', delimiter: '/' };
      if (prefix) query.prefix = prefix;
      if (continuationToken) query['continuation-token'] = continuationToken;
      const signed = signS3Request({ config: this.config, method: 'GET', query });
      const res = await this.fetchImpl(signed.url, {
        method: 'GET',
        headers: signed.headers,
      });
      const xml = await res.text();
      if (!res.ok) throw formatS3Error('list', res.status, xml);
      const page = parseListObjectsV2Xml(xml);
      for (const entry of page.entries) {
        if (!entry.key.toLowerCase().endsWith('.zip')) continue;
        const relativeName =
          prefix && entry.key.startsWith(prefix)
            ? entry.key.slice(prefix.length)
            : entry.key;
        backups.push({
          name: relativeName.split('/').pop() || relativeName,
          id: entry.key,
          lastModified: entry.lastModified,
          size: entry.size,
        });
      }
      const nextToken = page.isTruncated ? page.nextContinuationToken : undefined;
      if (nextToken && !seenTokens.has(nextToken)) {
        seenTokens.add(nextToken);
        continuationToken = nextToken;
      } else {
        continuationToken = undefined;
      }
    } while (continuationToken);
    return sortNewestFirst(backups);
  }

  async uploadBackup(backupName: string, archive: Buffer): Promise<string> {
    const filename = ensureBackupZipName(backupName);
    const key = `${normalizeS3Prefix(this.config.prefix)}${filename}`;
    const signed = signS3Request({
      config: this.config,
      method: 'PUT',
      objectKey: key,
      payloadHash: sha256Hex(archive),
      headers: {
        'content-type': 'application/zip',
        // Create-only: never silently replace an existing archive.
        'if-none-match': '*',
      },
    });
    const res = await this.fetchImpl(signed.url, {
      method: 'PUT',
      headers: signed.headers,
      body: new Uint8Array(archive),
    });
    if (res.status === 412) {
      throw new Error(`A backup named "${filename}" already exists`);
    }
    if (res.status === 409) {
      const body = await res.text().catch(() => '');
      if (parseS3ErrorXml(body).code === 'ConditionalRequestConflict') {
        throw new Error(`A backup named "${filename}" already exists`);
      }
      throw formatS3Error('upload', res.status, body);
    }
    if (!res.ok) {
      throw formatS3Error('upload', res.status, await res.text().catch(() => ''));
    }
    return key;
  }

  async downloadBackup(objectKey: string): Promise<Buffer> {
    const signed = signS3Request({
      config: this.config,
      method: 'GET',
      objectKey,
    });
    const res = await this.fetchImpl(signed.url, {
      method: 'GET',
      headers: signed.headers,
    });
    if (!res.ok) {
      throw formatS3Error('download', res.status, await res.text().catch(() => ''));
    }
    return Buffer.from(await res.arrayBuffer());
  }

  async deleteBackup(objectKey: string): Promise<void> {
    const signed = signS3Request({
      config: this.config,
      method: 'DELETE',
      objectKey,
    });
    const res = await this.fetchImpl(signed.url, {
      method: 'DELETE',
      headers: signed.headers,
    });
    if (!res.ok && res.status !== 204) {
      throw formatS3Error('delete', res.status, await res.text().catch(() => ''));
    }
  }
}

// ---------------------------------------------------------------- WebDAV

export const WEBDAV_BACKUP_CONFIG = 'WEBDAV_BACKUP_CONFIG';
const WEBDAV_PASSWORD_PREFIX = 'lnreader_webdav_password_';
export const DEFAULT_WEBDAV_REMOTE_PATH = '/LNReader';

export interface WebDavStoredConfig {
  url: string;
  remotePath: string;
  username: string;
  configVersion?: number;
}
export interface WebDavConfig extends WebDavStoredConfig {
  password: string;
}
export type WebDavResolvedConfig = WebDavConfig & { configVersion: number };

export const normalizeWebDavUrl = (url: string): string => {
  const trimmed = url.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  const withScheme = /^[a-z][a-z\d+\-.]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  const parsed = new URL(withScheme);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('WebDAV server URL must use http:// or https://');
  }
  return withScheme;
};

export const normalizeRemotePath = (remotePath?: string): string => {
  const trimmed = (remotePath ?? '').trim();
  if (!trimmed || trimmed === '/') return '/';
  const withoutTrailing = trimmed.replace(/\/+$/, '');
  return withoutTrailing.startsWith('/') ? withoutTrailing : `/${withoutTrailing}`;
};

export const joinWebDavPath = (dir: string, filename: string): string => {
  const normalizedDir = normalizeRemotePath(dir);
  const cleanFile = filename.replace(/^\/+/, '');
  return normalizedDir === '/' ? `/${cleanFile}` : `${normalizedDir}/${cleanFile}`;
};

const encodePathSegments = (remotePath: string): string =>
  normalizeRemotePath(remotePath)
    .split('/')
    .map((segment, index) => (index === 0 ? '' : encodeURIComponent(segment)))
    .join('/');

export const buildWebDavFileUrl = (baseUrl: string, remotePath: string): string =>
  `${normalizeWebDavUrl(baseUrl)}${encodePathSegments(remotePath)}`;

export const buildWebDavAuthHeaders = (
  config: Pick<WebDavConfig, 'username' | 'password'>,
): Record<string, string> => {
  if (!config.username && !config.password) return {};
  return {
    Authorization: `Basic ${Buffer.from(
      `${config.username}:${config.password}`,
      'utf8',
    ).toString('base64')}`,
  };
};

export function getWebDavConfig(
  settings: SettingsStore,
  secrets: SecretStore,
): WebDavResolvedConfig | null {
  const stored = settings.get<WebDavStoredConfig | null>(WEBDAV_BACKUP_CONFIG, null);
  if (!stored?.url?.trim() || typeof stored.configVersion !== 'number') return null;
  return {
    url: normalizeWebDavUrl(stored.url),
    remotePath: normalizeRemotePath(stored.remotePath || DEFAULT_WEBDAV_REMOTE_PATH),
    username: stored.username ?? '',
    configVersion: stored.configVersion,
    password: secrets.get(`${WEBDAV_PASSWORD_PREFIX}${stored.configVersion}`) ?? '',
  };
}

export function saveWebDavConfig(
  settings: SettingsStore,
  secrets: SecretStore,
  config: WebDavConfig,
): WebDavResolvedConfig {
  const previous = settings.get<WebDavStoredConfig | null>(WEBDAV_BACKUP_CONFIG, null);
  const configVersion = Math.max(Date.now(), (previous?.configVersion ?? 0) + 1);
  const stored: WebDavStoredConfig = {
    url: normalizeWebDavUrl(config.url),
    remotePath: normalizeRemotePath(config.remotePath || DEFAULT_WEBDAV_REMOTE_PATH),
    username: config.username.trim(),
    configVersion,
  };
  if (config.password) {
    secrets.set(`${WEBDAV_PASSWORD_PREFIX}${configVersion}`, config.password);
  }
  settings.set(WEBDAV_BACKUP_CONFIG, stored);
  if (
    typeof previous?.configVersion === 'number' &&
    previous.configVersion !== configVersion
  ) {
    secrets.delete(`${WEBDAV_PASSWORD_PREFIX}${previous.configVersion}`);
  }
  return { ...stored, configVersion, password: config.password };
}

export function clearWebDavConfig(
  settings: SettingsStore,
  secrets: SecretStore,
): void {
  const previous = settings.get<WebDavStoredConfig | null>(WEBDAV_BACKUP_CONFIG, null);
  settings.delete(WEBDAV_BACKUP_CONFIG);
  if (typeof previous?.configVersion === 'number') {
    secrets.delete(`${WEBDAV_PASSWORD_PREFIX}${previous.configVersion}`);
  }
}

export interface WebDavEntry {
  href: string;
  isCollection: boolean;
  size?: number;
  lastModified?: string;
}

/** Parse a DAV multistatus body (PROPFIND response). */
export const parseWebDavMultistatus = (xml: string): WebDavEntry[] => {
  const entries: WebDavEntry[] = [];
  const tagStack: string[] = [];
  let currentText = '';
  let current: Partial<WebDavEntry> & { inResourceType?: boolean } = {};
  const parser = new Parser(
    {
      onopentag(rawName) {
        const tag = localTagName(rawName);
        tagStack.push(tag);
        currentText = '';
        if (tag === 'response') current = {};
        if (tag === 'collection' && current.inResourceType) {
          current.isCollection = true;
        }
        if (tag === 'resourcetype') current.inResourceType = true;
      },
      ontext(text) {
        currentText += text;
      },
      onclosetag(rawName) {
        const tag = localTagName(rawName);
        const value = currentText.trim();
        if (tag === 'href' && value) current.href = value;
        else if (tag === 'getcontentlength' && value) {
          const parsed = Number(value);
          if (Number.isFinite(parsed)) current.size = parsed;
        } else if (tag === 'getlastmodified' && value) {
          const parsed = Date.parse(value);
          current.lastModified = Number.isNaN(parsed)
            ? value
            : new Date(parsed).toISOString();
        } else if (tag === 'resourcetype') {
          current.inResourceType = false;
        } else if (tag === 'response' && current.href) {
          entries.push({
            href: current.href,
            isCollection: !!current.isCollection,
            size: current.size,
            lastModified: current.lastModified,
          });
          current = {};
        }
        if (tagStack[tagStack.length - 1] === tag) tagStack.pop();
        currentText = '';
      },
    },
    { xmlMode: true, decodeEntities: true },
  );
  parser.write(xml);
  parser.end();
  return entries;
};

const PROPFIND_BODY =
  '<?xml version="1.0" encoding="utf-8"?>' +
  '<propfind xmlns="DAV:"><prop><resourcetype/><getcontentlength/>' +
  '<getlastmodified/></prop></propfind>';

export class WebDavBackupClient {
  constructor(
    private config: WebDavConfig,
    private fetchImpl: FetchImpl = fetch,
  ) {
    if (!normalizeWebDavUrl(config.url)) {
      throw new Error('WebDAV server URL is required');
    }
  }

  private async request(
    method: string,
    remotePath: string,
    init: { headers?: Record<string, string>; body?: string | Uint8Array } = {},
  ): Promise<Response> {
    return this.fetchImpl(buildWebDavFileUrl(this.config.url, remotePath), {
      method,
      headers: { ...buildWebDavAuthHeaders(this.config), ...init.headers },
      body: init.body as BodyInit,
    });
  }

  private async propfind(remotePath: string, depth: '0' | '1'): Promise<Response> {
    return this.request('PROPFIND', remotePath, {
      headers: { Depth: depth, 'Content-Type': 'application/xml; charset=utf-8' },
      body: PROPFIND_BODY,
    });
  }

  private async assertOk(action: string, res: Response): Promise<void> {
    if (res.ok || res.status === 207) return;
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `WebDAV ${action} failed (${res.status}): authentication failed — check username/password`,
      );
    }
    const snippet = (await res.text().catch(() => '')).trim().slice(0, 200);
    throw new Error(
      snippet
        ? `WebDAV ${action} failed (${res.status}): ${snippet}`
        : `WebDAV ${action} failed (${res.status})`,
    );
  }

  async testConnection(): Promise<void> {
    const targetPath = normalizeRemotePath(this.config.remotePath);
    if (targetPath === '/') {
      await this.assertOk('connection test', await this.propfind('/', '0'));
      return;
    }
    const res = await this.propfind(targetPath, '0');
    if (res.status === 404) {
      // Folder does not exist yet; the server itself must still answer.
      await this.assertOk('connection test', await this.propfind('/', '0'));
      return;
    }
    await this.assertOk('connection test', res);
  }

  async ensureDirectory(): Promise<void> {
    const targetPath = normalizeRemotePath(this.config.remotePath);
    if (targetPath === '/') return;
    const segments = targetPath.split('/').filter(Boolean);
    let current = '';
    for (const segment of segments) {
      current += `/${segment}`;
      const existing = await this.propfind(current, '0');
      if (existing.ok || existing.status === 207) continue;
      if (existing.status !== 404) {
        await this.assertOk('create directory', existing);
      }
      const created = await this.request('MKCOL', current);
      // 405 = already exists (some servers), 301 = redirect to trailing slash.
      if (!created.ok && created.status !== 405 && created.status !== 301) {
        await this.assertOk('create directory', created);
      }
    }
  }

  async listBackups(): Promise<CloudBackupItem[]> {
    const targetPath = normalizeRemotePath(this.config.remotePath);
    const res = await this.propfind(targetPath, '1');
    if (res.status === 404) return [];
    await this.assertOk('list', res);
    const entries = parseWebDavMultistatus(await res.text());
    const basePathname = (() => {
      try {
        return new URL(normalizeWebDavUrl(this.config.url)).pathname.replace(
          /\/+$/,
          '',
        );
      } catch {
        return '';
      }
    })();
    const items: CloudBackupItem[] = [];
    for (const entry of entries) {
      if (entry.isCollection) continue;
      let pathname: string;
      try {
        pathname = decodeURIComponent(new URL(entry.href, 'http://dav.invalid').pathname);
      } catch {
        pathname = entry.href;
      }
      if (basePathname && pathname.startsWith(basePathname)) {
        pathname = pathname.slice(basePathname.length) || '/';
      }
      const name = pathname.split('/').filter(Boolean).pop() ?? '';
      if (!name.toLowerCase().endsWith('.zip')) continue;
      // Skip the directory itself if a server reports it as a file.
      if (normalizeRemotePath(pathname) === targetPath) continue;
      items.push({
        name,
        id: normalizeRemotePath(pathname),
        lastModified: entry.lastModified,
        size: entry.size,
      });
    }
    return sortNewestFirst(items);
  }

  async uploadBackup(backupName: string, archive: Buffer): Promise<string> {
    const filename = ensureBackupZipName(backupName);
    const remoteFilePath = joinWebDavPath(this.config.remotePath, filename);
    const put = () =>
      this.request('PUT', remoteFilePath, {
        headers: {
          'Content-Type': 'application/zip',
          // Create-only: never silently replace an existing archive.
          'If-None-Match': '*',
        },
        body: new Uint8Array(archive),
      });
    let res = await put();
    // Create the remote folder lazily on first upload (Android behaviour).
    if (res.status === 404 || res.status === 409) {
      await this.ensureDirectory();
      res = await put();
    }
    if (res.status === 412) {
      throw new Error(`A backup named "${filename}" already exists`);
    }
    await this.assertOk('upload', res);
    return remoteFilePath;
  }

  async downloadBackup(remotePath: string): Promise<Buffer> {
    const res = await this.request('GET', remotePath);
    await this.assertOk('download', res);
    return Buffer.from(await res.arrayBuffer());
  }

  async deleteBackup(remotePath: string): Promise<void> {
    const res = await this.request('DELETE', normalizeRemotePath(remotePath));
    await this.assertOk('delete', res);
  }
}

// ---------------------------------------------------------------- Google Drive

export const DRIVE_ROOT_FOLDER_NAME = 'LNReader';
const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
const DRIVE_MARK = '(Do not change this!) LNReader-Drive';
const DRIVE_BASE = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const DRIVE_FILE_FIELDS = 'id, name, description, createdTime, parents, size';
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

export interface DriveFile {
  id: string;
  name: string;
  mimeType?: string;
  parents?: string[];
  description?: string;
  createdTime?: string;
  size?: string;
}

export class DriveRequestError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'DriveRequestError';
  }
}

export const escapeDriveQueryValue = (value: string): string =>
  value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

/**
 * Drive client. The access token comes from a provider callback (the
 * main process owns the OAuth loopback flow + refresh-token storage),
 * mirroring Android's per-request GoogleSignin.getTokens().
 */
export class DriveBackupClient {
  constructor(
    private getAccessToken: () => Promise<string>,
    private fetchImpl: FetchImpl = fetch,
  ) {}

  private async request(
    url: string,
    init: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array } = {},
  ): Promise<Response> {
    const token = await this.getAccessToken();
    const res = await this.fetchImpl(url, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...init.headers,
      },
      body: init.body as BodyInit,
    });
    if (!res.ok) {
      let detail = res.statusText;
      try {
        const body = (await res.clone().json()) as {
          error?: { message?: string };
        };
        detail = body?.error?.message || detail;
      } catch {
        /* non-JSON error body */
      }
      throw new DriveRequestError(
        `Google Drive request failed (${res.status}): ${detail}`,
        res.status,
      );
    }
    return res;
  }

  private async listAll(q: string, orderBy?: string): Promise<DriveFile[]> {
    let files: DriveFile[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        q,
        pageSize: '1000',
        fields: `nextPageToken, files(${DRIVE_FILE_FIELDS})`,
      });
      if (orderBy) params.set('orderBy', orderBy);
      if (pageToken) params.set('pageToken', pageToken);
      const res = await this.request(`${DRIVE_BASE}?${params.toString()}`);
      const data = (await res.json()) as {
        files?: DriveFile[];
        nextPageToken?: string;
      };
      files = files.concat(data.files ?? []);
      pageToken = data.nextPageToken;
    } while (pageToken);
    return files;
  }

  /** Newest first, so duplicates resolve to the latest upload. */
  async findFiles(
    fileName: string,
    isFolder?: boolean,
    parentId?: string,
  ): Promise<DriveFile[]> {
    let q = `name = '${escapeDriveQueryValue(fileName)}' and trashed = false`;
    if (isFolder) q += ` and mimeType = '${DRIVE_FOLDER_MIME}'`;
    if (parentId) q += ` and '${escapeDriveQueryValue(parentId)}' in parents`;
    const files = await this.listAll(q, 'createdTime desc');
    return files.filter(file => file.name === fileName);
  }

  async exists(
    fileName: string,
    isFolder?: boolean,
    parentId?: string,
  ): Promise<DriveFile | undefined> {
    return (await this.findFiles(fileName, isFolder, parentId))[0];
  }

  async makeDir(fileName: string, parentId?: string): Promise<DriveFile> {
    const existing = await this.exists(fileName, true, parentId);
    if (existing) return existing;
    const metadata: Record<string, unknown> = {
      name: fileName.replace(/\//g, '&&'),
      mimeType: DRIVE_FOLDER_MIME,
      description: DRIVE_MARK,
    };
    if (parentId) metadata.parents = [parentId];
    const res = await this.request(
      `${DRIVE_BASE}?fields=${encodeURIComponent(DRIVE_FILE_FIELDS)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(metadata),
      },
    );
    return (await res.json()) as DriveFile;
  }

  /** Backup folders across every visible LNReader root, newest first. */
  async getBackups(): Promise<CloudBackupItem[]> {
    const roots = await this.findFiles(DRIVE_ROOT_FOLDER_NAME, true);
    const backups = (
      await Promise.all(
        roots.map(root =>
          this.listAll(
            `mimeType = '${DRIVE_FOLDER_MIME}' and trashed = false` +
              ` and '${escapeDriveQueryValue(root.id)}' in parents`,
          ),
        ),
      )
    )
      .flat()
      .filter(folder => folder.name.endsWith('.backup'));
    backups.sort((a, b) =>
      (b.createdTime ?? '').localeCompare(a.createdTime ?? ''),
    );
    return backups.map(folder => ({
      name: folder.name.replace(/\.backup$/, ''),
      id: folder.id,
      lastModified: folder.createdTime,
    }));
  }

  private async uploadSection(
    name: string,
    content: Buffer,
    backupFolder: DriveFile,
  ): Promise<void> {
    // Media upload lands as "Untitled" in the root, then metadata moves
    // it into the backup folder (Android flow). Orphan is deleted if
    // the metadata update fails.
    const uploadRes = await this.request(
      `${DRIVE_UPLOAD}?uploadType=media&fields=${encodeURIComponent('id, parents')}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip' },
        body: new Uint8Array(content),
      },
    );
    const file = (await uploadRes.json()) as DriveFile;
    if (!file?.id) {
      throw new DriveRequestError('Google Drive upload did not return a file id');
    }
    try {
      const params = new URLSearchParams({
        fields: DRIVE_FILE_FIELDS,
        addParents: backupFolder.id,
      });
      if (file.parents?.[0]) params.set('removeParents', file.parents[0]);
      await this.request(`${DRIVE_BASE}/${file.id}?${params.toString()}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, mimeType: 'application/zip' }),
      });
    } catch (error) {
      await this.deleteFile(file.id).catch(() => undefined);
      throw error;
    }
    // Older copies of the same section in this folder can go.
    const previousCopies = await this.findFiles(name, false, backupFolder.id).catch(
      () => [] as DriveFile[],
    );
    await Promise.all(
      previousCopies
        .filter(previous => previous.id !== file.id)
        .map(previous => this.deleteFile(previous.id).catch(() => undefined)),
    );
  }

  /**
   * Upload a single-archive backup (core/backup.ts output) as Android's
   * Drive folder-of-sections layout.
   */
  async uploadBackup(backupName: string, archive: Buffer): Promise<string> {
    const { dataZip, pluginsZip, novelFilesZip } = await splitBackupArchive(archive);
    const root = await this.makeDir(DRIVE_ROOT_FOLDER_NAME);
    const folderName = `${backupName.trim().replace(/\.zip$/i, '')}.backup`;
    const backupFolder = await this.makeDir(folderName, root.id);
    await this.uploadSection('data.zip', dataZip, backupFolder);
    if (pluginsZip) await this.uploadSection('plugins.zip', pluginsZip, backupFolder);
    if (novelFilesZip) {
      await this.uploadSection('novel-files.zip', novelFilesZip, backupFolder);
    }
    return backupFolder.id;
  }

  /**
   * Download a Drive backup folder and reassemble the single-archive
   * form so core/backup.ts restoreBackup can consume it unchanged.
   */
  async downloadBackup(folderId: string): Promise<Buffer> {
    const dataFile = await this.exists('data.zip', false, folderId);
    if (!dataFile) {
      throw new Error('Invalid backup folder: data.zip not found');
    }
    const dataZip = await this.downloadFile(dataFile.id);
    const sections = await readManifestSections(dataZip);
    const parts: { pluginsZip?: Buffer; novelFilesZip?: Buffer; downloadZip?: Buffer } =
      {};
    if (sections === null) {
      // Format v1: single download.zip section.
      const legacy = await this.exists('download.zip', false, folderId);
      if (!legacy) throw new Error('Invalid backup folder: download.zip not found');
      parts.downloadZip = await this.downloadFile(legacy.id);
    } else {
      if (sections.plugins) {
        const file = await this.exists('plugins.zip', false, folderId);
        if (!file) throw new Error('Invalid backup folder: plugins.zip not found');
        parts.pluginsZip = await this.downloadFile(file.id);
      }
      if (sections.downloadedFiles) {
        const file = await this.exists('novel-files.zip', false, folderId);
        if (!file) {
          throw new Error('Invalid backup folder: novel-files.zip not found');
        }
        parts.novelFilesZip = await this.downloadFile(file.id);
      }
    }
    return joinBackupArchive(dataZip, parts);
  }

  async downloadFile(fileId: string): Promise<Buffer> {
    const res = await this.request(`${DRIVE_BASE}/${fileId}?alt=media`);
    return Buffer.from(await res.arrayBuffer());
  }

  async deleteFile(fileId: string): Promise<void> {
    await this.request(`${DRIVE_BASE}/${fileId}`, { method: 'DELETE' });
  }

  async deleteBackup(folderId: string): Promise<void> {
    await this.deleteFile(folderId);
  }
}

// --- Archive split/join between single-archive and Drive section layout

export async function splitBackupArchive(archive: Buffer): Promise<{
  dataZip: Buffer;
  pluginsZip?: Buffer;
  novelFilesZip?: Buffer;
}> {
  const zip = await JSZip.loadAsync(archive);
  const data = new JSZip();
  let pluginsZip: Buffer | undefined;
  let novelFilesZip: Buffer | undefined;
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    const content = await entry.async('nodebuffer');
    if (entry.name === 'plugins.zip') pluginsZip = content;
    else if (entry.name === 'novel-files.zip') novelFilesZip = content;
    else data.file(entry.name, content);
  }
  return {
    dataZip: await data.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
    pluginsZip,
    novelFilesZip,
  };
}

export async function joinBackupArchive(
  dataZip: Buffer,
  parts: { pluginsZip?: Buffer; novelFilesZip?: Buffer; downloadZip?: Buffer },
): Promise<Buffer> {
  const data = await JSZip.loadAsync(dataZip);
  const zip = new JSZip();
  for (const entry of Object.values(data.files)) {
    if (entry.dir) continue;
    zip.file(entry.name, await entry.async('nodebuffer'));
  }
  if (parts.pluginsZip) zip.file('plugins.zip', parts.pluginsZip);
  if (parts.novelFilesZip) zip.file('novel-files.zip', parts.novelFilesZip);
  if (parts.downloadZip) zip.file('download.zip', parts.downloadZip);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/** Manifest sections, or null for a v1 backup (no/invalid Version.json). */
export async function readManifestSections(
  dataZip: Buffer,
): Promise<{ plugins: boolean; downloadedFiles: boolean } | null> {
  const zip = await JSZip.loadAsync(dataZip);
  const versionFile = zip.file('Version.json');
  if (!versionFile) return null;
  const text = await versionFile.async('string');
  if (text.length > 1024 * 1024) throw new Error('Unsupported backup format');
  try {
    const manifest = JSON.parse(text);
    if (manifest.formatVersion > 2) throw new Error('Unsupported backup format');
    if (manifest.formatVersion !== 2) return null;
    return {
      plugins: manifest.sections?.plugins !== false,
      downloadedFiles: manifest.sections?.downloadedFiles !== false,
    };
  } catch (e) {
    if (e instanceof Error && e.message === 'Unsupported backup format') throw e;
    return null;
  }
}
