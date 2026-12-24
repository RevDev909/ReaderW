import { useCallback, useEffect, useState } from 'react';

/**
 * Milestone 7 UI: cloud backup (WebDAV / S3 / Google Drive), automatic
 * local backup, tracker accounts (Settings), and per-novel tracking
 * (novel screen). Mirrors Android's SettingsBackupScreen,
 * SettingsTrackerScreen, and the novel TrackSheet.
 */

export type Toast = (msg: string) => void;

const errMsg = (e: unknown) =>
  e instanceof Error
    ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    : String(e);

const TRACKER_NAMES: TrackerName[] = [
  'AniList',
  'MyAnimeList',
  'MangaUpdates',
  'Kitsu',
];

const STATUS_OPTIONS: { value: UserListStatus; label: string }[] = [
  { value: 'CURRENT', label: 'Reading' },
  { value: 'PLANNING', label: 'Plan to read' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'PAUSED', label: 'On Hold' },
  { value: 'DROPPED', label: 'Dropped' },
  { value: 'REPEATING', label: 'Rereading' },
];

function Field({
  label,
  value,
  onChange,
  type = 'text',
  placeholder,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  placeholder?: string;
  hint?: string;
}) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <input
        className="text-input"
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={e => onChange(e.target.value)}
        autoComplete="off"
        spellCheck={false}
      />
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

const formatSize = (size?: number) =>
  size === undefined
    ? ''
    : size >= 1024 * 1024
      ? `${(size / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(size / 1024))} KB`;

const formatDate = (iso?: string) =>
  iso ? new Date(iso).toLocaleString() : '';

// ---------------------------------------------------------------- cloud backup

