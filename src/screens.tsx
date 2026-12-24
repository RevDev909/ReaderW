import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CustomTheme, PALETTES } from './theme';
import { Icon } from './icons';
import { RemoveReplaceEditor, SnippetEditor } from './reader';
import {
  AutomaticBackupSection,
  CloudBackupSection,
  NovelTracking,
  TrackersSection,
} from './cloudTrackers';

/** Browse / Source / Global Search / Novel screens (milestone 2). */

export type Toast = (msg: string) => void;
export type OpenNovel = (pluginId: string, path: string) => void;

const errMsg = (e: unknown) =>
  e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e);

export const NovelCard = memo(function NovelCard({
  novel,
  inLibrary,
  onClick,
}: {
  novel: NovelItem;
  inLibrary?: boolean;
  onClick: () => void;
}) {
  return (
    <article className="novel-card clickable" onClick={onClick} title={novel.name}>
      <div className="novel-cover">
        {novel.cover ? (
          <img src={novel.cover} alt="" loading="lazy" referrerPolicy="no-referrer" />
        ) : (
          <span>{novel.name.slice(0, 1)}</span>
        )}
        {inLibrary && <span className="badge" title="In library"><Icon name="heart" size={13} filled /></span>}
      </div>
      <div className="novel-name">{novel.name}</div>
    </article>
  );
});

function PluginIcon({ item }: { item: PluginItem }) {
  return item.iconUrl ? (
    <img className="plugin-icon" src={item.iconUrl} alt="" referrerPolicy="no-referrer" />
  ) : (
    <span className="plugin-icon placeholder">{item.name.slice(0, 1)}</span>
  );
}

// ---------------------------------------------------------------- Browse

