import { useCallback, useEffect, useRef, useState } from 'react';
import { applyTheme, CustomTheme, PALETTES, themeFromAccent, themeFromCustom } from './theme';
import {
  BrowseScreen,
  DiscoverScreen,
  DownloadsScreen,
  GlobalSearchScreen,
  HistoryScreen,
  LibraryScreen,
  NovelScreen,
  SettingsScreen,
  SourceScreen,
  StatisticsScreen,
  UpdatesScreen,
} from './screens';
import { ReaderScreen } from './reader';
import { Icon, IconName } from './icons';

/**
 * App shell — Android bottom tabs (Library / Updates / History / Browse /
 * More) become a desktop navigation rail. See
 * understanding/ui/navigation.md.
 */
type Tab = 'library' | 'updates' | 'history' | 'browse' | 'more';

type Route =
  | { name: 'tab'; tab: Tab }
  | { name: 'source'; plugin: PluginItem; latest?: boolean }
  | { name: 'novel'; pluginId: string; path: string }
  | { name: 'globalSearch'; term?: string }
  | { name: 'discover' }
  | { name: 'statistics' }
  | { name: 'reader'; chapterId: number };

const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'library', label: 'Library', icon: 'library' },
  { id: 'updates', label: 'Updates', icon: 'updates' },
  { id: 'history', label: 'History', icon: 'history' },
  { id: 'browse', label: 'Browse', icon: 'browse' },
  { id: 'more', label: 'More', icon: 'more' },
];

const EMPTY_MESSAGES: Partial<Record<Tab, { title: string; body: string }>> = {
  library: {
    title: 'Your library is empty',
    body: 'Browse sources and add novels to your library.',
  },
  updates: {
    title: 'No updates yet',
    body: 'New chapters for library novels will appear here.',
  },
  history: {
    title: 'Nothing read yet',
    body: 'Chapters you open will appear here so you can resume quickly.',
  },
  more: {
    title: 'More',
    body: 'Settings, backup, statistics and about live here.',
  },
};