function CloudBackupList({
  provider,
  ready,
  options,
  toast,
}: {
  provider: CloudProvider;
  ready: boolean;
  options: BackupOptionsShape;
  toast: Toast;
}) {
  const [items, setItems] = useState<CloudBackupItem[] | null>(null);
  const [name, setName] = useState(() => `lnreader_backup_${Date.now()}`);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!ready) return;
    setBusy(true);
    try {
      setItems(await window.lnreader!.cloudList(provider));
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(false);
    }
  }, [provider, ready, toast]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!ready) return null;

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    try {
      toast(await fn());
      await refresh();
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cloud-list">
      <div className="toolbar">
        <input
          className="text-input grow"
          value={name}
          onChange={e => setName(e.target.value)}
          aria-label="Backup name"
          spellCheck={false}
        />
        <button
          className="btn filled"
          disabled={busy || !name.trim()}
          onClick={() =>
            run(async () => {
              await window.lnreader!.cloudUpload(provider, name.trim(), options);
              setName(`lnreader_backup_${Date.now()}`);
              return 'Backup uploaded';
            })
          }
        >
          {busy ? 'Working…' : 'Upload backup'}
        </button>
        <button className="btn tonal" disabled={busy} onClick={() => void refresh()}>
          Refresh list
        </button>
      </div>
      {items === null ? (
        <p className="muted">Loading backups…</p>
      ) : items.length === 0 ? (
        <p className="muted">No backups found here yet.</p>
      ) : (
        <div className="list">
          {items.map(item => (
            <div key={item.id} className="list-row">
              <div className="list-main">
                <div className="list-title">{item.name}</div>
                <div className="list-sub">
                  {[formatDate(item.lastModified), formatSize(item.size)]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </div>
              <button
                className="btn tonal"
                disabled={busy}
                onClick={() => {
                  if (
                    !window.confirm(
                      `Restore "${item.name}"? It merges into your current library (same as Android).`,
                    )
                  )
                    return;
                  void run(async () => {
                    const result = await window.lnreader!.cloudRestore(
                      provider,
                      item.id,
                    );
                    return (
                      `Restored ${result.novels} novels, ${result.categories} categories` +
                      (result.warnings.length
                        ? ` (${result.warnings.length} warnings)`
                        : '')
                    );
                  });
                }}
              >
                Restore
              </button>
              <button
                className="btn text danger"
                disabled={busy}
                onClick={() => {
                  if (!window.confirm(`Delete cloud backup "${item.name}"?`)) return;
                  void run(async () => {
                    await window.lnreader!.cloudDelete(provider, item.id);
                    return 'Cloud backup deleted';
                  });
                }}
              >
                Delete
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function CloudBackupSection({
  options,
  toast,
}: {
  options: BackupOptionsShape;
  toast: Toast;
}) {
  const [state, setState] = useState<CloudState | null>(null);
  const [busy, setBusy] = useState(false);
  const [webdav, setWebdav] = useState({
    url: '',
    remotePath: '/LNReader',
    username: '',
    password: '',
  });
  const [s3, setS3] = useState({
    endpoint: '',
    region: 'us-east-1',
    bucket: '',
    prefix: 'LNReader/',
    accessKeyId: '',
    secretAccessKey: '',
    forcePathStyle: true,
  });
  const [drive, setDrive] = useState({ clientId: '', clientSecret: '' });

  const applyState = useCallback((next: CloudState) => {
    setState(next);
    setWebdav(prev => ({
      url: next.webdav.url,
      remotePath: next.webdav.remotePath,
      username: next.webdav.username,
      password: prev.password,
    }));
    setS3(prev => ({
      endpoint: next.s3.endpoint,
      region: next.s3.region,
      bucket: next.s3.bucket,
      prefix: next.s3.prefix,
      accessKeyId: next.s3.accessKeyId,
      secretAccessKey: prev.secretAccessKey,
      forcePathStyle: next.s3.forcePathStyle,
    }));
    setDrive(prev => ({ clientId: next.drive.clientId, clientSecret: prev.clientSecret }));
  }, []);

  useEffect(() => {
    void window.lnreader!.cloudState().then(applyState).catch(e => toast(errMsg(e)));
  }, [applyState, toast]);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    try {
      toast(await fn());
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  if (!state) return <p className="muted">Loading cloud backup settings…</p>;

  return (
    <div>
      <h3 className="section-title">Cloud backup</h3>
      <p className="muted">
        Same backup format and remote layout as Android — backups made here
        restore on Android and vice versa. Uploads use the sections selected
        above and never overwrite an existing backup name on WebDAV/S3.
        Passwords and keys are stored encrypted on this PC and are not
        included in backups.
      </p>

      <h4 className="subsection-title">WebDAV</h4>
      <div className="form-grid">
        <Field
          label="Server URL"
          value={webdav.url}
          onChange={url => setWebdav({ ...webdav, url })}
          placeholder="https://example.com/remote.php/dav/files/user"
        />
        <Field
          label="Remote folder"
          value={webdav.remotePath}
          onChange={remotePath => setWebdav({ ...webdav, remotePath })}
          placeholder="/LNReader"
        />
        <Field
          label="Username"
          value={webdav.username}
          onChange={username => setWebdav({ ...webdav, username })}
        />
        <Field
          label="Password"
          type="password"
          value={webdav.password}
          onChange={password => setWebdav({ ...webdav, password })}
          hint={
            state.webdav.hasPassword
              ? 'Leave blank to keep the saved password'
              : undefined
          }
        />
      </div>
      <div className="toolbar">
        <button
          className="btn filled"
          disabled={busy}
          onClick={() =>
            run(async () => {
              applyState(await window.lnreader!.webdavSave(webdav));
              setWebdav(prev => ({ ...prev, password: '' }));
              return 'WebDAV settings saved';
            })
          }
        >
          Save WebDAV
        </button>
        <button
          className="btn tonal"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await window.lnreader!.webdavTest(webdav);
              return 'WebDAV connection works';
            })
          }
        >
          Test connection
        </button>
        {state.webdav.configured && (
          <button
            className="btn text danger"
            disabled={busy}
            onClick={() =>
              run(async () => {
                applyState(await window.lnreader!.webdavClear());
                return 'WebDAV settings removed';
              })
            }
          >
            Remove
          </button>
        )}
      </div>
      <CloudBackupList
        provider="webdav"
        ready={state.webdav.configured}
        options={options}
        toast={toast}
      />

      <h4 className="subsection-title">S3 (and S3-compatible)</h4>
      <div className="form-grid">
        <Field
          label="Endpoint"
          value={s3.endpoint}
          onChange={endpoint => setS3({ ...s3, endpoint })}
          placeholder="https://s3.amazonaws.com"
        />
        <Field
          label="Region"
          value={s3.region}
          onChange={region => setS3({ ...s3, region })}
        />
        <Field
          label="Bucket"
          value={s3.bucket}
          onChange={bucket => setS3({ ...s3, bucket })}
        />
        <Field
          label="Prefix"
          value={s3.prefix}
          onChange={prefix => setS3({ ...s3, prefix })}
          placeholder="LNReader/"
        />
        <Field
          label="Access key ID"
          value={s3.accessKeyId}
          onChange={accessKeyId => setS3({ ...s3, accessKeyId })}
        />
        <Field
          label="Secret access key"
          type="password"
          value={s3.secretAccessKey}
          onChange={secretAccessKey => setS3({ ...s3, secretAccessKey })}
          hint={
            state.s3.hasSecret ? 'Leave blank to keep the saved secret' : undefined
          }
        />
        <label className="field checkbox-field">
          <span className="field-label">Path-style addressing</span>
          <input
            type="checkbox"
            checked={s3.forcePathStyle}
            onChange={e => setS3({ ...s3, forcePathStyle: e.target.checked })}
          />
        </label>
      </div>
      <div className="toolbar">
        <button
          className="btn filled"
          disabled={busy}
          onClick={() =>
            run(async () => {
              applyState(await window.lnreader!.s3Save(s3));
              setS3(prev => ({ ...prev, secretAccessKey: '' }));
              return 'S3 settings saved';
            })
          }
        >
          Save S3
        </button>
        <button
          className="btn tonal"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await window.lnreader!.s3Test(s3);
              return 'S3 connection works';
            })
          }
        >
          Test connection
        </button>
        {state.s3.configured && (
          <button
            className="btn text danger"
            disabled={busy}
            onClick={() =>
              run(async () => {
                applyState(await window.lnreader!.s3Clear());
                return 'S3 settings removed';
              })
            }
          >
            Remove
          </button>
        )}
      </div>
      <CloudBackupList
        provider="s3"
        ready={state.s3.configured}
        options={options}
        toast={toast}
      />

      <h4 className="subsection-title">Google Drive</h4>
      {state.drive.loggedIn ? (
        <>
          <p className="muted">
            Signed in to Google Drive. Back up manually below, restore by
            selecting a backup file, or set an automatic schedule in
            Automatic backup.
          </p>
          <div className="toolbar">
            <button
              className="btn tonal"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  applyState(await window.lnreader!.driveLogout());
                  return 'Signed out of Google Drive';
                })
              }
            >
              Sign out
            </button>
          </div>
          <CloudBackupList
            provider="drive"
            ready={state.drive.loggedIn}
            options={options}
            toast={toast}
          />
        </>
      ) : (
        <>
          <p className="muted">
            Sign in with your Google account in Chrome, then back up and
            restore directly to your Drive — manually, or automatically on
            a schedule.
          </p>
          {!state.drive.hasClientCredentials && (
            <div className="drive-setup">
              <p className="muted">
                One-time setup (Google requires every app to be registered
                once, free): create a Google Cloud project, enable the
                Google Drive API, set up the OAuth consent screen with
                yourself as a test user, then create a “Desktop app” OAuth
                client and paste its ID and secret below.
              </p>
              <div className="toolbar">
                <button
                  className="btn tonal"
                  onClick={() =>
                    void window.lnreader!.openExternal(
                      'https://console.cloud.google.com/projectcreate',
                    )
                  }
                >
                  1. Create project
                </button>
                <button
                  className="btn tonal"
                  onClick={() =>
                    void window.lnreader!.openExternal(
                      'https://console.cloud.google.com/apis/library/drive.googleapis.com',
                    )
                  }
                >
                  2. Enable Drive API
                </button>
                <button
                  className="btn tonal"
                  onClick={() =>
                    void window.lnreader!.openExternal(
                      'https://console.cloud.google.com/apis/credentials/consent',
                    )
                  }
                >
                  3. Consent screen
                </button>
                <button
                  className="btn tonal"
                  onClick={() =>
                    void window.lnreader!.openExternal(
                      'https://console.cloud.google.com/apis/credentials',
                    )
                  }
                >
                  4. Create OAuth client
                </button>
              </div>
              <div className="form-grid">
                <Field
                  label="OAuth client ID"
                  value={drive.clientId}
                  onChange={clientId => setDrive({ ...drive, clientId })}
                  placeholder="1234567890-….apps.googleusercontent.com"
                />
                <Field
                  label="OAuth client secret"
                  type="password"
                  value={drive.clientSecret}
                  onChange={clientSecret => setDrive({ ...drive, clientSecret })}
                />
              </div>
              <div className="toolbar">
                <button
                  className="btn tonal"
                  disabled={busy || !drive.clientId.trim() || !drive.clientSecret.trim()}
                  onClick={() =>
                    run(async () => {
                      applyState(
                        await window.lnreader!.driveSaveCredentials(
                          drive.clientId,
                          drive.clientSecret,
                        ),
                      );
                      setDrive(prev => ({ ...prev, clientSecret: '' }));
                      return 'Saved — now sign in';
                    })
                  }
                >
                  Save
                </button>
              </div>
            </div>
          )}
          <div className="toolbar">
            <button
              className="btn filled"
              disabled={busy || !state.drive.hasClientCredentials}
              title={
                state.drive.hasClientCredentials
                  ? undefined
                  : 'Finish the one-time setup above first'
              }
              onClick={() =>
                run(async () => {
                  applyState(await window.lnreader!.driveLogin());
                  return 'Signed in to Google Drive';
                })
              }
            >
              Sign in with Google
            </button>
            {state.drive.hasClientCredentials && (
              <button
                className="btn text danger"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    applyState(await window.lnreader!.driveClearCredentials());
                    return 'Google Drive setup removed';
                  })
                }
              >
                Remove setup
              </button>
            )}
          </div>
        </>
      )}
      <details>
        <summary className="muted">Alternative: synced Drive folder</summary>
        <p className="muted">
          If you use Google Drive for desktop, point ReaderW at its folder
          (usually <code>G:\\My Drive</code>) and backups sync through it.
        </p>
        <div className="toolbar">
          <button
            className="btn tonal"
            disabled={busy}
            onClick={() =>
              run(async () => {
                applyState(await window.lnreader!.driveFolderPick());
                return 'Drive folder saved';
              })
            }
          >
            Choose Drive folder…
          </button>
          {state.drive.detectedFolders.map(folder => (
            <button
              key={folder}
              className="btn tonal"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  applyState(await window.lnreader!.driveFolderSet(folder));
                  return `Using ${folder}`;
                })
              }
            >
              Use {folder}
            </button>
          ))}
        </div>
        {state.drive.folder && (
          <p className="muted">Drive folder: <code>{state.drive.folder}</code></p>
        )}
        <CloudBackupList
          provider="driveFolder"
          ready={!!state.drive.folder}
          options={options}
          toast={toast}
        />
      </details>
    </div>
  );
}