export function BrowseScreen({
  onOpenSource,
  onGlobalSearch,
  toast,
}: {
  onOpenSource: (plugin: PluginItem, latest?: boolean) => void;
  onGlobalSearch: () => void;
  toast: Toast;
}) {
  const [tab, setTab] = useState<'sources' | 'plugins'>('sources');
  const [settingsPlugin, setSettingsPlugin] = useState<PluginItem | null>(null);
  const [state, setState] = useState<BrowseState | null>(null);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [showRepos, setShowRepos] = useState(false);
  const [repoUrl, setRepoUrl] = useState('');
  const [langFilter, setLangFilter] = useState('');

  const load = useCallback(async () => {
    try {
      setState(await window.lnreader!.browseState());
    } catch (e) {
      toast(errMsg(e));
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (key: string, fn: () => Promise<BrowseState>, done?: string) => {
    setBusy(key);
    try {
      setState(await fn());
      if (done) toast(done);
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const installedIds = useMemo(
    () => new Set(state?.installed.map(p => p.id) ?? []),
    [state],
  );
  const matches = (p: PluginItem) =>
    (!langFilter || p.lang === langFilter) &&
    (!filter ||
      p.name.toLowerCase().includes(filter.toLowerCase()) ||
      p.lang.toLowerCase().includes(filter.toLowerCase()));
  const languages = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of state?.available ?? []) counts.set(p.lang, (counts.get(p.lang) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [state]);

  const sources = useMemo(() => {
    if (!state) return [];
    const pinned = new Set(state.pinned);
    return [...state.installed]
      .filter(matches)
      .sort((a, b) =>
        pinned.has(a.id) === pinned.has(b.id)
          ? a.name.localeCompare(b.name)
          : pinned.has(a.id)
            ? -1
            : 1,
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, filter, langFilter]);

  const availableByLang = useMemo(() => {
    if (!state) return [];
    const groups = new Map<string, PluginItem[]>();
    for (const p of state.available) {
      if (installedIds.has(p.id) || !matches(p)) continue;
      const list = groups.get(p.lang) ?? [];
      list.push(p);
      groups.set(p.lang, list);
    }
    return [...groups.entries()]
      .map(([lang, list]) => [lang, list.sort((a, b) => a.name.localeCompare(b.name))] as const)
      .sort((a, b) => b[1].length - a[1].length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, filter, langFilter, installedIds]);

  const updates = state?.installed.filter(p => p.hasUpdate) ?? [];

  if (!state) return <div className="empty"><p>Loading…</p></div>;

  return (
    <div>
      <div className="toolbar">
        <div className="segmented">
          <button className={tab === 'sources' ? 'active' : ''} onClick={() => setTab('sources')}>
            Sources{state.installed.length ? ` (${state.installed.length})` : ''}
          </button>
          <button className={tab === 'plugins' ? 'active' : ''} onClick={() => setTab('plugins')}>
            Plugins{updates.length ? ` · ${updates.length} update${updates.length > 1 ? 's' : ''}` : ''}
          </button>
        </div>
        <input
          className="search-input"
          placeholder={tab === 'sources' ? 'Filter sources' : 'Filter plugins'}
          value={filter}
          onChange={e => setFilter(e.target.value)}
        />
        {languages.length > 1 && (
          <select
            className="search-input"
            value={langFilter}
            onChange={e => setLangFilter(e.target.value)}
            title="Filter by language"
          >
            <option value="">All languages</option>
            {languages.map(([lang, count]) => (
              <option key={lang} value={lang}>
                {lang} ({count})
              </option>
            ))}
          </select>
        )}
        <button className="btn tonal" onClick={onGlobalSearch} title="Ctrl+K">
          Global search
        </button>
        <button
          className="btn tonal"
          disabled={busy === 'refresh'}
          onClick={() =>
            act('refresh', async () => {
              const s = await window.lnreader!.browseRefresh();
              if (s.failedRepositories?.length) {
                toast(`Could not reach ${s.failedRepositories.length} repositor${s.failedRepositories.length > 1 ? 'ies' : 'y'} — showing cached plugins.`);
              }
              return s;
            })
          }
        >
          {busy === 'refresh' ? 'Refreshing…' : 'Refresh'}
        </button>
        <button className="btn tonal" onClick={() => setShowRepos(true)}>
          Repositories
        </button>
      </div>

      {tab === 'sources' &&
        (sources.length === 0 ? (
          <div className="empty">
            <div className="empty-face">(・_・)</div>
            <h2>No sources installed</h2>
            <p>
              {state.repositories.length === 0
                ? 'Add a plugin repository first — the official LNReader repository has hundreds of sources.'
                : 'Install a source from the Plugins tab.'}
            </p>
            {state.repositories.length === 0 ? (
              <button
                className="btn filled"
                disabled={busy === 'official'}
                onClick={() =>
                  act(
                    'official',
                    async () => {
                      await window.lnreader!.addRepository(state.officialRepositoryUrl);
                      return window.lnreader!.browseRefresh();
                    },
                    'Official repository added',
                  ).then(() => setTab('plugins'))
                }
              >
                {busy === 'official' ? 'Adding…' : 'Add official repository'}
              </button>
            ) : (
              <button className="btn filled" onClick={() => setTab('plugins')}>
                Go to Plugins
              </button>
            )}
          </div>
        ) : (
          <div className="list">
            {sources.map(p => (
              <div key={p.id} className="list-row clickable" onClick={() => onOpenSource(p)}>
                <PluginIcon item={p} />
                <div className="list-main">
                  <div className="list-title">
                    {p.name}
                    {state.pinned.includes(p.id) && <span className="pin" title="Pinned"><Icon name="pin" size={14} /></span>}
                  </div>
                  <div className="list-sub">{p.lang} · v{p.version}</div>
                </div>
                <button
                  className="btn text"
                  onClick={e => {
                    e.stopPropagation();
                    onOpenSource(p, true);
                  }}
                >
                  Latest
                </button>
                <button
                  className="btn text"
                  title={state.pinned.includes(p.id) ? 'Unpin' : 'Pin'}
                  onClick={e => {
                    e.stopPropagation();
                    void act(`pin-${p.id}`, () => window.lnreader!.togglePinPlugin(p.id));
                  }}
                >
                  {state.pinned.includes(p.id) ? 'Unpin' : 'Pin'}
                </button>
              </div>
            ))}
          </div>
        ))}

      {tab === 'plugins' && (
        <div>
          {state.repositories.length === 0 && (
            <div className="empty">
              <div className="empty-face">(・_・)</div>
              <h2>No repositories</h2>
              <p>Plugins come from repositories. Add the official one to get started.</p>
              <button
                className="btn filled"
                disabled={busy === 'official'}
                onClick={() =>
                  act('official', async () => {
                    await window.lnreader!.addRepository(state.officialRepositoryUrl);
                    return window.lnreader!.browseRefresh();
                  })
                }
              >
                {busy === 'official' ? 'Adding…' : 'Add official repository'}
              </button>
            </div>
          )}

          {updates.length > 0 && (
            <>
              <h3 className="section-title">Updates available</h3>
              <div className="list">
                {updates.map(p => {
                  const avail = state.available.find(a => a.id === p.id);
                  return (
                    <div key={p.id} className="list-row">
                      <PluginIcon item={p} />
                      <div className="list-main">
                        <div className="list-title">{p.name}</div>
                        <div className="list-sub">
                          {p.lang} · v{p.version} → v{avail?.version}
                        </div>
                      </div>
                      <button
                        className="btn filled"
                        disabled={busy === p.id || !avail}
                        onClick={() =>
                          avail &&
                          act(p.id, () => window.lnreader!.installPlugin(avail), `${p.name} updated`)
                        }
                      >
                        {busy === p.id ? 'Updating…' : 'Update'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {state.installed.length > 0 && (
            <>
              <h3 className="section-title">Installed</h3>
              <div className="list">
                {state.installed.filter(matches).map(p => (
                  <div key={p.id} className="list-row">
                    <PluginIcon item={p} />
                    <div className="list-main">
                      <div className="list-title">{p.name}</div>
                      <div className="list-sub">{p.lang} · v{p.version}</div>
                    </div>
                    <button className="btn text" onClick={() => onOpenSource(p)}>
                      Open
                    </button>
                    <button
                      className="btn text" title="Open source website (login here)"
                      onClick={() => void window.lnreader!.openSourceWebView(p.id)}
                    >
                      <Icon name="globe" size={16} /> WebView
                    </button>
                    {p.hasSettings && (
                      <button className="btn text" onClick={() => setSettingsPlugin(p)}>
                        <Icon name="settings" size={16} /> Settings
                      </button>
                    )}
                    <button
                      className="btn text danger"
                      disabled={busy === p.id}
                      onClick={() => {
                        if (confirm(`Uninstall ${p.name}? Its plugin data will be deleted. Library novels stay.`)) {
                          void act(p.id, () => window.lnreader!.uninstallPlugin(p.id), `${p.name} uninstalled`);
                        }
                      }}
                    >
                      Uninstall
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}

          {availableByLang.map(([lang, list]) => (
            <div key={lang}>
              <h3 className="section-title">
                {lang} <span className="muted">({list.length})</span>
              </h3>
              <div className="list">
                {list.map(p => (
                  <div key={p.id} className="list-row">
                    <PluginIcon item={p} />
                    <div className="list-main">
                      <div className="list-title">{p.name}</div>
                      <div className="list-sub">v{p.version} · {p.site}</div>
                    </div>
                    <button
                      className="btn tonal"
                      disabled={busy === p.id}
                      onClick={() =>
                        act(p.id, () => window.lnreader!.installPlugin(p), `${p.name} installed`)
                      }
                    >
                      {busy === p.id ? 'Installing…' : 'Install'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {showRepos && (
        <div className="modal-backdrop" onClick={() => setShowRepos(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h2>Plugin repositories</h2>
            <p className="muted">
              Plugins are programs that run inside ReaderW. Only add repositories you trust.
            </p>
            <div className="list">
              {state.repositories.map(r => (
                <div key={r.id} className="list-row">
                  <div className="list-main">
                    <div className="list-title repo-url">{r.url}</div>
                    <div className="list-sub">{r.enabled ? 'Enabled' : 'Disabled'}</div>
                  </div>
                  <button
                    className="btn text"
                    onClick={() =>
                      act(`repo-${r.id}`, async () => {
                        await window.lnreader!.setRepositoryEnabled(r.id, !r.enabled);
                        return window.lnreader!.browseRefresh();
                      })
                    }
                  >
                    {r.enabled ? 'Disable' : 'Enable'}
                  </button>
                  <button
                    className="btn text danger"
                    onClick={() =>
                      act(`repo-del-${r.id}`, async () => {
                        await window.lnreader!.removeRepository(r.id);
                        return window.lnreader!.browseRefresh();
                      })
                    }
                  >
                    Remove
                  </button>
                </div>
              ))}
              {state.repositories.length === 0 && <p className="muted">No repositories yet.</p>}
            </div>
            <div className="repo-add">
              <input
                className="search-input grow"
                placeholder="https://…/plugins.min.json"
                value={repoUrl}
                onChange={e => setRepoUrl(e.target.value)}
              />
              <button
                className="btn filled"
                disabled={!repoUrl.trim() || busy === 'repo-add'}
                onClick={() =>
                  act('repo-add', async () => {
                    await window.lnreader!.addRepository(repoUrl);
                    setRepoUrl('');
                    return window.lnreader!.browseRefresh();
                  }, 'Repository added')
                }
              >
                Add
              </button>
            </div>
            {!state.repositories.some(r => r.url === state.officialRepositoryUrl) && (
              <button
                className="btn text"
                onClick={() => setRepoUrl(state.officialRepositoryUrl)}
              >
                Use official LNReader repository URL
              </button>
            )}
            <div className="modal-actions">
              <button className="btn tonal" onClick={() => setShowRepos(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      {settingsPlugin && (
        <PluginSettingsModal
          plugin={settingsPlugin}
          toast={toast}
          onClose={() => setSettingsPlugin(null)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Source

export function SourceScreen({
  plugin,
  initialLatest,
  onBack,
  onOpenNovel,
  toast,
}: {
  plugin: PluginItem;
  initialLatest?: boolean;
  onBack: () => void;
  onOpenNovel: OpenNovel;
  toast: Toast;
}) {
  const [novels, setNovels] = useState<NovelItem[]>([]);
  const [library, setLibrary] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(1);
  const [latest, setLatest] = useState(!!initialLatest);
  const [term, setTerm] = useState('');
  const [searching, setSearching] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [endReached, setEndReached] = useState(false);
  const [filterDefs, setFilterDefs] = useState<Record<string, PluginFilter> | null>(null);
  const [filterValues, setFilterValues] = useState<Record<string, unknown>>({});
  const [showFilters, setShowFilters] = useState(false);
  const requestId = useRef(0);

  useEffect(() => {
    window
      .lnreader!.sourceFilters(plugin.id)
      .then(defs => {
        setFilterDefs(defs);
        if (defs) {
          setFilterValues(
            Object.fromEntries(Object.entries(defs).map(([k, d]) => [k, d.value])),
          );
        }
      })
      .catch(() => setFilterDefs(null));
  }, [plugin.id]);

  const fetchPage = useCallback(
    async (p: number, append: boolean) => {
      const id = ++requestId.current;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const result = searching
          ? await window.lnreader!.sourceSearch(plugin.id, term, p)
          : await window.lnreader!.sourcePopular(plugin.id, p, latest, filterValues);
        if (id !== requestId.current) return;
        setLibrary(new Set(result.libraryPaths));
        setNovels(prev => (append ? [...prev, ...result.novels] : result.novels));
        setPage(p);
        setEndReached(result.novels.length === 0);
      } catch (e) {
        if (id === requestId.current) setError(errMsg(e));
      } finally {
        if (id === requestId.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [plugin.id, searching, term, latest, filterValues],
  );

  useEffect(() => {
    void fetchPage(1, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latest, searching]);

  return (
    <div>
      <div className="toolbar">
        <button className="btn text" onClick={onBack}>← Browse</button>
        <h2 className="screen-title">{plugin.name}</h2>
        <div className="segmented">
          <button
            className={!latest && !searching ? 'active' : ''}
            onClick={() => {
              setSearching(false);
              setLatest(false);
            }}
          >
            Popular
          </button>
          <button
            className={latest && !searching ? 'active' : ''}
            onClick={() => {
              setSearching(false);
              setLatest(true);
            }}
          >
            Latest
          </button>
        </div>
        <form
          className="search-form"
          onSubmit={e => {
            e.preventDefault();
            if (term.trim()) setSearching(true);
          }}
        >
          <input
            className="search-input"
            placeholder={`Search ${plugin.name}`}
            value={term}
            onChange={e => setTerm(e.target.value)}
          />
          <button className="btn tonal" type="submit">Search</button>
          {searching && (
            <button
              className="btn text"
              type="button"
              onClick={() => {
                setTerm('');
                setSearching(false);
              }}
            >
              Clear
            </button>
          )}
        </form>
        {filterDefs && Object.keys(filterDefs).length > 0 && (
          <button className="btn tonal" onClick={() => setShowFilters(v => !v)}>
            Filters
          </button>
        )}
      </div>

      {showFilters && filterDefs && (
        <div className="filter-panel">
          {Object.entries(filterDefs).map(([key, def]) => (
            <div key={key} className="filter-group">
              <div className="filter-label">{def.label}</div>
              {def.type === 'Picker' && def.options ? (
                <select
                  className="search-input"
                  value={String(filterValues[key] ?? '')}
                  onChange={e =>
                    setFilterValues({ ...filterValues, [key]: e.target.value })
                  }
                >
                  {def.options.map(o => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              ) : def.type === 'Switch' ? (
                <input
                  type="checkbox"
                  checked={!!filterValues[key]}
                  onChange={e =>
                    setFilterValues({ ...filterValues, [key]: e.target.checked })
                  }
                />
              ) : def.type === 'Text' ? (
                <input
                  className="search-input"
                  value={String(filterValues[key] ?? '')}
                  onChange={e =>
                    setFilterValues({ ...filterValues, [key]: e.target.value })
                  }
                />
              ) : def.options ? (
                <div className="chips">
                  {def.options.map(o => {
                    const current = filterValues[key];
                    const selected =
                      def.type === 'XCheckbox'
                        ? ((current as { include?: string[] })?.include ?? []).includes(o.value)
                        : Array.isArray(current) && current.includes(o.value);
                    return (
                      <button
                        key={o.value}
                        className={`chip${selected ? ' active' : ''}`}
                        onClick={() => {
                          if (def.type === 'XCheckbox') {
                            const cur = (current as { include: string[]; exclude: string[] }) ?? {
                              include: [],
                              exclude: [],
                            };
                            const include = selected
                              ? cur.include.filter(v => v !== o.value)
                              : [...cur.include, o.value];
                            setFilterValues({
                              ...filterValues,
                              [key]: { include, exclude: cur.exclude ?? [] },
                            });
                          } else {
                            const cur = Array.isArray(current) ? current : [];
                            setFilterValues({
                              ...filterValues,
                              [key]: selected
                                ? cur.filter(v => v !== o.value)
                                : [...cur, o.value],
                            });
                          }
                        }}
                      >
                        {o.label}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ))}
          <div className="toolbar">
            <button
              className="btn filled"
              onClick={() => {
                setShowFilters(false);
                setSearching(false);
                void fetchPage(1, false);
              }}
            >
              Apply filters
            </button>
            <button
              className="btn text"
              onClick={() => {
                if (filterDefs) {
                  setFilterValues(
                    Object.fromEntries(
                      Object.entries(filterDefs).map(([k, d]) => [k, d.value]),
                    ),
                  );
                }
              }}
            >
              Reset
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="empty"><p>Loading novels…</p></div>
      ) : error ? (
        <div className="empty">
          <div className="empty-face">(・_・)</div>
          <h2>Something went wrong</h2>
          <p>{error}</p>
          <button className="btn filled" onClick={() => fetchPage(1, false)}>Retry</button>
        </div>
      ) : novels.length === 0 ? (
        <div className="empty">
          <div className="empty-face">(・_・)</div>
          <h2>No novels found</h2>
        </div>
      ) : (
        <>
          <div className="novel-grid">
            {novels.map((n, i) => (
              <NovelCard
                key={`${n.path}-${i}`}
                novel={n}
                inLibrary={library.has(n.path)}
                onClick={() => onOpenNovel(plugin.id, n.path)}
              />
            ))}
          </div>
          {!endReached && (
            <div className="load-more">
              <button
                className="btn tonal"
                disabled={loadingMore}
                onClick={() => fetchPage(page + 1, true)}
              >
                {loadingMore ? 'Loading…' : 'Load more'}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------- Global search

export function GlobalSearchScreen({
  onBack,
  onOpenNovel,
  toast,
  initialTerm,
}: {
  onBack: () => void;
  onOpenNovel: OpenNovel;
  toast: Toast;
  initialTerm?: string;
}) {
  const [term, setTerm] = useState(initialTerm ?? '');
  const [groups, setGroups] = useState<GlobalSearchGroup[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [hasResultsOnly, setHasResultsOnly] = useState(false);
  const [resolvedUrl, setResolvedUrl] = useState<{
    pluginId: string; pluginName: string; path: string;
  } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => {
    if (initialTerm) void search();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const search = async () => {
    if (!term.trim()) return;
    setLoading(true);
    try {
      setGroups(await window.lnreader!.globalSearch(term.trim()));
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <div className="toolbar">
        <button className="btn text" onClick={onBack}>← Back</button>
        <h2 className="screen-title">Global search</h2>
        <form
          className="search-form grow"
          onSubmit={e => {
            e.preventDefault();
            void search();
          }}
        >
          <input
            ref={inputRef}
            className="search-input grow"
            placeholder="Search sources or paste a novel URL"
            value={term}
            onChange={e => {
              setTerm(e.target.value);
              if (/^https?:\/\//i.test(e.target.value.trim())) {
                void window.lnreader!.resolveNovelUrl(e.target.value).then(setResolvedUrl);
              } else {
                setResolvedUrl(null);
              }
            }}
          />
          <button className="btn filled" type="submit" disabled={loading}>
            {loading ? 'Searching…' : 'Search'}
          </button>
        </form>
      </div>

      {resolvedUrl && (
        <div className="toolbar">
          <span className="muted">That URL belongs to {resolvedUrl.pluginName}:</span>
          <button
            className="btn filled"
            onClick={() => onOpenNovel(resolvedUrl.pluginId, resolvedUrl.path)}
          >
            Open novel
          </button>
        </div>
      )}
      {groups && !loading && (
        <div className="chips" style={{ marginBottom: 8 }}>
          <button
            className={`chip${hasResultsOnly ? ' active' : ''}`}
            onClick={() => setHasResultsOnly(!hasResultsOnly)}
          >
            Has results ({groups.filter(g => g.novels.length > 0).length}/{groups.length} sources ·{' '}
            {groups.reduce((sum, g) => sum + g.novels.length, 0)} novels)
          </button>
        </div>
      )}
      {loading && <div className="empty"><p>Searching your sources…</p></div>}
      {!loading && groups === null && (
        <div className="empty">
          <div className="empty-face">(・_・)</div>
          <h2>Search everywhere</h2>
          <p>Results from every installed source, grouped by source.</p>
        </div>
      )}
      {!loading &&
        groups?.filter(g => !hasResultsOnly || g.novels.length > 0).map(g => (
          <div key={g.plugin.id}>
            <h3 className="section-title">
              {g.plugin.name}
              {g.error ? (
                <span className="muted"> — {g.error}</span>
              ) : (
                <span className="muted"> ({g.novels.length})</span>
              )}
            </h3>
            {g.novels.length > 0 && (
              <div className="novel-grid">
                {g.novels.map((n, i) => (
                  <NovelCard
                    key={`${n.path}-${i}`}
                    novel={n}
                    inLibrary={g.libraryPaths.includes(n.path)}
                    onClick={() => onOpenNovel(g.plugin.id, n.path)}
                  />
                ))}
              </div>
            )}
          </div>
        ))}
    </div>
  );
}

// ----------------------------------------------------------------- Novel

export function NovelScreen({
  pluginId,
  novelPath,
  onBack,
  onOpenChapter,
  onOpenNovel,
  toast,
}: {
  pluginId: string;
  novelPath: string;
  onBack: () => void;
  onOpenChapter: (chapterId: number) => void;
  onOpenNovel: OpenNovel;
  toast: Toast;
}) {
  const [detail, setDetail] = useState<NovelDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chapterLimit, setChapterLimit] = useState(200);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [downloadingIds, setDownloadingIds] = useState<Set<number>>(new Set());
  const [chapterSelect, setChapterSelect] = useState(false);
  const [selectedChapters, setSelectedChapters] = useState<Set<number>>(new Set());
  const [anchorChapterId, setAnchorChapterId] = useState<number | null>(null);
  const [migrateOpen, setMigrateOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
  const [chapterSearch, setChapterSearch] = useState('');
  const [editInfoOpen, setEditInfoOpen] = useState(false);
  const [categoryPicker, setCategoryPicker] = useState<{
    categories: { id: number; name: string }[];
    selected: Set<number>;
  } | null>(null);

  const detailRef = useRef<NovelDetail | null>(null);
  detailRef.current = detail;

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const s = await window.lnreader!.downloadsState();
        if (!alive) return;
        setDownloadingIds(new Set(s.downloadingChapterIds));
        const current = detailRef.current;
        if (current) {
          const states = await window.lnreader!.chapterStates(current.novel.id);
          if (!alive) return;
          const byId = new Map(states.map(st => [st.id, st]));
          setDetail(prev => {
            if (!prev) return prev;
            let changed = false;
            const chapters = prev.chapters.map(ch => {
              const st = byId.get(ch.id);
              if (
                st &&
                (st.isDownloaded !== ch.isDownloaded ||
                  st.unread !== ch.unread ||
                  st.progress !== ch.progress ||
                  st.bookmark !== ch.bookmark)
              ) {
                changed = true;
                return { ...ch, ...st };
              }
              return ch;
            });
            return changed ? { ...prev, chapters } : prev;
          });
        }
      } catch {
        /* ignore */
      }
    };
    void tick();
    const timer = setInterval(tick, 700);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const load = useCallback(async (force = false) => {
    setError(null);
    try {
      setDetail(await window.lnreader!.getNovel(pluginId, novelPath, force));
      if (force) toast('Novel refreshed');
    } catch (e) {
      setError(errMsg(e));
    }
  }, [pluginId, novelPath, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return (
      <div className="empty">
        <div className="empty-face">(・_・)</div>
        <h2>Could not load this novel</h2>
        <p>{error}</p>
        <div>
          <button className="btn tonal" onClick={onBack}>Back</button>{' '}
          <button className="btn filled" onClick={() => void load(true)}>Retry</button>
        </div>
      </div>
    );
  }
  if (!detail) return <div className="empty"><p>Loading novel…</p></div>;

  const { novel, chapters, sourceName } = detail;
  const genres = (novel.genres ?? '').split(',').map(g => g.trim()).filter(Boolean);
  const filteredChapters = chapterSearch.trim()
    ? chapters.filter(ch =>
        ch.name.toLowerCase().includes(chapterSearch.trim().toLowerCase()),
      )
    : chapters;
  const visibleChapters = filteredChapters.slice(0, chapterLimit);
  const lastReadChapter = chapters
    .filter(ch => ch.readTime)
    .sort((a, b) => (b.readTime ?? '').localeCompare(a.readTime ?? ''))[0];
  const continueChapter = lastReadChapter ?? chapters[0];

  const addToLibrary = async (categoryIds?: number[]) => {
    const updated = await window.lnreader!.setInLibrary(novel.id, true, categoryIds);
    setDetail({ ...detail, novel: updated });
    setCategoryPicker(null);
    toast('Added to library');
  };

  const toggleLibrary = async () => {
    try {
      if (novel.inLibrary) {
        const updated = await window.lnreader!.setInLibrary(novel.id, false);
        setDetail({ ...detail, novel: updated });
        toast('Removed from library');
        return;
      }
      // Android: LIBRARY_SETTINGS.defaultCategoryId + promptForCategoryOnAdd.
      const lib = (await window.lnreader!.getSetting('LIBRARY_SETTINGS', {})) as {
        defaultCategoryId?: number;
        promptForCategoryOnAdd?: boolean;
      };
      if (lib.promptForCategoryOnAdd === false) {
        await addToLibrary(lib.defaultCategoryId ? [lib.defaultCategoryId] : undefined);
        return;
      }
      const categories = (await window.lnreader!.getCategories()).filter(c => c.id !== 2);
      setCategoryPicker({
        categories,
        selected: new Set([lib.defaultCategoryId ?? 1]),
      });
    } catch (e) {
      toast(errMsg(e));
    }
  };

  return (
    <div>
      <div className="toolbar">
        <button className="btn text" onClick={onBack}>← Back</button>
        <span style={{ flex: 1 }} />
        <div className="overflow-wrap">
          <button
            className="btn text overflow-btn" title="More options"
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <Icon name="dots" size={18} />
          </button>
          {menuOpen && (
            <>
              <div className="menu-scrim" onClick={() => setMenuOpen(false)} />
              <div className="overflow-menu">
                {novel.pluginId !== 'local' && (
                  <button onClick={() => { setMenuOpen(false); void load(true); }}><Icon name="updates" size={16} /> Refresh</button>
                )}
                {novel.inLibrary && (
                  <button
                    onClick={async () => {
                      setMenuOpen(false);
                      const categories = (await window.lnreader!.getCategories())
                        .filter(c => c.id !== 2);
                      const current = await window.lnreader!.novelCategories(novel.id);
                      setCategoryPicker({ categories, selected: new Set(current) });
                    }}
                  >
                    <Icon name="tag" size={16} /> Categories
                  </button>
                )}
                <button
                  onClick={async () => {
                    setMenuOpen(false);
                    try {
                      const result = await window.lnreader!.exportEpub(novel.id);
                      if (result) toast(`Exported ${result.chapters} chapter${result.chapters === 1 ? '' : 's'}: ${result.filePath}`);
                    } catch (e) {
                      toast(errMsg(e));
                    }
                  }}
                >
                  <Icon name="upload" size={16} /> Export EPUB
                </button>
                <button
                  onClick={async () => {
                    setMenuOpen(false);
                    await navigator.clipboard.writeText(novel.name).catch(() => {});
                    toast('Novel title copied');
                  }}
                >
                  <Icon name="link" size={16} /> Share (copy title)
                </button>
                <button onClick={() => { setMenuOpen(false); setEditInfoOpen(true); }}>
                  <Icon name="edit" size={16} /> Edit info
                </button>
                <button
                  onClick={async () => {
                    setMenuOpen(false);
                    const cover = await window.lnreader!.setNovelCover(novel.id);
                    if (cover) {
                      setDetail({ ...detail, novel: { ...novel, cover } });
                      toast('Cover updated');
                    }
                  }}
                >
                  <Icon name="image" size={16} /> Edit cover
                </button>
                {novel.inLibrary && novel.pluginId !== 'local' && (
                  <button onClick={() => { setMenuOpen(false); setMigrateOpen(true); }}>
                    <Icon name="swap" size={16} /> Migrate source…
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      {editInfoOpen && (
        <EditInfoModal
          novel={novel}
          toast={toast}
          onClose={() => setEditInfoOpen(false)}
          onSaved={patch => {
            setDetail({ ...detail, novel: { ...novel, ...patch } });
            setEditInfoOpen(false);
          }}
        />
      )}
      {categoryPicker && (
        <div className="modal-backdrop" onClick={() => setCategoryPicker(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h3>Add to library</h3>
            <p className="muted">Choose categories for this novel:</p>
            <div className="list">
              {categoryPicker.categories.map(c => (
                <label key={c.id} className="list-row clickable">
                  <div className="list-main"><div className="list-title">{c.name}</div></div>
                  <input
                    type="checkbox"
                    checked={categoryPicker.selected.has(c.id)}
                    onChange={e => {
                      const selected = new Set(categoryPicker.selected);
                      if (e.target.checked) selected.add(c.id);
                      else selected.delete(c.id);
                      setCategoryPicker({ ...categoryPicker, selected });
                    }}
                  />
                </label>
              ))}
            </div>
            <div className="toolbar">
              <button
                className="btn text"
                onClick={async () => {
                  const name = prompt('New category name');
                  if (!name?.trim()) return;
                  try {
                    const created = await window.lnreader!.createCategory(name.trim());
                    setCategoryPicker({
                      categories: [...categoryPicker.categories, created],
                      selected: new Set([...categoryPicker.selected, created.id]),
                    });
                  } catch (e) {
                    toast(errMsg(e));
                  }
                }}
              >
                + New category
              </button>
              <span style={{ flex: 1 }} />
              <button className="btn text" onClick={() => setCategoryPicker(null)}>
                Cancel
              </button>
              <button
                className="btn filled"
                onClick={() =>
                  void addToLibrary(
                    categoryPicker.selected.size
                      ? [...categoryPicker.selected]
                      : [1],
                  ).catch(e => toast(errMsg(e)))
                }
              >
                Add
              </button>
            </div>
          </div>
        </div>
      )}
      <div className="novel-header">
        <div className="novel-header-cover">
          {novel.cover ? (
            <img src={novel.cover} alt="" referrerPolicy="no-referrer" />
          ) : (
            <span>{novel.name.slice(0, 1)}</span>
          )}
        </div>
        <div className="novel-header-main">
          <h2 className="novel-title">{novel.name}</h2>
          {novel.author && <div className="muted">by {novel.author}</div>}
          <div className="muted">
            {novel.status} · {sourceName}
          </div>
          {genres.length > 0 && (
            <div className="chips wrap">
              {genres.map(g => (
                <span key={g} className="chip">{g}</span>
              ))}
            </div>
          )}
          {novel.summary && (
            <p
              className={`summary${summaryOpen ? ' open' : ''}`}
              onClick={() => setSummaryOpen(!summaryOpen)}
              title="Click to expand"
            >
              {novel.summary}
            </p>
          )}
          <div className="novel-actions">
            <button
              className={`btn ${novel.inLibrary ? 'tonal' : 'filled'}`}
              onClick={toggleLibrary}
            >
              {novel.inLibrary ? <><Icon name="heart" size={16} filled /> In library</> : <><Icon name="heart" size={16} /> Add to library</>}
            </button>
            <div className="overflow-wrap">
              <button
                className="btn tonal download-btn"
                onClick={() => setDownloadMenuOpen(!downloadMenuOpen)}
              >
                <Icon name="download" size={16} /> Download
              </button>
              {downloadMenuOpen && (
                <>
                  <div className="menu-scrim" onClick={() => setDownloadMenuOpen(false)} />
                  <div className="overflow-menu download-menu">
                    {[
                      ['1', 'Next chapter'],
                      ['5', 'Next 5 chapters'],
                      ['10', 'Next 10 chapters'],
                      ['unread', 'All unread'],
                      ['all', 'All chapters'],
                    ].map(([amount, label]) => (
                      <button
                        key={amount}
                        onClick={async () => {
                          setDownloadMenuOpen(false);
                          const task = await window.lnreader!.downloadNext(novel.id, amount);
                          toast(task ? `Downloading ${task.total} chapter${task.total === 1 ? '' : 's'}` : 'Nothing to download');
                        }}
                      >
                        {label}
                      </button>
                    ))}
                    <button
                      onClick={async () => {
                        setDownloadMenuOpen(false);
                        const ids = chapters.filter(c => c.isDownloaded).map(c => c.id);
                        await window.lnreader!.deleteDownloads(ids);
                        toast('Downloads deleted');
                        await load();
                      }}
                    >
                      Delete downloads
                    </button>
                  </div>
                </>
              )}
            </div>
            {novel.pluginId !== 'local' && (
              <button
                className="btn tonal icon-btn"
                title="Open novel in WebView"
                aria-label="Open novel in WebView"
                onClick={() => void window.lnreader!.openSourceWebView(novel.pluginId, novel.path)}
              >
                <Icon name="globe" size={18} />
              </button>
            )}
          </div>
        </div>
      </div>

      <NovelTracking novelId={novel.id} novelName={novel.name} toast={toast} />

      <h3 className="section-title">
        {chapters.length} chapter{chapters.length === 1 ? '' : 's'}
        {novel.chaptersUnread > 0 && (
          <span className="muted"> · {novel.chaptersUnread} unread</span>
        )}
        {novel.inLibrary && novel.pluginId !== 'local' && novel.status !== 'Completed' && (
          <NextUpdateControl novelId={novel.id} toast={toast} />
        )}
      </h3>
      <div className="toolbar">
        <div className="chapter-search">
          <Icon name="search" size={16} />
          <input
            placeholder="Search chapters"
            value={chapterSearch}
            onChange={e => {
              setChapterSearch(e.target.value);
              setChapterLimit(200);
            }}
          />
          {chapterSearch && (
            <button
              className="chapter-search-clear"
              title="Clear search"
              onClick={() => setChapterSearch('')}
            >
              <Icon name="x" size={14} />
            </button>
          )}
        </div>
        {chapterSearch.trim() && (
          <span className="muted">
            {filteredChapters.length} match{filteredChapters.length === 1 ? '' : 'es'}
          </span>
        )}
        <button
          className={`btn ${chapterSelect ? 'filled' : 'tonal'}`}
          onClick={() => {
            setChapterSelect(!chapterSelect);
            setSelectedChapters(new Set());
          }}
        >
          {chapterSelect ? 'Done' : 'Select chapters'}
        </button>
        {chapterSelect && (
          <>
            <span className="muted">{selectedChapters.size} selected</span>
            <button className="btn tonal"
              onClick={() => setSelectedChapters(new Set(chapters.map(c => c.id)))}>
              Select all
            </button>
            {(['above', 'below'] as const).map(dir => (
              <span key={dir} style={{ display: 'contents' }}>
                {(['markRead', 'markUnread'] as const).map(action => (
                  <button key={action} className="btn tonal" disabled={anchorChapterId === null}
                    title={anchorChapterId === null ? 'Select a chapter first' : undefined}
                    onClick={async () => {
                      const idx = chapters.findIndex(c => c.id === anchorChapterId);
                      if (idx < 0) return;
                      const ids = (dir === 'above'
                        ? chapters.slice(0, idx + 1)
                        : chapters.slice(idx)
                      ).map(c => c.id);
                      await window.lnreader!.bulkChapters(action, ids);
                      toast(`${ids.length} chapter${ids.length === 1 ? '' : 's'} marked ${action === 'markRead' ? 'read' : 'unread'} (${dir})`);
                      await load();
                    }}>
                    {action === 'markRead' ? 'Read' : 'Unread'} {dir}
                  </button>
                ))}
              </span>
            ))}
            <button className="btn tonal" disabled={!selectedChapters.size}
              onClick={async () => {
                const task = await window.lnreader!.enqueueDownloads(novel.id, [...selectedChapters]);
                toast(`Downloading ${task.total} chapter${task.total === 1 ? '' : 's'}`);
              }}>
              Download
            </button>
            <button className="btn tonal" disabled={!selectedChapters.size}
              onClick={async () => {
                await window.lnreader!.deleteDownloads([...selectedChapters]);
                toast('Downloads deleted');
                await load();
              }}>
              Delete downloads
            </button>
            <button className="btn tonal" disabled={!selectedChapters.size}
              onClick={async () => {
                await window.lnreader!.bulkChapters('markRead', [...selectedChapters]);
                await load();
              }}>
              Mark read
            </button>
            <button className="btn tonal" disabled={!selectedChapters.size}
              onClick={async () => {
                await window.lnreader!.bulkChapters('markUnread', [...selectedChapters]);
                await load();
              }}>
              Mark unread
            </button>
            <button className="btn tonal" disabled={!selectedChapters.size}
              onClick={async () => {
                await window.lnreader!.bulkChapters('bookmark', [...selectedChapters]);
                await load();
              }}>
              Bookmark
            </button>
          </>
        )}
      </div>
      {migrateOpen && (
        <MigrateModal
          novel={novel}
          toast={toast}
          onClose={() => setMigrateOpen(false)}
          onMigrated={dest => {
            setMigrateOpen(false);
            toast(`Migrated to ${dest.pluginId}`);
            onOpenNovel(dest.pluginId, dest.path);
          }}
        />
      )}
      <div className="list">
        {visibleChapters.map(ch => (
          <div
            key={ch.id}
            className={`list-row clickable chapter-row${ch.unread ? '' : ' read'}${selectedChapters.has(ch.id) ? ' selected' : ''}`}
            onClick={e => {
              if (chapterSelect || e.ctrlKey || e.metaKey) {
                setChapterSelect(true);
                const next = new Set(selectedChapters);
                if (next.has(ch.id)) next.delete(ch.id);
                else next.add(ch.id);
                setSelectedChapters(next);
                setAnchorChapterId(ch.id);
              } else {
                onOpenChapter(ch.id);
              }
            }}
          >
            {chapterSelect && (
              <input type="checkbox" checked={selectedChapters.has(ch.id)} readOnly />
            )}
            <div className="list-main">
              <div className="list-title">{ch.name}</div>
              <div className="list-sub">
                {[
                  ch.releaseTime,
                  ch.scanlator,
                  ch.progress && ch.unread ? `${ch.progress}%` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>
            <button
              className={`dl-btn${ch.isDownloaded ? ' downloaded' : ''}${
                downloadingIds.has(ch.id) && !ch.isDownloaded ? ' downloading' : ''
              }`}
              title={
                ch.isDownloaded
                  ? 'Downloaded — click to delete'
                  : downloadingIds.has(ch.id)
                    ? 'Downloading…'
                    : 'Download chapter'
              }
              onClick={async e => {
                e.stopPropagation();
                if (ch.isDownloaded) {
                  await window.lnreader!.deleteDownloads([ch.id]);
                  toast('Download deleted');
                  await load();
                } else if (!downloadingIds.has(ch.id)) {
                  setDownloadingIds(prev => new Set(prev).add(ch.id));
                  await window.lnreader!.enqueueDownloads(novel.id, [ch.id]);
                }
              }}
            >
              {ch.isDownloaded ? (
                <span className="dl-check">✓</span>
              ) : downloadingIds.has(ch.id) ? (
                <span className="dl-pulse" />
              ) : (
                <span className="dl-arrow">↓</span>
              )}
            </button>
            {ch.bookmark ? <span title="Bookmarked"><Icon name="bookmark" size={15} filled /></span> : null}
          </div>
        ))}
      </div>
      {chapterSearch.trim() && filteredChapters.length === 0 && (
        <div className="empty">
          <h2>No chapters match</h2>
          <p>Nothing in this novel matches “{chapterSearch.trim()}”.</p>
        </div>
      )}
      {chapterLimit < filteredChapters.length && (
        <div className="load-more">
          <button
            className="btn tonal"
            onClick={() => setChapterLimit(limit => limit + 400)}
          >
            Show more chapters ({visibleChapters.length} / {filteredChapters.length})
          </button>
        </div>
      )}
      {continueChapter && (
        <button
          className="read-fab"
          title={
            lastReadChapter
              ? `Continue ${lastReadChapter.name}${lastReadChapter.progress && lastReadChapter.unread ? ` · ${lastReadChapter.progress}%` : ''}`
              : `Read ${continueChapter.name}`
          }
          onClick={() => onOpenChapter(continueChapter.id)}
        >
          <Icon name="play" size={18} />
          {lastReadChapter ? 'Continue' : 'Read'}
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Updates / History / Downloads

export function DownloadQueue({ toast }: { toast: Toast }) {
  const [state, setState] = useState<{
    tasks: DownloadTaskState[];
    paused: boolean;
  }>({ tasks: [], paused: false });

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const s = await window.lnreader!.downloadsState();
        if (alive) setState(s);
      } catch {
        /* ignore */
      }
    };
    void tick();
    const timer = setInterval(tick, 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  if (!state.tasks.length) return null;
  return (
    <div className="download-queue">
      <div className="download-queue-head">
        <strong>Downloads</strong>
        {state.paused ? (
          <button className="btn text" onClick={() => window.lnreader!.resumeDownloads()}>
            <Icon name="play" size={16} /> Resume
          </button>
        ) : (
          <button className="btn text" onClick={() => window.lnreader!.pauseDownloads()}>
            <Icon name="pause" size={16} /> Pause
          </button>
        )}
        <button
          className="btn text"
          onClick={async () => {
            await window.lnreader!.cancelAllDownloads();
            toast('Downloads cancelled');
          }}
        >
          Cancel all
        </button>
      </div>
      {state.tasks.map(t => (
        <div key={t.id} className="download-task">
          <div className="list-main">
            <div className="list-title">{t.novelName}</div>
            <div className="list-sub">
              {t.state} · {t.done}/{t.total}
              {t.currentChapter ? ` · ${t.currentChapter}` : ''}
              {t.failures.length ? ` · ${t.failures.length} failed` : ''}
            </div>
            <div className="progress-track">
              <div
                className="progress-fill"
                style={{ width: `${t.total ? (t.done / t.total) * 100 : 0}%` }}
              />
            </div>
          </div>
          <button
            className="btn text"
            onClick={() => window.lnreader!.cancelDownload(t.id)}
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}

export function UpdatesScreen({
  onOpenChapter,
  toast,
}: {
  onOpenChapter: (chapterId: number) => void;
  toast: Toast;
}) {
  const [updates, setUpdates] = useState<UpdateChapterRow[]>([]);
  const [updating, setUpdating] = useState(false);
  const [progress, setProgress] = useState<string>('');
  const [downloadNew, setDownloadNew] = useState(false);
  const [appSettings, setAppSettings] = useState<Record<string, unknown>>({});
  const [upcoming, setUpcoming] = useState<
    (NovelRow & { nextUpdate: string; fetchInterval: number })[]
  >([]);

  const load = useCallback(async () => {
    setUpdates(await window.lnreader!.getUpdates());
    setUpcoming(await window.lnreader!.getUpcoming().catch(() => []));
    setAppSettings(
      (await window.lnreader!.getSetting('APP_SETTINGS', {})) as Record<string, unknown>,
    );
    setDownloadNew(
      Boolean(await window.lnreader!.getSetting('DOWNLOAD_NEW_CHAPTERS', false)),
    );
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runUpdate = async () => {
    setUpdating(true);
    const timer = setInterval(async () => {
      const p = await window.lnreader!.updateProgress();
      if (p) setProgress(`Checking ${p.done}/${p.total} · ${p.current}`);
    }, 500);
    try {
      const result = await window.lnreader!.updateLibrary();
      toast(
        (result.newChapters
          ? `${result.newChapters} new chapter${result.newChapters === 1 ? '' : 's'} found`
          : 'Library is up to date') +
          (result.skippedNotDue
            ? ` · ${result.skippedNotDue} skipped (not due yet)`
            : ''),
      );
      if (result.errors.length) toast(result.errors[0]);
      await load();
    } catch (e) {
      toast(errMsg(e));
    } finally {
      clearInterval(timer);
      setProgress('');
      setUpdating(false);
    }
  };

  const groups = useMemo(() => {
    const map = new Map<string, UpdateChapterRow[]>();
    for (const u of updates) {
      const day = u.updatedTime
        ? new Date(u.updatedTime).toLocaleDateString(undefined, {
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric',
          })
        : 'Unknown';
      const list = map.get(day) ?? [];
      list.push(u);
      map.set(day, list);
    }
    return [...map.entries()];
  }, [updates]);

  return (
    <div>
      <div className="toolbar">
        <button className="btn filled" disabled={updating} onClick={runUpdate}>
          {updating ? 'Updating…' : <><Icon name="updates" size={16} /> Update library</>}
        </button>
        <label className="muted">
          <input
            type="checkbox"
            checked={downloadNew}
            onChange={async e => {
              setDownloadNew(e.target.checked);
              await window.lnreader!.setSetting('DOWNLOAD_NEW_CHAPTERS', e.target.checked);
            }}
          />{' '}
          Download new chapters
        </label>
        {progress && <span className="muted">{progress}</span>}
      </div>
      <details className="smart-update">
        <summary>Smart update & automatic updates</summary>
        {(
          [
            ['smartUpdateSkipCompleted', 'Skip completed novels'],
            ['smartUpdateSkipUnstarted', 'Skip novels not started'],
            ['smartUpdateSkipWithUnread', 'Skip novels with unread chapters'],
            ['smartUpdateSkipNotDue', 'Skip novels not due yet (predicted schedule)'],
            ['updateLibraryOnLaunch', 'Update library on launch'],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="list-row">
            <div className="list-main"><div className="list-title">{label}</div></div>
            <input
              type="checkbox"
              checked={appSettings[key] === true}
              onChange={async e => {
                const next = { ...appSettings, [key]: e.target.checked };
                setAppSettings(next);
                await window.lnreader!.setSetting('APP_SETTINGS', next);
              }}
            />
          </label>
        ))}
        <label className="list-row">
          <div className="list-main">
            <div className="list-title">Automatic updates</div>
          </div>
          <select
            value={Number(appSettings.automaticLibraryUpdateIntervalHours ?? 0)}
            onChange={async e => {
              const next = {
                ...appSettings,
                automaticLibraryUpdateIntervalHours: Number(e.target.value),
              };
              setAppSettings(next);
              await window.lnreader!.setSetting('APP_SETTINGS', next);
            }}
          >
            <option value={0}>Off</option>
            <option value={12}>Every 12 hours</option>
            <option value={24}>Daily</option>
            <option value={48}>Every 2 days</option>
            <option value={72}>Every 3 days</option>
            <option value={168}>Weekly</option>
          </select>
        </label>
      </details>
      {upcoming.length > 0 && (
        <>
          <h3 className="section-title">Upcoming</h3>
          <div className="list">
            {upcoming.slice(0, 30).map(n => (
              <div key={n.id} className="list-row">
                <div className="list-main">
                  <div className="list-title">{n.name}</div>
                  <div className="list-sub">
                    Next check{' '}
                    {new Date(n.nextUpdate).toLocaleDateString(undefined, {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                    })}
                    {' · '}
                    {n.fetchInterval < 0
                      ? `every ${-n.fetchInterval} days (pinned)`
                      : `every ~${n.fetchInterval} days`}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      <DownloadQueue toast={toast} />
      {groups.length === 0 && (
        <div className="empty">
          <div className="empty-face">(・_・)</div>
          <h2>No updates yet</h2>
          <p>New chapters for library novels will appear here.</p>
        </div>
      )}
      {groups.map(([day, rows]) => (
        <div key={day}>
          <h3 className="section-title">{day}</h3>
          <div className="list">
            {rows.map(u => (
              <div
                key={u.id}
                className={`list-row clickable${u.unread ? '' : ' read'}`}
                onClick={() => onOpenChapter(u.id)}
              >
                <div className="list-main">
                  <div className="list-title">{u.novelName}</div>
                  <div className="list-sub">{u.name}</div>
                </div>
                {u.isDownloaded ? <span title="Downloaded"><Icon name="download" size={15} /></span> : null}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function HistoryScreen({
  onOpenChapter,
  onOpenNovel,
  toast,
}: {
  onOpenChapter: (chapterId: number) => void;
  onOpenNovel: OpenNovel;
  toast: Toast;
}) {
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  useEffect(() => {
    void window.lnreader!.getHistory().then(setHistory);
  }, []);
  // One row per novel: the latest chapter read, with how many chapters
  // of that novel are in history. Trash removes just that latest
  // chapter, so the row falls back to the previous one.
  const groups: { latest: HistoryRow; count: number }[] = [];
  const byNovel = new Map<number, { latest: HistoryRow; count: number }>();
  for (const h of history) {
    const group = byNovel.get(h.novelId);
    if (group) group.count += 1;
    else {
      const created = { latest: h, count: 1 };
      byNovel.set(h.novelId, created);
      groups.push(created);
    }
  }
  if (!history.length) {
    return (
      <div className="empty">
        <div className="empty-face">(・_・)</div>
        <h2>Nothing read yet</h2>
        <p>Chapters you open will appear here so you can resume quickly.</p>
      </div>
    );
  }
  const toggleSelected = (novelId: number) =>
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(novelId)) next.delete(novelId);
      else next.add(novelId);
      return next;
    });
  return (
    <div>
      <div className="toolbar">
        <button
          className="btn tonal"
          onClick={() => {
            setSelecting(!selecting);
            setSelected(new Set());
          }}
        >
          {selecting ? 'Cancel' : 'Select'}
        </button>
        {selecting && selected.size > 0 && (
          <button
            className="btn filled"
            onClick={async () => {
              setHistory(
                await window.lnreader!.clearHistoryNovels([...selected]),
              );
              toast(
                `Cleared history for ${selected.size} novel${selected.size === 1 ? '' : 's'}`,
              );
              setSelecting(false);
              setSelected(new Set());
            }}
          >
            Clear selected ({selected.size})
          </button>
        )}
        <span className="spacer" />
        <button
          className="btn text danger"
          onClick={async () => {
            setHistory(await window.lnreader!.clearAllHistory());
            toast('History cleared');
            setSelecting(false);
            setSelected(new Set());
          }}
        >
          Clear all
        </button>
      </div>
      <div className="list">
        {groups.map(({ latest: h, count }) => (
          <div
            key={h.novelId}
            className={`list-row clickable history-row${selecting && selected.has(h.novelId) ? ' selected' : ''}`}
            onClick={() =>
              selecting ? toggleSelected(h.novelId) : onOpenChapter(h.id)
            }
          >
            {selecting && (
              <span
                className={`history-check${selected.has(h.novelId) ? ' on' : ''}`}
                aria-hidden="true"
              >
                {selected.has(h.novelId) && <Icon name="check" size={14} />}
              </span>
            )}
            <button
              className="history-cover-btn"
              title="Open novel"
              aria-label={`Open ${h.novelName}`}
              onClick={e => {
                e.stopPropagation();
                if (selecting) toggleSelected(h.novelId);
                else onOpenNovel(h.pluginId, h.novelPath);
              }}
            >
              {h.novelCover ? (
                <img
                  className="history-cover"
                  src={h.novelCover}
                  alt=""
                  referrerPolicy="no-referrer"
                  loading="lazy"
                />
              ) : (
                <span className="history-cover history-cover-empty">
                  {h.novelName.slice(0, 1)}
                </span>
              )}
            </button>
            <div className="list-main">
              <div className="list-title">{h.novelName}</div>
              <div className="list-sub">
                {h.name}
                {h.progress && h.unread ? ` · ${h.progress}%` : ''}
                {h.readTime ? ` · ${h.readTime}` : ''}
              </div>
              {count > 1 && (
                <div className="list-sub">{count} chapters in history</div>
              )}
            </div>
            {!selecting && (
              <button
                className="icon-btn history-trash"
                title="Remove this chapter from history"
                aria-label={`Remove ${h.name} from history`}
                onClick={async e => {
                  e.stopPropagation();
                  setHistory(
                    await window.lnreader!.clearHistoryChapter(h.id),
                  );
                }}
              >
                <Icon name="trash" size={18} />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function DownloadsScreen({ toast }: { toast: Toast }) {
  const [overview, setOverview] = useState<
    { novelId: number; novelName: string; downloaded: number }[]
  >([]);
  const load = useCallback(async () => {
    setOverview(await window.lnreader!.downloadsOverview());
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(load, 2000);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <div>
      <DownloadQueue toast={toast} />
      {overview.length === 0 && (
        <div className="empty">
          <div className="empty-face">(・_・)</div>
          <h2>No downloads</h2>
          <p>Downloaded chapters for offline reading will appear here.</p>
        </div>
      )}
      <div className="list">
        {overview.map(o => (
          <div key={o.novelId} className="list-row">
            <div className="list-main">
              <div className="list-title">{o.novelName}</div>
              <div className="list-sub">{o.downloaded} chapter{o.downloaded === 1 ? '' : 's'} downloaded</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const SETTINGS_SECTIONS = [
  ['general', 'General'],
  ['appearance', 'Appearance'],
  ['library', 'Library'],
  ['reader', 'Reader'],
  ['repositories', 'Repositories'],
  ['customCode', 'Custom Code'],
  ['tracking', 'Tracking'],
  ['backup', 'Backup'],
  ['downloads', 'Downloads'],
  ['advanced', 'Advanced'],
  ['about', 'About'],
] as const;

export function SettingsScreen({ toast }: { toast: Toast }) {
  const [section, setSection] = useState<string>('appearance');
  const [options, setOptions] = useState({
    library: true,
    settings: true,
    plugins: true,
    downloadedFiles: true,
  });
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState('');

  useEffect(() => {
    void window.lnreader!.appInfo().then(info => setVersion(info.version));
  }, []);

  const run = async (fn: () => Promise<string | null>) => {
    setBusy(true);
    try {
      const message = await fn();
      if (message) toast(message);
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="settings-layout">
      <nav className="settings-nav list">
        {SETTINGS_SECTIONS.map(([id, label]) => (
          <button
            key={id}
            className={`list-row clickable settings-nav-item${section === id ? ' active' : ''}`}
            onClick={() => setSection(id)}
          >
            <div className="list-main"><div className="list-title">{label}</div></div>
            <span className="muted">›</span>
          </button>
        ))}
      </nav>
      <div className="settings-detail">
        {section === 'general' && <GeneralSettingsSection toast={toast} />}
        {section === 'appearance' && <AppearanceSection toast={toast} />}
        {section === 'library' && (
          <LibrarySettingsSection toast={toast} busy={busy} run={run} />
        )}
        {section === 'reader' && <ReaderSettingsSection />}
        {section === 'repositories' && <RepositoriesSettingsSection toast={toast} />}
        {section === 'customCode' && <CustomCodeSettingsSection />}
        {section === 'tracking' && <TrackersSection toast={toast} />}
        {section === 'backup' && (
          <div>
            <h3 className="section-title">Backup & restore</h3>
            <div className="list">
              {(
                [
                  ['library', 'Library (novels, chapters, categories)'],
                  ['settings', 'Settings'],
                  ['plugins', 'Installed plugins'],
                  ['downloadedFiles', 'Downloaded chapter files'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="list-row">
                  <div className="list-main"><div className="list-title">{label}</div></div>
                  <input
                    type="checkbox"
                    checked={options[key]}
                    onChange={e => setOptions({ ...options, [key]: e.target.checked })}
                  />
                </label>
              ))}
            </div>
            <div className="toolbar">
              <button
                className="btn filled"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const file = await window.lnreader!.createBackup(options);
                    return file ? `Backup saved: ${file}` : null;
                  })
                }
              >
                Create backup
              </button>
              <button
                className="btn tonal"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const result = await window.lnreader!.restoreBackup();
                    if (!result) return null;
                    return (
                      `Restored ${result.novels} novels, ${result.categories} categories` +
                      (result.warnings.length ? ` (${result.warnings.length} warnings)` : '')
                    );
                  })
                }
              >
                Restore backup…
              </button>
            </div>
            <p className="muted">
              Backup format is compatible with the Android app — you can restore
              an Android backup here and vice versa.
            </p>
            <CloudBackupSection options={options} toast={toast} />
            <AutomaticBackupSection options={options} toast={toast} />
          </div>
        )}
        {section === 'downloads' && (
          <div>
            <h3 className="section-title">Downloads</h3>
            <DownloadsScreen toast={toast} />
          </div>
        )}
        {section === 'advanced' && <AdvancedSettingsSection toast={toast} run={run} />}
        {section === 'about' && (
          <div>
            <h3 className="section-title">About</h3>
            <p>ReaderW v{version}</p>
            <p className="muted">
              A Windows reader for web novels — plugins, offline downloads,
              and your library on the desktop.
            </p>
            <div className="toolbar">
              <button className="btn tonal" onClick={() => window.lnreader!.openExternal('https://github.com/RevDev909/ReaderW')}>
                GitHub
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function GeneralSettingsSection({ toast }: { toast: Toast }) {
  const [app, setApp] = useState<Record<string, unknown>>({});
  useEffect(() => {
    void window.lnreader!.getSetting('APP_SETTINGS', {}).then(v =>
      setApp(v as Record<string, unknown>),
    );
  }, []);
  const save = async (patch: Record<string, unknown>) => {
    const next = { ...app, ...patch };
    setApp(next);
    await window.lnreader!.setSetting('APP_SETTINGS', next);
    document.body.classList.toggle('reduce-animations', next.reduceAnimations === true);
  };
  return (
    <div>
      <h3 className="section-title">General</h3>
      <div className="list">
        <label className="list-row">
          <div className="list-main">
            <div className="list-title">Reduce animations</div>
            <div className="list-sub">Turn off UI transitions</div>
          </div>
          <input
            type="checkbox"
            checked={app.reduceAnimations === true}
            onChange={e => void save({ reduceAnimations: e.target.checked })}
          />
        </label>
        <div className="list-row">
          <div className="list-main">
            <div className="list-title">Chapter download cooldown (ms)</div>
            <div className="list-sub">
              Pause between chapter downloads. Lower is faster; 0 is fastest.
              The APK default is 1000.
            </div>
          </div>
          <div className="cooldown-control">
            <div className="cooldown-presets">
              {[
                { label: 'Fast · 0', ms: 0 },
                { label: 'Balanced · 300', ms: 300 },
                { label: 'APK · 1000', ms: 1000 },
              ].map(preset => (
                <button
                  key={preset.ms}
                  className={`chip ${Number(app.chapterDownloadCooldownMs ?? 300) === preset.ms ? 'active' : ''}`}
                  onClick={() => {
                    void save({ chapterDownloadCooldownMs: preset.ms });
                    toast(`Download cooldown ${preset.ms} ms`);
                  }}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="cooldown-slider-row">
              <input
                type="range"
                min={0}
                max={2000}
                step={50}
                value={Number(app.chapterDownloadCooldownMs ?? 300)}
                onChange={e =>
                  void save({ chapterDownloadCooldownMs: Number(e.target.value) })
                }
              />
              <span className="cooldown-value">
                {Number(app.chapterDownloadCooldownMs ?? 300)} ms
              </span>
            </div>
          </div>
        </div>
        <label className="list-row">
          <div className="list-main">
            <div className="list-title">Incognito mode</div>
            <div className="list-sub">Reading does not update history</div>
          </div>
          <input
            type="checkbox"
            checked={app.incognito === true}
            onChange={e => {
              void save({ incognito: e.target.checked });
              toast(e.target.checked ? 'Incognito on' : 'Incognito off');
            }}
          />
        </label>
      </div>
    </div>
  );
}

function LibrarySettingsSection({
  toast,
  busy,
  run,
}: {
  toast: Toast;
  busy: boolean;
  run: (fn: () => Promise<string | null>) => Promise<void>;
}) {
  const [categories, setCategories] = useState<{ id: number; name: string }[]>([]);
  const [lib, setLib] = useState<{ defaultCategoryId?: number; promptForCategoryOnAdd?: boolean }>({});
  const [app, setApp] = useState<Record<string, unknown>>({});
  const [downloadNew, setDownloadNew] = useState(false);

  useEffect(() => {
    void (async () => {
      setCategories((await window.lnreader!.getCategories()).filter(c => c.id !== 2));
      setLib((await window.lnreader!.getSetting('LIBRARY_SETTINGS', {})) as typeof lib);
      setApp((await window.lnreader!.getSetting('APP_SETTINGS', {})) as Record<string, unknown>);
      setDownloadNew(Boolean(await window.lnreader!.getSetting('DOWNLOAD_NEW_CHAPTERS', false)));
    })();
  }, []);

  const saveLib = async (next: typeof lib) => {
    setLib(next);
    await window.lnreader!.setSetting('LIBRARY_SETTINGS', next);
  };
  const saveApp = async (patch: Record<string, unknown>) => {
    const next = { ...app, ...patch };
    setApp(next);
    await window.lnreader!.setSetting('APP_SETTINGS', next);
  };

  const defaultChoice =
    lib.promptForCategoryOnAdd === false
      ? lib.defaultCategoryId
        ? String(lib.defaultCategoryId)
        : 'default'
      : 'ask';

  return (
    <div>
      <h3 className="section-title">Library</h3>
      <h4 className="section-title">Default category when adding to library</h4>
      <div className="list">
        <label className="list-row clickable">
          <div className="list-main"><div className="list-title">Always ask</div></div>
          <input
            type="radio" name="default-category" checked={defaultChoice === 'ask'}
            onChange={() => void saveLib({ promptForCategoryOnAdd: true })}
          />
        </label>
        {categories.map(c => (
          <label key={c.id} className="list-row clickable">
            <div className="list-main"><div className="list-title">{c.name}</div></div>
            <input
              type="radio" name="default-category"
              checked={defaultChoice === (c.id === 1 ? 'default' : String(c.id))}
              onChange={() =>
                void saveLib({
                  promptForCategoryOnAdd: false,
                  defaultCategoryId: c.id === 1 ? undefined : c.id,
                })
              }
            />
          </label>
        ))}
      </div>
      <h4 className="section-title">Updates</h4>
      <div className="list">
        <label className="list-row">
          <div className="list-main"><div className="list-title">Download new chapters</div></div>
          <input
            type="checkbox" checked={downloadNew}
            onChange={async e => {
              setDownloadNew(e.target.checked);
              await window.lnreader!.setSetting('DOWNLOAD_NEW_CHAPTERS', e.target.checked);
            }}
          />
        </label>
        {(
          [
            ['smartUpdateSkipCompleted', 'Smart update: skip completed'],
            ['smartUpdateSkipUnstarted', 'Smart update: skip not started'],
            ['smartUpdateSkipWithUnread', 'Smart update: skip with unread'],
            ['smartUpdateSkipNotDue', 'Smart update: skip not due yet'],
            ['updateLibraryOnLaunch', 'Update library on launch'],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="list-row">
            <div className="list-main"><div className="list-title">{label}</div></div>
            <input
              type="checkbox" checked={app[key] === true}
              onChange={e => void saveApp({ [key]: e.target.checked })}
            />
          </label>
        ))}
        <label className="list-row">
          <div className="list-main"><div className="list-title">Automatic updates</div></div>
          <select
            value={Number(app.automaticLibraryUpdateIntervalHours ?? 0)}
            onChange={e =>
              void saveApp({ automaticLibraryUpdateIntervalHours: Number(e.target.value) })
            }
          >
            <option value={0}>Off</option>
            <option value={12}>Every 12 hours</option>
            <option value={24}>Daily</option>
            <option value={48}>Every 2 days</option>
            <option value={72}>Every 3 days</option>
            <option value={168}>Weekly</option>
          </select>
        </label>
      </div>
      <h4 className="section-title">EPUB</h4>
      <div className="toolbar">
        <button
          className="btn filled" disabled={busy}
          onClick={() =>
            run(async () => {
              const imported = await window.lnreader!.importEpub();
              if (!imported.length) return null;
              return `Imported ${imported.map(i => `${i.name} (${i.chapters} chapters)`).join(', ')}`;
            })
          }
        >
          Import EPUB…
        </button>
      </div>
      <p className="muted">
        Imported books appear under the Local category. Export is on each
        novel's screen.
      </p>
    </div>
  );
}

function ReaderSettingsSection() {
  const [general, setGeneral] = useState<Record<string, unknown>>({});
  useEffect(() => {
    void window.lnreader!.getSetting('CHAPTER_GENERAL_SETTINGS', {}).then(v =>
      setGeneral(v as Record<string, unknown>),
    );
  }, []);
  const save = async (patch: Record<string, unknown>) => {
    const next = { ...general, ...patch };
    setGeneral(next);
    await window.lnreader!.setSetting('CHAPTER_GENERAL_SETTINGS', next);
  };
  const rows: [string, string][] = [
    ['pageReader', 'Paged mode (page reader)'],
    ['infiniteScroll', 'Infinite scroll'],
    ['bionicReading', 'Bionic reading'],
    ['removeExtraParagraphSpacing', 'Remove extra paragraph spacing'],
    ['keepScreenOn', 'Keep screen on'],
    ['autoScroll', 'Auto-scroll'],
    ['showScrollPercentage', 'Show scroll percentage'],
  ];
  return (
    <div>
      <h3 className="section-title">Reader</h3>
      <p className="muted">
        Font, size, theme, and TTS are in the reader's Aa panel while reading.
      </p>
      <div className="list">
        {rows.map(([key, label]) => (
          <label key={key} className="list-row">
            <div className="list-main"><div className="list-title">{label}</div></div>
            <input
              type="checkbox" checked={general[key] === true}
              onChange={e => void save({ [key]: e.target.checked })}
            />
          </label>
        ))}
      </div>
    </div>
  );
}

function CustomCodeSettingsSection() {
  const [reader, setReader] = useState<Record<string, unknown>>({});
  useEffect(() => {
    void window.lnreader!.getSetting('CHAPTER_READER_SETTINGS', {}).then(v =>
      setReader((v as Record<string, unknown>) ?? {}),
    );
  }, []);
  const save = async (patch: Record<string, unknown>) => {
    const next = { ...reader, ...patch };
    setReader(next);
    await window.lnreader!.setSetting('CHAPTER_READER_SETTINGS', next);
  };
  return (
    <div>
      <h3 className="section-title">Custom Code</h3>
      <p className="muted code-intro">
        Your own text rules and snippets, applied inside the reader.
        Changes save as you type.
      </p>
      <RemoveReplaceEditor
        removeText={(reader.removeText as string[]) ?? []}
        replaceText={(reader.replaceText as Record<string, string>) ?? {}}
        onChange={(removeText, replaceText) => void save({ removeText, replaceText })}
      />
      <SnippetEditor
        title="Custom CSS"
        snippets={(reader.codeSnippetsCSS as never[]) ?? []}
        placeholder={'.reader-content p { margin-bottom: 1.2em; }'}
        onChange={snippets => void save({ codeSnippetsCSS: snippets })}
      />
      <SnippetEditor
        title="Custom JS"
        snippets={(reader.codeSnippetsJS as never[]) ?? []}
        placeholder={'html = html.replace(/\\[.*?\\]/g, "");'}
        onChange={snippets => void save({ codeSnippetsJS: snippets })}
      />
    </div>
  );
}

export function LibraryScreen({
  onOpenNovel,
  onBrowse,
  toast,
}: {
  onOpenNovel: OpenNovel;
  onBrowse: () => void;
  toast: Toast;
}) {
  const [novels, setNovels] = useState<(NovelRow & { categoryIds: number[] })[]>([]);
  const [categories, setCategories] = useState<{ id: number; name: string }[]>([]);
  const [activeCategory, setActiveCategory] = useState<number | 'all'>('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('title');
  const [filter, setFilter] = useState('all');
  const [manageOpen, setManageOpen] = useState(false);
  const [newCategory, setNewCategory] = useState('');
  const [assignNovel, setAssignNovel] = useState<NovelRow | null>(null);
  const [assignIds, setAssignIds] = useState<Set<number>>(new Set());
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());

  const bulk = async (action: string, label: string) => {
    await window.lnreader!.bulkNovels(action, [...selected]);
    toast(`${label}: ${selected.size} novel${selected.size === 1 ? '' : 's'}`);
    setSelected(new Set());
    setSelectMode(false);
    await load();
  };

  const load = useCallback(async () => {
    try {
      const [n, c] = await Promise.all([
        window.lnreader!.getLibraryNovels(),
        window.lnreader!.getCategories(),
      ]);
      setNovels(n);
      setCategories(c);
    } catch (e) {
      toast(errMsg(e));
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(() => {
    let list = novels.filter(
      n =>
        (activeCategory === 'all' || n.categoryIds.includes(activeCategory)) &&
        (!search || n.name.toLowerCase().includes(search.toLowerCase())) &&
        (filter === 'all' ||
          (filter === 'unread' && n.chaptersUnread > 0) ||
          (filter === 'downloaded' && n.chaptersDownloaded > 0) ||
          (filter === 'completed' && n.status === 'Completed')),
    );
    list = [...list].sort((a, b) => {
      switch (sort) {
        case 'lastRead':
          return (b.lastReadAt ?? '').localeCompare(a.lastReadAt ?? '');
        case 'lastUpdated':
          return (b.lastUpdatedAt ?? '').localeCompare(a.lastUpdatedAt ?? '');
        case 'unread':
          return b.chaptersUnread - a.chaptersUnread;
        case 'total':
          return b.totalChapters - a.totalChapters;
        default:
          return a.name.localeCompare(b.name);
      }
    });
    return list;
  }, [novels, activeCategory, search, sort, filter]);

  return (
    <div>
      <div className="toolbar">
        <input
          className="search-input"
          placeholder="Search library"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        <select className="search-input" value={sort} onChange={e => setSort(e.target.value)} title="Sort">
          <option value="title">Title</option>
          <option value="lastRead">Last read</option>
          <option value="lastUpdated">Last updated</option>
          <option value="unread">Unread chapters</option>
          <option value="total">Total chapters</option>
        </select>
        <select className="search-input" value={filter} onChange={e => setFilter(e.target.value)} title="Filter">
          <option value="all">All</option>
          <option value="unread">Has unread</option>
          <option value="downloaded">Downloaded</option>
          <option value="completed">Completed</option>
        </select>
        <button className="btn tonal" onClick={() => setManageOpen(true)}>
          Categories
        </button>
        <button
          className={`btn ${selectMode ? 'filled' : 'tonal'}`}
          onClick={() => {
            setSelectMode(!selectMode);
            setSelected(new Set());
          }}
        >
          {selectMode ? 'Done' : 'Select'}
        </button>
      </div>
      {selectMode && (
        <div className="toolbar">
          <span className="muted">{selected.size} selected</span>
          <button className="btn tonal" disabled={!selected.size}
            onClick={() => setSelected(new Set(visible.map(n => n.id)))}>
            Select all
          </button>
          <button className="btn tonal" disabled={!selected.size}
            onClick={() => void bulk('markAllRead', 'Marked read')}>
            Mark all read
          </button>
          <button className="btn tonal" disabled={!selected.size}
            onClick={() => void bulk('markAllUnread', 'Marked unread')}>
            Mark all unread
          </button>
          <button className="btn tonal" disabled={!selected.size}
            onClick={async () => {
              const first = novels.find(n => selected.has(n.id));
              if (first) {
                setAssignNovel(first);
                setAssignIds(new Set(first.categoryIds));
              }
            }}>
            Categories…
          </button>
          <button className="btn tonal" disabled={!selected.size}
            onClick={() => {
              if (confirm(`Remove ${selected.size} novels from library?`)) {
                void bulk('removeFromLibrary', 'Removed from library');
              }
            }}>
            Remove from library
          </button>
        </div>
      )}
      <div className="chips" style={{ marginBottom: 16 }}>
        <button
          className={`chip${activeCategory === 'all' ? ' active' : ''}`}
          onClick={() => setActiveCategory('all')}
        >
          All ({novels.length})
        </button>
        {categories.map(c => (
          <button
            key={c.id}
            className={`chip${activeCategory === c.id ? ' active' : ''}`}
            onClick={() => setActiveCategory(c.id)}
          >
            {c.name} ({novels.filter(n => n.categoryIds.includes(c.id)).length})
          </button>
        ))}
      </div>

      {novels.length === 0 ? (
        <div className="empty">
          <div className="empty-face">(・_・)</div>
          <h2>Your library is empty</h2>
          <p>Browse sources and add novels to your library.</p>
          <button className="btn filled" onClick={onBrowse}>Browse sources</button>
        </div>
      ) : visible.length === 0 ? (
        <div className="empty"><p>No novels match.</p></div>
      ) : (
        <div className="novel-grid">
          {visible.map(n => (
            <article
              key={n.id}
              className={`novel-card clickable${selected.has(n.id) ? ' selected' : ''}`}
              onClick={e => {
                if (selectMode || e.ctrlKey || e.metaKey) {
                  setSelectMode(true);
                  const next = new Set(selected);
                  if (next.has(n.id)) next.delete(n.id);
                  else next.add(n.id);
                  setSelected(next);
                } else {
                  onOpenNovel(n.pluginId, n.path);
                }
              }}
              onContextMenu={e => {
                e.preventDefault();
                setAssignNovel(n);
                setAssignIds(new Set(n.categoryIds));
              }}
              title={`${n.name} (right-click for categories)`}
            >
              <div className="novel-cover">
                {n.cover ? (
                  <img src={n.cover} alt="" referrerPolicy="no-referrer" />
                ) : (
                  <span>{n.name.slice(0, 1)}</span>
                )}
                {n.chaptersUnread > 0 && <span className="badge">{n.chaptersUnread}</span>}
                {selected.has(n.id) && <span className="badge selected-badge">✓</span>}
              </div>
              <div className="novel-name">{n.name}</div>
              <div className="novel-meta">
                {n.totalChapters} chapters
                {n.chaptersDownloaded > 0 ? ` · ${n.chaptersDownloaded} downloaded` : ''}
              </div>
            </article>
          ))}
        </div>
      )}

      {manageOpen && (
        <div className="modal-backdrop" onClick={() => setManageOpen(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h3>Categories</h3>
            {categories.map(c => (
              <div key={c.id} className="list-row">
                <div className="list-main"><div className="list-title">{c.name}</div></div>
                {c.id > 2 && (
                  <>
                    <button
                      className="btn text"
                      onClick={async () => {
                        const name = prompt('Rename category', c.name);
                        if (name) {
                          await window.lnreader!.renameCategory(c.id, name);
                          await load();
                        }
                      }}
                    >
                      Rename
                    </button>
                    <button
                      className="btn text"
                      onClick={async () => {
                        await window.lnreader!.deleteCategory(c.id);
                        if (activeCategory === c.id) setActiveCategory('all');
                        await load();
                      }}
                    >
                      Delete
                    </button>
                  </>
                )}
              </div>
            ))}
            <div className="toolbar" style={{ marginTop: 12 }}>
              <input
                className="search-input"
                placeholder="New category name"
                value={newCategory}
                onChange={e => setNewCategory(e.target.value)}
              />
              <button
                className="btn filled"
                onClick={async () => {
                  try {
                    await window.lnreader!.createCategory(newCategory);
                    setNewCategory('');
                    await load();
                  } catch (e) {
                    toast(errMsg(e));
                  }
                }}
              >
                Add
              </button>
            </div>
            <button className="btn text" onClick={() => setManageOpen(false)}>Close</button>
          </div>
        </div>
      )}

      {assignNovel && (
        <div className="modal-backdrop" onClick={() => setAssignNovel(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h3>Categories for {assignNovel.name}</h3>
            {categories.map(c => (
              <label key={c.id} className="list-row">
                <div className="list-main"><div className="list-title">{c.name}</div></div>
                <input
                  type="checkbox"
                  checked={assignIds.has(c.id)}
                  onChange={e => {
                    const next = new Set(assignIds);
                    if (e.target.checked) next.add(c.id);
                    else next.delete(c.id);
                    setAssignIds(next);
                  }}
                />
              </label>
            ))}
            <div className="toolbar" style={{ marginTop: 12 }}>
              <button
                className="btn filled"
                onClick={async () => {
                  const targets = selectMode && selected.size ? [...selected] : [assignNovel.id];
                  for (const id of targets) {
                    await window.lnreader!.setNovelCategories(id, [...assignIds]);
                  }
                  setAssignNovel(null);
                  await load();
                  toast('Categories updated');
                }}
              >
                Save
              </button>
              <button className="btn text" onClick={() => setAssignNovel(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function AppearanceSection({ toast }: { toast: Toast }) {
  const [mode, setMode] = useState('system');
  const [themeId, setThemeId] = useState(100);
  const [amoled, setAmoled] = useState(false);
  const [accent, setAccent] = useState('');

  useEffect(() => {
    void (async () => {
      setMode((await window.lnreader!.getSetting('THEME_MODE', 'system')) as string);
      setThemeId((await window.lnreader!.getSetting('APP_THEME_ID', 100)) as number);
      setAmoled((await window.lnreader!.getSetting('AMOLED_BLACK', false)) as boolean);
      setAccent((await window.lnreader!.getSetting('CUSTOM_ACCENT_COLOR', '')) as string);
    })();
  }, []);

  const save = async (key: string, value: unknown) => {
    await window.lnreader!.setSetting(key, value);
    window.dispatchEvent(new Event('lnr-theme-changed'));
  };

  return (
    <div>
      <h3 className="section-title">Appearance</h3>
      <div className="toolbar">
        <div className="segmented">
          {['system', 'light', 'dark'].map(m => (
            <button
              key={m}
              className={mode === m ? 'active' : ''}
              onClick={() => {
                setMode(m);
                void save('THEME_MODE', m);
              }}
            >
              {m[0].toUpperCase() + m.slice(1)}
            </button>
          ))}
        </div>
        <label>
          <input
            type="checkbox"
            checked={amoled}
            onChange={e => {
              setAmoled(e.target.checked);
              void save('AMOLED_BLACK', e.target.checked);
            }}
          />{' '}
          AMOLED black
        </label>
        <label>
          Custom accent{' '}
          <input
            type="color"
            value={accent || '#0057ce'}
            onChange={e => {
              setAccent(e.target.value);
              void save('CUSTOM_ACCENT_COLOR', e.target.value);
            }}
          />
        </label>
        {accent && (
          <button
            className="btn text"
            onClick={() => {
              setAccent('');
              void save('CUSTOM_ACCENT_COLOR', '');
              toast('Custom accent cleared');
            }}
          >
            Clear accent
          </button>
        )}
      </div>
      <div className="palette-grid">
        {PALETTES.map(palette => (
          <button
            key={palette.id}
            className={`palette-card${themeId === palette.id ? ' active' : ''}`}
            onClick={() => {
              setThemeId(palette.id);
              void save('APP_THEME_ID', palette.id);
            }}
          >
            <span className="palette-dots">
              <span style={{ background: palette.light.primary }} />
              <span style={{ background: palette.light.secondaryContainer }} />
              <span style={{ background: palette.dark.primary }} />
              <span style={{ background: palette.dark.background, border: '1px solid var(--outline-variant)' }} />
            </span>
            {palette.name}
          </button>
        ))}
      </div>
      <ThemeBuilder
        toast={toast}
        themeId={themeId}
        onSelect={id => {
          setThemeId(id);
          void save('APP_THEME_ID', id);
        }}
      />
    </div>
  );
}

function NextUpdateControl({ novelId, toast }: { novelId: number; toast: Toast }) {
  const [schedule, setSchedule] = useState<{
    fetchInterval: number;
    nextUpdate: string;
  } | null>(null);

  useEffect(() => {
    void window.lnreader!.novelSchedule(novelId).then(setSchedule).catch(() => {});
  }, [novelId]);

  if (!schedule?.nextUpdate) return null;
  const days = Math.max(
    0,
    Math.round(
      (new Date(schedule.nextUpdate).setHours(0, 0, 0, 0) -
        new Date().setHours(0, 0, 0, 0)) /
        86400000,
    ),
  );
  return (
    <span className="muted">
      {' · '}
      {days === 0 ? 'Next update expected today' : `Next update in ${days} day${days === 1 ? '' : 's'}`}
      {schedule.fetchInterval < 0 ? ` (pinned ${-schedule.fetchInterval}d)` : ''}{' '}
      <select
        title="Update frequency"
        value={schedule.fetchInterval < 0 ? String(-schedule.fetchInterval) : '0'}
        onChange={async e => {
          const next = await window.lnreader!.setFetchInterval(
            novelId,
            Number(e.target.value),
          );
          setSchedule(next);
          toast(
            Number(e.target.value)
              ? `Checking every ${e.target.value} days`
              : 'Using predicted schedule',
          );
        }}
      >
        <option value="0">Predicted</option>
        {[1, 2, 3, 5, 7, 10, 14, 21, 28].map(d => (
          <option key={d} value={d}>Every {d}d</option>
        ))}
      </select>
    </span>
  );
}

function MigrateModal({
  novel,
  toast,
  onClose,
  onMigrated,
}: {
  novel: NovelRow;
  toast: Toast;
  onClose: () => void;
  onMigrated: (dest: NovelRow) => void;
}) {
  const [groups, setGroups] = useState<GlobalSearchGroup[] | null>(null);
  const [candidate, setCandidate] = useState<{
    pluginId: string;
    pluginName: string;
    path: string;
    name: string;
  } | null>(null);
  const [keepCover, setKeepCover] = useState(true);
  const [keepMetadata, setKeepMetadata] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void window
      .lnreader!.globalSearch(novel.name)
      .then(results =>
        setGroups(results.filter(g => g.plugin.id !== novel.pluginId)),
      )
      .catch(e => toast(errMsg(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [novel.id]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-wide" onClick={e => e.stopPropagation()}>
        <h3>Migrate “{novel.name}”</h3>
        {!candidate ? (
          <>
            <p className="muted">Searching your other sources for this novel…</p>
            {!groups && <p>Searching…</p>}
            {groups?.map(group => (
              <div key={group.plugin.id}>
                <h4 className="section-title">{group.plugin.name}</h4>
                {group.error && <p className="muted">{group.error}</p>}
                {!group.error && !group.novels.length && (
                  <p className="muted">No matches</p>
                )}
                <div className="list">
                  {group.novels.slice(0, 5).map(n => (
                    <div
                      key={n.path}
                      className="list-row clickable"
                      onClick={() =>
                        setCandidate({
                          pluginId: group.plugin.id,
                          pluginName: group.plugin.name,
                          path: n.path,
                          name: n.name,
                        })
                      }
                    >
                      <div className="list-main">
                        <div className="list-title">{n.name}</div>
                      </div>
                      <span className="muted">›</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </>
        ) : (
          <>
            <p>
              Move to <strong>{candidate.name}</strong> on {candidate.pluginName}?
              Categories, read state, bookmarks, and progress transfer by
              chapter number. The old source leaves your library.
            </p>
            <label className="list-row">
              <div className="list-main"><div className="list-title">Keep current cover</div></div>
              <input type="checkbox" checked={keepCover}
                onChange={e => setKeepCover(e.target.checked)} />
            </label>
            <label className="list-row">
              <div className="list-main"><div className="list-title">Keep current title/author/summary</div></div>
              <input type="checkbox" checked={keepMetadata}
                onChange={e => setKeepMetadata(e.target.checked)} />
            </label>
            <div className="toolbar">
              <button className="btn text" onClick={() => setCandidate(null)}>Back</button>
              <span style={{ flex: 1 }} />
              <button
                className="btn filled" disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const dest = await window.lnreader!.migrateNovel(
                      novel.id, candidate.pluginId, candidate.path,
                      { keepCover, keepMetadata },
                    );
                    onMigrated(dest);
                  } catch (e) {
                    toast(errMsg(e));
                    setBusy(false);
                  }
                }}
              >
                {busy ? 'Migrating…' : 'Migrate'}
              </button>
            </div>
          </>
        )}
        <div className="toolbar">
          <span style={{ flex: 1 }} />
          <button className="btn text" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

export function StatisticsScreen({
  onOpenNovel,
  toast,
}: {
  onOpenNovel: OpenNovel;
  toast: Toast;
}) {
  const [stats, setStats] = useState<Statistics | null>(null);
  useEffect(() => {
    void window.lnreader!.getStatistics().then(setStats).catch(e => toast(errMsg(e)));
  }, [toast]);
  if (!stats) return <div className="empty"><p>Loading statistics…</p></div>;
  const t = stats.totals;
  const totalMinutes = Math.floor((t.timeSpent ?? 0) / 60);
  const readingTime =
    totalMinutes < 60
      ? `${totalMinutes}m`
      : `${Math.floor(totalMinutes / 60)}h ${totalMinutes % 60}m`;
  const maxStatus = Math.max(1, ...stats.byStatus.map(s => s.count));
  const maxGenre = Math.max(1, ...stats.topGenres.map(g => g.count));
  return (
    <div>
      <div className="palette-grid">
        {[
          ['Library novels', t.libraryNovels],
          ['All novels', t.novels],
          ['Chapters', t.chapters],
          ['Read', t.readChapters],
          ['Downloaded', t.downloadedChapters],
          ['Bookmarked', t.bookmarked],
          ['Reading time', readingTime],
        ].map(([label, value]) => (
          <div key={label} className="palette-card" style={{ cursor: 'default' }}>
            <div>
              <div style={{ fontSize: 28, fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
              <div className="muted">{label}</div>
            </div>
          </div>
        ))}
      </div>
      <h3 className="section-title">By status</h3>
      {stats.byStatus.map(s => (
        <div key={s.status} className="list-row">
          <div className="list-main">
            <div className="list-title">{s.status} · {s.count}</div>
            <div className="stat-bar"><div style={{ width: `${(s.count / maxStatus) * 100}%` }} /></div>
          </div>
        </div>
      ))}
      <h3 className="section-title">Top genres</h3>
      {stats.topGenres.map(g => (
        <div key={g.genre} className="list-row">
          <div className="list-main">
            <div className="list-title">{g.genre} · {g.count}</div>
            <div className="stat-bar"><div style={{ width: `${(g.count / maxGenre) * 100}%` }} /></div>
          </div>
        </div>
      ))}
      <h3 className="section-title">By source</h3>
      <div className="list">
        {stats.byPlugin.map(p => (
          <div key={p.pluginId} className="list-row">
            <div className="list-main">
              <div className="list-title">{p.pluginId}</div>
              <div className="list-sub">{p.novels} novels · {p.chapters} chapters</div>
            </div>
          </div>
        ))}
      </div>
      <h3 className="section-title">Most read</h3>
      <div className="list">
        {stats.topNovels.map(n => (
          <div key={n.id} className="list-row clickable"
            onClick={() => onOpenNovel(n.pluginId, n.path)}>
            <div className="list-main">
              <div className="list-title">{n.name}</div>
              <div className="list-sub">
                {n.read}/{n.total} read · {n.downloaded} downloaded
              </div>
              <div className="stat-bar">
                <div style={{ width: `${n.total ? (n.read / n.total) * 100 : 0}%` }} />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DiscoverScreen({
  onSearchTitle,
  toast,
}: {
  onSearchTitle: (title: string) => void;
  toast: Toast;
}) {
  const [source, setSource] = useState<'anilist' | 'mal'>('anilist');
  const [items, setItems] = useState<DiscoverItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const load = useCallback(() => {
    setItems(null);
    setError(null);
    void window.lnreader!.discoverTop(source).then(setItems)
      .catch(e => setError(errMsg(e)));
  }, [source]);
  useEffect(() => {
    load();
  }, [load]);
  const visible = (items ?? []).filter(i =>
    i.title.toLowerCase().includes(filter.toLowerCase()),
  );
  return (
    <div>
      <div className="toolbar">
        <div className="segmented">
          <button className={source === 'anilist' ? 'active' : ''}
            onClick={() => setSource('anilist')}>AniList top</button>
          <button className={source === 'mal' ? 'active' : ''}
            onClick={() => setSource('mal')}>MyAnimeList top</button>
        </div>
        <input className="search-input" placeholder="Filter"
          value={filter} onChange={e => setFilter(e.target.value)} />
      </div>
      {!items && !error && <p className="muted">Loading…</p>}
      {error && (
        <div className="empty">
          <div className="empty-face">(・_・)</div>
          <p>{error}</p>
          <button className="btn filled" onClick={() => load()}>Retry</button>
        </div>
      )}
      <div className="list">
        {visible.map(item => (
          <div key={item.rank} className="list-row clickable"
            onClick={() => onSearchTitle(item.title)}
            title="Search your sources for this title">
            <span className="muted" style={{ width: 32 }}>#{item.rank}</span>
            {item.cover && (
              <img src={item.cover} alt="" referrerPolicy="no-referrer"
                style={{ width: 40, height: 56, objectFit: 'cover', borderRadius: 6 }} />
            )}
            <div className="list-main">
              <div className="list-title">{item.title}</div>
              <div className="list-sub">
                {item.score ? `Score ${item.score}` : ''}
              </div>
            </div>
            <button className="btn text"
              onClick={e => {
                e.stopPropagation();
                void window.lnreader!.openExternal(item.url);
              }}>
              Open site
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

const COLOR_FIELDS: [keyof CustomTheme['colors'], string][] = [
  ['primary', 'Primary'],
  ['background', 'Background'],
  ['surface', 'Surface / cards'],
  ['onSurface', 'Text'],
  ['secondaryContainer', 'Secondary container'],
  ['error', 'Error'],
];

function ThemeBuilder({
  toast,
  themeId,
  onSelect,
}: {
  toast: Toast;
  themeId: number;
  onSelect: (id: number) => void;
}) {
  const [customThemes, setCustomThemes] = useState<CustomTheme[]>([]);
  const [editing, setEditing] = useState<CustomTheme | null>(null);
  const [importText, setImportText] = useState('');

  const load = useCallback(async () => {
    setCustomThemes(
      (await window.lnreader!.getSetting('CUSTOM_THEMES', [])) as CustomTheme[],
    );
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const persist = async (themes: CustomTheme[]) => {
    setCustomThemes(themes);
    await window.lnreader!.setSetting('CUSTOM_THEMES', themes);
    window.dispatchEvent(new Event('lnr-theme-changed'));
  };

  const startNew = (isDark: boolean) =>
    setEditing({
      id: 1000 + Date.now() % 100000,
      name: 'My theme',
      isDark,
      colors: isDark
        ? {
            primary: '#8ab4f8', background: '#14161c', surface: '#1d2029',
            onSurface: '#e8eaf2', secondaryContainer: '#2c3140', error: '#ffb4ab',
          }
        : {
            primary: '#3b5bdb', background: '#f7f8fc', surface: '#ffffff',
            onSurface: '#1a1c24', secondaryContainer: '#dbe4ff', error: '#ba1a1a',
          },
    });

  const randomize = () => {
    if (!editing) return;
    const hue = Math.floor(Math.random() * 360);
    const hsl = (h: number, s: number, l: number) => {
      const c = document.createElement('canvas').getContext('2d')!;
      c.fillStyle = `hsl(${h}, ${s}%, ${l}%)`;
      return c.fillStyle;
    };
    setEditing({
      ...editing,
      colors: editing.isDark
        ? {
            primary: hsl(hue, 85, 72), background: hsl(hue, 28, 9),
            surface: hsl(hue, 24, 14), onSurface: hsl(hue, 30, 92),
            secondaryContainer: hsl((hue + 40) % 360, 35, 24), error: '#ffb4ab',
          }
        : {
            primary: hsl(hue, 70, 45), background: hsl(hue, 45, 97),
            surface: '#ffffff', onSurface: hsl(hue, 25, 13),
            secondaryContainer: hsl((hue + 40) % 360, 70, 88), error: '#ba1a1a',
          },
    });
  };

  return (
    <div>
      <h4 className="section-title">Your custom themes</h4>
      <div className="palette-grid">
        {customThemes.map(theme => (
          <div
            key={theme.id}
            className={`palette-card${themeId === theme.id ? ' active' : ''}`}
            style={{ cursor: 'pointer' }}
            onClick={() => onSelect(theme.id)}
          >
            <span className="palette-dots">
              <span style={{ background: theme.colors.primary }} />
              <span style={{ background: theme.colors.secondaryContainer }} />
              <span style={{ background: theme.colors.background, border: '1px solid var(--outline-variant)' }} />
              <span style={{ background: theme.colors.surface, border: '1px solid var(--outline-variant)' }} />
            </span>
            <span style={{ flex: 1 }}>{theme.name}</span>
            <button className="btn text" onClick={e => { e.stopPropagation(); setEditing(theme); }}>
              Edit
            </button>
            <button
              className="btn text"
              onClick={async e => {
                e.stopPropagation();
                await persist(customThemes.filter(t => t.id !== theme.id));
                toast('Theme deleted');
              }}
            >
              Delete
            </button>
          </div>
        ))}
      </div>
      <div className="toolbar">
        <button className="btn filled" onClick={() => startNew(true)}>+ New dark theme</button>
        <button className="btn tonal" onClick={() => startNew(false)}>+ New light theme</button>
      </div>

      {editing && (
        <div className="theme-builder">
          <div className="toolbar" style={{ paddingTop: 0 }}>
            <input
              className="search-input" value={editing.name}
              onChange={e => setEditing({ ...editing, name: e.target.value })}
              placeholder="Theme name"
            />
            <label>
              <input
                type="checkbox" checked={editing.isDark}
                onChange={e => setEditing({ ...editing, isDark: e.target.checked })}
              />{' '}
              Dark theme
            </label>
            <button className="btn tonal" onClick={randomize}><Icon name="shuffle" size={16} /> Randomize</button>
          </div>
          <div className="theme-color-grid">
            {COLOR_FIELDS.map(([key, label]) => (
              <label key={key} className="theme-color-field">
                {label}
                <input
                  type="color" value={editing.colors[key]}
                  onChange={e =>
                    setEditing({
                      ...editing,
                      colors: { ...editing.colors, [key]: e.target.value },
                    })
                  }
                />
                <span className="muted">{editing.colors[key]}</span>
              </label>
            ))}
          </div>
          <div
            className="theme-preview"
            style={{ background: editing.colors.background, color: editing.colors.onSurface }}
          >
            <strong style={{ fontSize: 18 }}>{editing.name || 'Preview'}</strong>
            <p style={{ margin: '6px 0 0', opacity: 0.8 }}>
              The quick brown fox jumps over the lazy dog.
            </p>
            <div className="preview-bar">
              <span style={{
                background: editing.colors.primary, color: editing.colors.background,
                padding: '8px 16px', borderRadius: 10, fontWeight: 500,
              }}>
                Primary button
              </span>
              <span style={{
                background: editing.colors.secondaryContainer, color: editing.colors.onSurface,
                padding: '8px 16px', borderRadius: 10,
              }}>
                Tonal
              </span>
              <span style={{
                background: editing.colors.surface, color: editing.colors.onSurface,
                padding: '8px 18px', borderRadius: 14,
              }}>
                Card surface
              </span>
              <span style={{ color: editing.colors.error, padding: '8px 4px' }}>Error</span>
            </div>
          </div>
          <div className="toolbar">
            <button
              className="btn filled"
              onClick={async () => {
                const exists = customThemes.some(t => t.id === editing.id);
                await persist(
                  exists
                    ? customThemes.map(t => (t.id === editing.id ? editing : t))
                    : [...customThemes, editing],
                );
                onSelect(editing.id);
                setEditing(null);
                toast(`Theme “${editing.name}” saved and applied`);
              }}
            >
              Save & apply
            </button>
            <button className="btn text" onClick={() => setEditing(null)}>Cancel</button>
            <button
              className="btn tonal"
              onClick={async () => {
                await navigator.clipboard.writeText(JSON.stringify(editing));
                toast('Theme JSON copied — share it');
              }}
            >
              Copy theme JSON
            </button>
          </div>
        </div>
      )}

      <div className="toolbar">
        <input
          className="search-input" style={{ flex: 1 }}
          placeholder="Paste theme JSON to import"
          value={importText} onChange={e => setImportText(e.target.value)}
        />
        <button
          className="btn tonal"
          onClick={async () => {
            try {
              const parsed = JSON.parse(importText) as CustomTheme;
              if (!parsed.name || !parsed.colors?.primary) throw new Error('bad');
              const theme = { ...parsed, id: 1000 + Date.now() % 100000 };
              await persist([...customThemes, theme]);
              onSelect(theme.id);
              setImportText('');
              toast(`Imported theme “${theme.name}”`);
            } catch {
              toast('That theme JSON is not valid');
            }
          }}
        >
          Import theme
        </button>
      </div>
    </div>
  );
}

function PluginSettingsModal({
  plugin,
  toast,
  onClose,
}: {
  plugin: PluginItem;
  toast: Toast;
  onClose: () => void;
}) {
  const [fields, setFields] = useState<PluginSettingField[] | null>(null);
  useEffect(() => {
    void window.lnreader!.pluginSettings(plugin.id).then(setFields)
      .catch(e => toast(errMsg(e)));
  }, [plugin.id, toast]);

  const save = async (key: string, value: unknown) => {
    setFields(prev =>
      prev?.map(f => (f.key === key ? { ...f, value } : f)) ?? prev,
    );
    await window.lnreader!.setPluginSetting(plugin.id, key, value);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-wide" onClick={e => e.stopPropagation()}>
        <h3>{plugin.name} settings</h3>
        {!fields && <p className="muted">Loading…</p>}
        {fields?.length === 0 && <p className="muted">This source has no settings.</p>}
        {fields?.map(field => (
          <div key={field.key} className="list-row plugin-setting-row">
            <div className="list-main">
              <div className="list-title">{field.label}</div>
            </div>
            {field.type === 'Switch' ? (
              <input
                type="checkbox" checked={field.value === true}
                onChange={e => void save(field.key, e.target.checked)}
              />
            ) : field.type === 'Select' ? (
              <select
                value={String(field.value ?? '')}
                onChange={e => void save(field.key, e.target.value)}
              >
                {field.options.map(o => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            ) : field.type === 'CheckboxGroup' ? (
              <div className="chips wrap">
                {field.options.map(o => {
                  const selected = Array.isArray(field.value) && field.value.includes(o.value);
                  return (
                    <button
                      key={o.value}
                      className={`chip${selected ? ' active' : ''}`}
                      onClick={() => {
                        const current = Array.isArray(field.value) ? field.value as string[] : [];
                        void save(
                          field.key,
                          selected
                            ? current.filter(v => v !== o.value)
                            : [...current, o.value],
                        );
                      }}
                    >
                      {o.label}
                    </button>
                  );
                })}
              </div>
            ) : (
              <input
                className="search-input" defaultValue={String(field.value ?? '')}
                onBlur={e => void save(field.key, e.target.value)}
              />
            )}
          </div>
        ))}
        <div className="toolbar">
          <span style={{ flex: 1 }} />
          <button className="btn filled" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}


function RepositoriesSettingsSection({ toast }: { toast: Toast }) {
  const [state, setState] = useState<BrowseState | null>(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setState(await window.lnreader!.browseState());
  }, []);
  useEffect(() => {
    void load().catch(e => toast(String(e)));
  }, [load, toast]);

  const act = async (fn: () => Promise<BrowseState>, done: string) => {
    setBusy(true);
    try {
      setState(await fn());
      toast(done);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <h3 className="section-title">Repositories</h3>
      <p className="muted">
        Plugin repositories provide the sources in Browse. Plugins are
        programs that run inside ReaderW — only add repositories you trust.
      </p>
      <div className="list">
        {(state?.repositories ?? []).map(repo => (
          <div key={repo.id} className="list-row">
            <div className="list-main">
              <div className="list-title" style={{ wordBreak: 'break-all' }}>
                {repo.url}
              </div>
              <div className="list-sub">
                {repo.enabled ? 'Enabled' : 'Disabled'}
                {state?.failedRepositories?.includes(repo.url)
                  ? ' · failed to load last time'
                  : ''}
              </div>
            </div>
            <button
              className="btn tonal"
              disabled={busy}
              onClick={() =>
                void act(
                  () => window.lnreader!.setRepositoryEnabled(repo.id, !repo.enabled),
                  repo.enabled ? 'Repository disabled' : 'Repository enabled',
                )
              }
            >
              {repo.enabled ? 'Disable' : 'Enable'}
            </button>
            <button
              className="btn tonal"
              onClick={() => {
                void navigator.clipboard.writeText(repo.url);
                toast('Repository URL copied');
              }}
            >
              Copy
            </button>
            <button
              className="btn tonal"
              disabled={busy}
              onClick={() => {
                if (confirm('Remove this repository? Installed plugins stay.')) {
                  void act(
                    () => window.lnreader!.removeRepository(repo.id),
                    'Repository removed',
                  );
                }
              }}
            >
              Remove
            </button>
          </div>
        ))}
        {state && state.repositories.length === 0 && (
          <p className="muted">No repositories yet. Add the official one below.</p>
        )}
      </div>
      <div className="toolbar" style={{ marginTop: 14 }}>
        <input
          type="text"
          placeholder="https://…/plugins.min.json"
          value={url}
          onChange={e => setUrl(e.target.value)}
          style={{ flex: 1, minWidth: 260 }}
        />
        <button
          className="btn filled"
          disabled={busy || !url.trim()}
          onClick={() =>
            void act(async () => {
              const next = await window.lnreader!.addRepository(url.trim());
              setUrl('');
              return next;
            }, 'Repository added')
          }
        >
          Add repository
        </button>
        {state && (
          <button
            className="btn tonal"
            disabled={busy}
            onClick={() =>
              void act(
                () => window.lnreader!.addRepository(state.officialRepositoryUrl),
                'Official repository added',
              )
            }
          >
            Add official
          </button>
        )}
      </div>
    </div>
  );
}

function AdvancedSettingsSection({
  toast,
  run,
}: {
  toast: Toast;
  run: (fn: () => Promise<string | null>) => Promise<void>;
}) {
  const [appSettings, setAppSettings] = useState<Record<string, unknown>>({});
  const [userAgent, setUserAgent] = useState('');
  useEffect(() => {
    void window.lnreader!.getSetting('APP_SETTINGS', {})
      .then(v => setAppSettings((v as Record<string, unknown>) ?? {}));
    void window.lnreader!.getSetting('USER_AGENT', '').then(v => setUserAgent(String(v ?? '')));
  }, []);

  const row = (
    title: string,
    sub: string,
    button: string,
    action: () => Promise<string | null>,
    confirmText?: string,
  ) => (
    <div className="list-row">
      <div className="list-main">
        <div className="list-title">{title}</div>
        <div className="list-sub">{sub}</div>
      </div>
      <button
        className="btn tonal"
        onClick={() => {
          if (confirmText && !confirm(confirmText)) return;
          void run(action);
        }}
      >
        {button}
      </button>
    </div>
  );

  return (
    <div>
      <h3 className="section-title">Advanced</h3>
      <h4 className="section-title">Data management</h4>
      <div className="list">
        {row(
          'Clear cached novels',
          'Read and downloaded chapters and progress of non-library novels will be lost.',
          'Clear',
          async () => `Cleared ${await window.lnreader!.clearCachedNovels()} cached novels`,
          'Clear cached novels? Read and downloaded chapters and progress of non-library novels will be lost.',
        )}
        {row(
          'Clear updates tab',
          'Remove all entries from the Updates tab.',
          'Clear',
          async () => {
            await window.lnreader!.clearUpdates();
            return 'Updates cleared';
          },
          'Clear the Updates tab?',
        )}
        {row(
          'Delete read chapters',
          'Delete downloaded content of all chapters marked as read.',
          'Delete',
          async () =>
            `Deleted downloads of ${await window.lnreader!.deleteReadChapters()} read chapters`,
          'All chapters marked as read will have their downloads deleted.',
        )}
        {row(
          'Clear covers cache',
          'Clear cached cover images. They will be downloaded again when shown.',
          'Clear',
          async () => {
            await window.lnreader!.clearCovers();
            return 'Cover cache cleared';
          },
        )}
      </div>
      <h4 className="section-title">Networking</h4>
      <div className="list">
        {row(
          'Clear cookies',
          'Sources may ask for a site check or login again.',
          'Clear',
          async () => {
            await window.lnreader!.clearCookies();
            return 'Cookies cleared';
          },
          'Clear all cookies?',
        )}
        <div className="list-row">
          <div className="list-main">
            <div className="list-title">Show site checks</div>
            <div className="list-sub">
              When a source hits a human check (like Cloudflare), open the check
              page for you, then continue.
            </div>
          </div>
          <input
            type="checkbox"
            checked={appSettings.siteCheckPrompt !== false}
            onChange={async e => {
              const next = { ...appSettings, siteCheckPrompt: e.target.checked };
              setAppSettings(next);
              await window.lnreader!.setSetting('APP_SETTINGS', next);
            }}
          />
        </div>
        <div className="list-row">
          <div className="list-main">
            <div className="list-title">User agent</div>
            <div className="list-sub">
              Used for plugin/source requests. Empty = default. Restart to apply.
            </div>
          </div>
          <input
            className="search-input" style={{ width: 280 }}
            placeholder="Default"
            value={userAgent}
            onChange={e => setUserAgent(e.target.value)}
            onBlur={() =>
              void window.lnreader!.setSetting('USER_AGENT', userAgent.trim())
                .then(() => toast('User agent saved — restart to apply'))
            }
          />
        </div>
      </div>
      <h4 className="section-title">Diagnostics</h4>
      <div className="list">
        {row(
          'Save diagnostic report',
          'App version, plugins, and debug log — for bug reports.',
          'Save…',
          async () => {
            const saved = await window.lnreader!.saveDiagnostics();
            return saved ? `Saved: ${saved}` : null;
          },
        )}
        {row(
          'Open data folder',
          'Library database, downloads, plugins, and backups live here.',
          'Open',
          async () => {
            await window.lnreader!.openDataFolder();
            return null;
          },
        )}
      </div>
    </div>
  );
}

function EditInfoModal({
  novel,
  toast,
  onClose,
  onSaved,
}: {
  novel: NovelRow;
  toast: Toast;
  onClose: () => void;
  onSaved: (patch: Record<string, string>) => void;
}) {
  const [form, setForm] = useState({
    name: novel.name ?? '',
    author: novel.author ?? '',
    summary: novel.summary ?? '',
    status: novel.status ?? '',
    genres: novel.genres ?? '',
  });
  const field = (label: string, key: keyof typeof form, area = false) => (
    <label className="setting-row" style={{ alignItems: 'flex-start' }}>
      <span>{label}</span>
      {area ? (
        <textarea
          className="search-input" rows={5} style={{ width: 380 }}
          value={form[key]}
          onChange={e => setForm({ ...form, [key]: e.target.value })}
        />
      ) : (
        <input
          className="search-input" style={{ width: 380 }}
          value={form[key]}
          onChange={e => setForm({ ...form, [key]: e.target.value })}
        />
      )}
    </label>
  );
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-wide" onClick={e => e.stopPropagation()}>
        <h3>Edit info</h3>
        {field('Title', 'name')}
        {field('Author', 'author')}
        {field('Status', 'status')}
        {field('Genres (comma separated)', 'genres')}
        {field('Summary', 'summary', true)}
        <div className="toolbar">
          <span style={{ flex: 1 }} />
          <button className="btn text" onClick={onClose}>Cancel</button>
          <button
            className="btn filled"
            onClick={async () => {
              await window.lnreader!.updateNovelInfo(novel.id, form);
              toast('Novel info updated');
              onSaved(form);
            }}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