export default function App() {
  const [route, setRoute] = useState<Route>({ name: 'tab', tab: 'library' });
  const [novels, setNovels] = useState<NovelRow[]>([]);
  const [categories, setCategories] = useState<{ id: number; name: string }[]>([]);
  const [dark, setDark] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const history = useRef<Route[]>([]);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), 3500);
  }, []);

  const navigate = useCallback(
    (next: Route) => {
      history.current.push(route);
      setRoute(next);
    },
    [route],
  );

  const goBack = useCallback(() => {
    const prev = history.current.pop();
    setRoute(prev ?? { name: 'tab', tab: 'browse' });
  }, []);

  const goTab = (tab: Tab) => {
    history.current = [];
    setRoute({ name: 'tab', tab });
  };

  const applyAppearance = useCallback(async () => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const [mode, themeId, amoled, accent, customThemes] = await Promise.all([
      window.lnreader?.getSetting('THEME_MODE', 'system'),
      window.lnreader?.getSetting('APP_THEME_ID', 100),
      window.lnreader?.getSetting('AMOLED_BLACK', false),
      window.lnreader?.getSetting('CUSTOM_ACCENT_COLOR', ''),
      window.lnreader?.getSetting('CUSTOM_THEMES', []),
    ]);
    const isDark = mode === 'dark' ? true : mode === 'light' ? false : mq.matches;
    setDark(isDark);
    const custom = (customThemes as CustomTheme[]).find(t => t.id === themeId);
    if (custom) {
      setDark(custom.isDark);
      applyTheme(themeFromCustom(custom), amoled === true);
      return;
    }
    const palette = PALETTES.find(p => p.id === themeId) ?? PALETTES[0];
    const accentTheme =
      typeof accent === 'string' && accent && palette.id !== 109
        ? themeFromAccent(accent, isDark)
        : null;
    applyTheme(
      accentTheme ?? (isDark ? palette.dark : palette.light),
      amoled === true,
    );
  }, []);

  useEffect(() => {
    void applyAppearance();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => void applyAppearance();
    mq.addEventListener('change', onChange);
    window.addEventListener('lnr-theme-changed', onChange);
    return () => {
      mq.removeEventListener('change', onChange);
      window.removeEventListener('lnr-theme-changed', onChange);
    };
  }, [applyAppearance]);

  const refreshLibrary = useCallback(() => {
    window.lnreader?.getLibraryNovels().then(setNovels).catch(() => setNovels([]));
    window.lnreader?.getCategories().then(setCategories).catch(() => setCategories([]));
  }, []);

  useEffect(() => {
    if (route.name === 'tab' && route.tab === 'library') refreshLibrary();
  }, [route, refreshLibrary]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        navigate({ name: 'globalSearch' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);

  const toggleTheme = async () => {
    await window.lnreader?.setSetting('THEME_MODE', dark ? 'light' : 'dark');
    void applyAppearance();
  };

  const activeTab: Tab =
    route.name === 'tab' ? route.tab : route.name === 'novel' || route.name === 'reader' ? 'library' : route.name === 'statistics' ? 'more' : 'browse';

  const openNovel = (pluginId: string, path: string) =>
    navigate({ name: 'novel', pluginId, path });

  return (
    <div className="app">
      <nav className="rail" aria-label="Main">
        <div className="rail-logo" title="ReaderW">RW</div>
        {TABS.map(t => (
          <button
            key={t.id}
            className={`rail-item${activeTab === t.id ? ' active' : ''}`}
            onClick={() => goTab(t.id)}
          >
            <span className="rail-icon"><Icon name={t.icon} size={20} /></span>
            <span className="rail-label">{t.label}</span>
          </button>
        ))}
        <div className="rail-spacer" />
        <button className="rail-item" onClick={toggleTheme} title="Toggle theme">
          <span className="rail-icon"><Icon name={dark ? 'sun' : 'moon'} size={20} /></span>
          <span className="rail-label">{dark ? 'Light' : 'Dark'}</span>
        </button>
      </nav>

      {route.name !== 'reader' && (
      <main className="content">
        {route.name === 'tab' && route.tab === 'updates' && (
          <>
            <header className="appbar"><h1>Updates</h1></header>
            <UpdatesScreen
              toast={toast}
              onOpenChapter={chapterId => navigate({ name: 'reader', chapterId })}
            />
          </>
        )}
        {route.name === 'tab' && route.tab === 'history' && (
          <>
            <header className="appbar"><h1>History</h1></header>
            <HistoryScreen
              onOpenChapter={chapterId => navigate({ name: 'reader', chapterId })}
              onOpenNovel={openNovel}
              toast={toast}
            />
          </>
        )}
        {route.name === 'tab' && route.tab === 'more' && (
          <>
            <header className="appbar"><h1>More</h1></header>
            <div className="toolbar">
              <button className="btn tonal" onClick={() => navigate({ name: 'statistics' })}>
                Statistics
              </button>
              <button className="btn tonal" onClick={() => navigate({ name: 'discover' })}>
                Discover
              </button>
            </div>
            <SettingsScreen toast={toast} />
          </>
        )}
        {route.name === 'tab' && route.tab === 'library' && (
          <>
            <header className="appbar"><h1>Library</h1></header>
            <LibraryScreen
              onOpenNovel={openNovel}
              onBrowse={() => goTab('browse')}
              toast={toast}
            />
          </>
        )}

        {route.name === 'tab' && route.tab === 'browse' && (
          <>
            <header className="appbar"><h1>Browse</h1></header>
            <BrowseScreen
              toast={toast}
              onGlobalSearch={() => navigate({ name: 'globalSearch' })}
              onOpenSource={(plugin, latest) => navigate({ name: 'source', plugin, latest })}
            />
          </>
        )}

        {route.name === 'source' && (
          <SourceScreen
            plugin={route.plugin}
            initialLatest={route.latest}
            onBack={goBack}
            onOpenNovel={openNovel}
            toast={toast}
          />
        )}

        {route.name === 'globalSearch' && (
          <GlobalSearchScreen onBack={goBack} onOpenNovel={openNovel} toast={toast} initialTerm={route.term} />
        )}

        {route.name === 'discover' && (
          <>
            <header className="appbar"><h1>Discover</h1></header>
            <DiscoverScreen
              toast={toast}
              onSearchTitle={title => navigate({ name: 'globalSearch', term: title })}
            />
          </>
        )}
        {route.name === 'statistics' && (
          <>
            <header className="appbar"><h1>Statistics</h1></header>
            <StatisticsScreen onOpenNovel={openNovel} toast={toast} />
          </>
        )}
        {route.name === 'novel' && (
          <NovelScreen
            pluginId={route.pluginId}
            novelPath={route.path}
            onBack={goBack}
            onOpenNovel={openNovel}
            onOpenChapter={chapterId => navigate({ name: 'reader', chapterId })}
            toast={toast}
          />
        )}
      </main>
      )}

        {route.name === 'reader' && (
          <ReaderScreen
            chapterId={route.chapterId}
            onBack={goBack}
            onOpenChapter={chapterId => setRoute({ name: 'reader', chapterId })}
            toast={toast}
          />
        )}
      {toastMsg && <div className="toast">{toastMsg}</div>}
    </div>
  );
}