// ---------------------------------------------------------------- automatic backup

const AUTO_INTERVALS: { hours: number; label: string }[] = [
  { hours: 0, label: 'Off' },
  { hours: 6, label: 'Every 6 hours' },
  { hours: 12, label: 'Every 12 hours' },
  { hours: 24, label: 'Daily' },
  { hours: 48, label: 'Every 2 days' },
  { hours: 168, label: 'Weekly' },
];

export function AutomaticBackupSection({
  options,
  toast,
}: {
  options: BackupOptionsShape;
  toast: Toast;
}) {
  const [state, setState] = useState<{
    intervalHours: number;
    directory: string;
    destination: 'local' | 'drive';
    driveLoggedIn: boolean;
    lastAutomaticBackupAt: number | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setState(await window.lnreader!.autoBackupState());
  }, []);

  useEffect(() => {
    void refresh().catch(e => toast(errMsg(e)));
  }, [refresh, toast]);

  if (!state) return null;

  const run = async (fn: () => Promise<string | null>) => {
    setBusy(true);
    try {
      const message = await fn();
      if (message) toast(message);
      await refresh();
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <h3 className="section-title">Automatic backup</h3>
      <p className="muted">
        Automatic backups run while ReaderW is open, using the sections
        selected above — to a local folder, or straight to your Google
        Drive when signed in.
      </p>
      <div className="toolbar">
        <select
          className="btn tonal"
          value={state.intervalHours}
          disabled={busy}
          onChange={e =>
            run(async () => {
              await window.lnreader!.setAutoBackup(Number(e.target.value), options, state.destination);
              return Number(e.target.value) === 0
                ? 'Automatic backup off'
                : 'Automatic backup schedule saved';
            })
          }
        >
          {AUTO_INTERVALS.map(interval => (
            <option key={interval.hours} value={interval.hours}>
              {interval.label}
            </option>
          ))}
        </select>
        <select
          className="btn tonal"
          value={state.destination}
          disabled={busy}
          title="Automatic backup destination"
          onChange={e =>
            run(async () => {
              const destination = e.target.value as 'local' | 'drive';
              await window.lnreader!.setAutoBackup(state.intervalHours, options, destination);
              return destination === 'drive'
                ? state.driveLoggedIn
                  ? 'Automatic backups will go to Google Drive'
                  : 'Sign in to Google Drive above for automatic Drive backup'
                : 'Automatic backups will go to a local folder';
            })
          }
        >
          <option value="local">Local folder</option>
          <option value="drive">Google Drive</option>
        </select>
        {state.destination === 'local' && (
          <button
            className="btn tonal"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const dir = await window.lnreader!.chooseAutoBackupFolder();
                return dir ? `Automatic backup folder: ${dir}` : null;
              })
            }
          >
            {state.directory ? 'Change folder…' : 'Choose folder…'}
          </button>
        )}
        <button
          className="btn tonal"
          disabled={busy || (state.destination === 'local' && !state.directory)}
          onClick={() =>
            run(async () => {
              const file = await window.lnreader!.runAutoBackupNow();
              return file
                ? state.destination === 'drive'
                  ? 'Backup uploaded to Google Drive'
                  : `Backup saved: ${file}`
                : 'Choose a folder first';
            })
          }
        >
          Back up now
        </button>
      </div>
      <p className="muted">
        {state.destination === 'drive'
          ? state.driveLoggedIn
            ? 'Destination: Google Drive'
            : 'Destination: Google Drive (sign in above first)'
          : state.directory
            ? `Folder: ${state.directory}`
            : 'No folder chosen yet.'}
        {state.lastAutomaticBackupAt
          ? ` · Last automatic backup: ${new Date(state.lastAutomaticBackupAt).toLocaleString()}`
          : ''}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- tracker accounts

export function TrackersSection({ toast }: { toast: Toast }) {
  const [state, setState] = useState<TrackersState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [credentialFor, setCredentialFor] = useState<
    'MangaUpdates' | 'Kitsu' | null
  >(null);
  const [credentials, setCredentials] = useState({ username: '', password: '' });
  const [clientIds, setClientIds] = useState({ AniList: '', MyAnimeList: '' });
  const [malSecret, setMalSecret] = useState('');

  const refresh = useCallback(async () => {
    const next = await window.lnreader!.trackersState();
    setState(next);
    setClientIds(next.clientIds);
  }, []);

  useEffect(() => {
    void refresh().catch(e => toast(errMsg(e)));
  }, [refresh, toast]);

  if (!state) return <p className="muted">Loading trackers…</p>;

  const run = async (key: string, fn: () => Promise<string>) => {
    setBusy(key);
    try {
      toast(await fn());
      await refresh();
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const isExpired = (name: TrackerName) => {
    const expiresAt = state.authenticated[name]?.expiresAt;
    return !!expiresAt && Date.parse(expiresAt) < Date.now();
  };

  return (
    <div>
      <h3 className="section-title">Tracking</h3>
      <p className="muted">
        Link novels to AniList, MyAnimeList, MangaUpdates, or Kitsu from each
        novel's screen. Progress updates automatically when you finish a
        chapter, like Android.
      </p>
      <div className="list">
        {TRACKER_NAMES.map(name => {
          const loggedIn = !!state.authenticated[name];
          return (
            <div key={name} className="list-row">
              <div className="list-main">
                <div className="list-title">
                  {name} {loggedIn ? '✓' : ''}
                </div>
                <div className="list-sub">
                  {loggedIn
                    ? isExpired(name)
                      ? 'Session expired'
                      : 'Logged in'
                    : 'Not logged in'}
                </div>
              </div>
              {loggedIn && isExpired(name) && name !== 'AniList' && (
                <button
                  className="btn tonal"
                  disabled={busy !== null}
                  onClick={() =>
                    run(name, async () => {
                      await window.lnreader!.trackerRevalidate(name);
                      return `${name} session refreshed`;
                    })
                  }
                >
                  Revalidate
                </button>
              )}
              {loggedIn ? (
                <button
                  className="btn text danger"
                  disabled={busy !== null}
                  onClick={() => {
                    if (!window.confirm(`Log out of ${name}?`)) return;
                    void run(name, async () => {
                      await window.lnreader!.trackerLogout(name);
                      return `Logged out of ${name}`;
                    });
                  }}
                >
                  Log out
                </button>
              ) : name === 'MangaUpdates' || name === 'Kitsu' ? (
                <button
                  className="btn filled"
                  disabled={busy !== null}
                  onClick={() => {
                    setCredentialFor(name);
                    setCredentials({ username: '', password: '' });
                  }}
                >
                  Log in
                </button>
              ) : (
                <button
                  className="btn filled"
                  disabled={busy !== null}
                  onClick={() =>
                    run(name, async () => {
                      await window.lnreader!.trackerLoginOAuth(name);
                      return `Logged in to ${name}`;
                    })
                  }
                >
                  {busy === name ? 'Waiting for login…' : 'Log in'}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {credentialFor && (
        <div className="tracker-login">
          <h4 className="subsection-title">Log in to {credentialFor}</h4>
          <div className="form-grid">
            <Field
              label="Username"
              value={credentials.username}
              onChange={username => setCredentials({ ...credentials, username })}
            />
            <Field
              label="Password"
              type="password"
              value={credentials.password}
              onChange={password => setCredentials({ ...credentials, password })}
              hint="Sent only to the tracker; only the session token is stored"
            />
          </div>
          <div className="toolbar">
            <button
              className="btn filled"
              disabled={busy !== null || !credentials.username || !credentials.password}
              onClick={() =>
                run(credentialFor, async () => {
                  await window.lnreader!.trackerLoginCredentials(
                    credentialFor,
                    credentials.username,
                    credentials.password,
                  );
                  setCredentialFor(null);
                  setCredentials({ username: '', password: '' });
                  return `Logged in to ${credentialFor}`;
                })
              }
            >
              Log in
            </button>
            <button className="btn text" onClick={() => setCredentialFor(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      <h4 className="subsection-title">AniList / MyAnimeList app IDs</h4>
      <p className="muted">
        Android builds embed the developer's client IDs, which can't be
        reused here. Register your own free app on AniList / MyAnimeList
        with redirect URI <code>{state.oauthRedirectUri}</code> and paste
        its client ID below. (MyAnimeList: choose app type “other” for no
        secret, or paste the secret too.)
      </p>
      <div className="form-grid">
        <Field
          label="AniList client ID"
          value={clientIds.AniList}
          onChange={AniList => setClientIds({ ...clientIds, AniList })}
        />
        <Field
          label="MyAnimeList client ID"
          value={clientIds.MyAnimeList}
          onChange={MyAnimeList => setClientIds({ ...clientIds, MyAnimeList })}
        />
        <Field
          label="MyAnimeList client secret (optional)"
          type="password"
          value={malSecret}
          onChange={setMalSecret}
          hint={state.hasMalClientSecret ? 'Saved — paste to replace, save empty to clear' : undefined}
        />
      </div>
      <div className="toolbar">
        <button
          className="btn tonal"
          disabled={busy !== null}
          onClick={() =>
            run('clientIds', async () => {
              await window.lnreader!.trackerSetClientId('AniList', clientIds.AniList);
              await window.lnreader!.trackerSetClientId(
                'MyAnimeList',
                clientIds.MyAnimeList,
                malSecret,
              );
              setMalSecret('');
              return 'Tracker client IDs saved';
            })
          }
        >
          Save client IDs
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- novel tracking

function TrackerCard({
  novelId,
  novelName,
  name,
  tracked,
  onChanged,
  toast,
}: {
  novelId: number;
  novelName: string;
  name: TrackerName;
  tracked?: TrackedNovel;
  onChanged: () => void;
  toast: Toast;
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState(novelName);
  const [results, setResults] = useState<TrackerSearchResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [score, setScore] = useState('');

  useEffect(() => {
    if (tracked) {
      setProgress(String(tracked.progress));
      setScore(String(tracked.score));
    }
  }, [tracked?.progress, tracked?.score, tracked]);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    try {
      toast(await fn());
      onChanged();
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  if (!tracked) {
    return (
      <div className="tracker-card">
        <div className="list-row">
          <div className="list-main">
            <div className="list-title">{name}</div>
            <div className="list-sub">Not tracking this novel</div>
          </div>
          <button
            className="btn tonal"
            disabled={busy}
            onClick={() => setSearchOpen(!searchOpen)}
          >
            {searchOpen ? 'Close' : 'Track'}
          </button>
        </div>
        {searchOpen && (
          <div className="tracker-search">
            <div className="toolbar">
              <input
                className="text-input grow"
                value={query}
                onChange={e => setQuery(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    void run(async () => {
                      setResults(await window.lnreader!.trackerSearch(name, query));
                      return `Search results from ${name}`;
                    });
                  }
                }}
                aria-label={`Search ${name}`}
              />
              <button
                className="btn filled"
                disabled={busy || !query.trim()}
                onClick={() =>
                  run(async () => {
                    setResults(await window.lnreader!.trackerSearch(name, query));
                    return `Search results from ${name}`;
                  })
                }
              >
                Search
              </button>
            </div>
            {results !== null &&
              (results.length === 0 ? (
                <p className="muted">No results on {name}.</p>
              ) : (
                <div className="list">
                  {results.map(result => (
                    <div
                      key={String(result.id)}
                      className="list-row clickable"
                      onClick={() =>
                        run(async () => {
                          await window.lnreader!.trackNovel(novelId, name, result);
                          setSearchOpen(false);
                          return `Tracking on ${name}: ${result.title}`;
                        })
                      }
                    >
                      {result.coverImage ? (
                        <img
                          className="plugin-icon"
                          src={result.coverImage}
                          alt=""
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <span className="plugin-icon placeholder">
                          {result.title.slice(0, 1)}
                        </span>
                      )}
                      <div className="list-main">
                        <div className="list-title">{result.title}</div>
                        <div className="list-sub">
                          {result.totalChapters
                            ? `${result.totalChapters} chapters`
                            : ''}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="tracker-card">
      <div className="list-row">
        {tracked.coverImage ? (
          <img
            className="plugin-icon"
            src={tracked.coverImage}
            alt=""
            referrerPolicy="no-referrer"
          />
        ) : (
          <span className="plugin-icon placeholder">{name.slice(0, 1)}</span>
        )}
        <div className="list-main">
          <div className="list-title">
            {name}: {tracked.title}
          </div>
          <div className="list-sub">
            {STATUS_OPTIONS.find(o => o.value === tracked.status)?.label ??
              tracked.status}
            {' · '}Chapter {tracked.progress}
            {tracked.totalChapters ? ` / ${tracked.totalChapters}` : ''}
            {' · '}Score {tracked.score || '—'}
          </div>
        </div>
        <button
          className="btn text danger"
          disabled={busy}
          onClick={() => {
            if (!window.confirm(`Stop tracking this novel on ${name}?`)) return;
            void run(async () => {
              await window.lnreader!.untrackNovel(novelId, name);
              return `Unlinked from ${name}`;
            });
          }}
        >
          Unlink
        </button>
      </div>
      <div className="tracker-controls">
        <select
          className="btn tonal"
          value={tracked.status}
          disabled={busy}
          onChange={e =>
            run(async () => {
              await window.lnreader!.updateTrackedNovel(novelId, name, {
                status: e.target.value as UserListStatus,
              });
              return `${name} status updated`;
            })
          }
        >
          {STATUS_OPTIONS.map(option => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <label className="inline-field">
          Chapters
          <input
            className="text-input small"
            type="number"
            min={0}
            value={progress}
            onChange={e => setProgress(e.target.value)}
          />
        </label>
        <label className="inline-field">
          Score
          <input
            className="text-input small"
            type="number"
            min={0}
            step={0.5}
            value={score}
            onChange={e => setScore(e.target.value)}
          />
        </label>
        <button
          className="btn tonal"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await window.lnreader!.updateTrackedNovel(novelId, name, {
                progress: Number(progress) || 0,
                score: Number(score) || 0,
              });
              return `${name} updated`;
            })
          }
        >
          Save
        </button>
      </div>
    </div>
  );
}

export function NovelTracking({
  novelId,
  novelName,
  toast,
}: {
  novelId: number;
  novelName: string;
  toast: Toast;
}) {
  const [state, setState] = useState<TrackersState | null>(null);
  const [tracked, setTracked] = useState<
    Partial<Record<TrackerName, TrackedNovel>>
  >({});

  const refresh = useCallback(async () => {
    const [nextState, nextTracked] = await Promise.all([
      window.lnreader!.trackersState(),
      window.lnreader!.trackedNovels(novelId),
    ]);
    setState(nextState);
    setTracked(nextTracked);
  }, [novelId]);

  useEffect(() => {
    void refresh().catch(() => undefined);
    // Keep tracking state live (e.g. progress pushed from the reader).
    const timer = setInterval(() => void refresh().catch(() => undefined), 3000);
    return () => clearInterval(timer);
  }, [refresh]);

  const loggedIn = TRACKER_NAMES.filter(name => state?.authenticated[name]);
  if (!state || loggedIn.length === 0) return null;

  return (
    <div>
      <h3 className="section-title">Tracking</h3>
      {loggedIn.map(name => (
        <TrackerCard
          key={name}
          novelId={novelId}
          novelName={novelName}
          name={name}
          tracked={tracked[name]}
          onChanged={() => void refresh()}
          toast={toast}
        />
      ))}
    </div>
  );
}
