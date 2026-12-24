import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from './icons';

/**
 * Reader screen — scroll mode with Android reader settings contract
 * (CHAPTER_READER_SETTINGS / CHAPTER_GENERAL_SETTINGS), integer
 * progress %, >=97% marks read, in-chapter search, TTS via Windows
 * voices. See understanding/plugins-reader/reader-engine.md and
 * reader-settings-custom-css-js.md.
 */

type Toast = (msg: string) => void;

interface CodeSnippet {
  name: string;
  code: string;
  lang?: string;
  active: boolean;
}

interface ReaderSettings {
  theme: string;
  textColor: string;
  textSize: number;
  textAlign: string;
  padding: number;
  fontFamily: string;
  lineHeight: number;
  maxWidth: number; // desktop addition
  codeSnippetsCSS: CodeSnippet[];
  codeSnippetsJS: CodeSnippet[];
  removeText: string[];
  replaceText: Record<string, string>;
  customCSS: string;
  customJS: string;
  tts: { rate: number; pitch: number; voice: string; autoPageAdvance: boolean };
}

interface GeneralSettings {
  keepScreenOn: boolean;
  showScrollPercentage: boolean;
  autoScroll: boolean;
  autoScrollInterval: number;
  TTSEnable: boolean;
  pageReader: boolean;
  pageReaderDisableAnimation: boolean;
  infiniteScroll: boolean;
  bionicReading: boolean;
  removeExtraParagraphSpacing: boolean;
  showBatteryAndTime: boolean;
  verticalSeekbar: boolean;
}

const DEFAULT_READER: ReaderSettings = {
  theme: '#292832',
  textColor: '#CCCCCC',
  textSize: 18,
  textAlign: 'left',
  padding: 16,
  fontFamily: '',
  lineHeight: 1.5,
  maxWidth: 820,
  codeSnippetsCSS: [],
  codeSnippetsJS: [],
  removeText: [],
  replaceText: {},
  customCSS: '',
  customJS: '',
  tts: { rate: 1, pitch: 1, voice: '', autoPageAdvance: false },
};

const DEFAULT_GENERAL: GeneralSettings = {
  keepScreenOn: true,
  showScrollPercentage: true,
  autoScroll: false,
  autoScrollInterval: 10,
  TTSEnable: true,
  pageReader: false,
  pageReaderDisableAnimation: false,
  infiniteScroll: false,
  bionicReading: false,
  removeExtraParagraphSpacing: false,
  showBatteryAndTime: true,
  verticalSeekbar: false,
};

const PRESET_THEMES = [
  { name: 'Light', theme: '#F5F5F5', textColor: '#111111' },
  { name: 'White', theme: '#FFFFFF', textColor: '#000000' },
  { name: 'Sepia', theme: '#F7DFC6', textColor: '#593100' },
  { name: 'Mint', theme: '#D8E8D0', textColor: '#1B2A1B' },
  { name: 'Dark', theme: '#292832', textColor: '#CCCCCC' },
  { name: 'Black', theme: '#000000', textColor: '#FFFFFFB3' },
];

// Bundled reader fonts, same set as Android (assets/reader/fonts).
const FONTS = [
  { name: 'Original', value: '' },
  { name: 'Lora', value: "'Lora', serif" },
  { name: 'Nunito', value: "'Nunito', sans-serif" },
  { name: 'Noto Sans', value: "'Noto Sans', sans-serif" },
  { name: 'Open Sans', value: "'Open Sans', sans-serif" },
  { name: 'Arbutus Slab', value: "'Arbutus Slab', serif" },
  { name: 'Domine', value: "'Domine', serif" },
  { name: 'Lato', value: "'Lato', sans-serif" },
  { name: 'PT Serif', value: "'PT Serif', serif" },
  { name: 'OpenDyslexic', value: "'OpenDyslexic3', sans-serif" },
  { name: 'Georgia', value: 'Georgia, serif' },
  { name: 'Segoe UI', value: "'Segoe UI', sans-serif" },
];

export function ReaderScreen({
  chapterId,
  onBack,
  onOpenChapter,
  toast,
}: {
  chapterId: number;
  onBack: () => void;
  onOpenChapter: (chapterId: number) => void;
  toast: Toast;
}) {
  const [data, setData] = useState<ReaderChapter | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [imageModal, setImageModal] = useState<string | null>(null);
  const [clock, setClock] = useState('');
  const [battery, setBattery] = useState<number | null>(null);
  const chromeTimer = useRef<number | undefined>(undefined);
  const [reader, setReader] = useState<ReaderSettings>(DEFAULT_READER);
  const [general, setGeneral] = useState<GeneralSettings>(DEFAULT_GENERAL);
  const [panel, setPanel] = useState<'none' | 'settings' | 'chapters' | 'search'>('none');
  const [chapters, setChapters] = useState<ChapterRow[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [searchInfo, setSearchInfo] = useState<{ current: number; total: number }>({
    current: 0,
    total: 0,
  });
  const [ttsState, setTtsState] = useState<'stopped' | 'playing' | 'paused'>('stopped');
  const [page, setPage] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const pageRef = useRef(0);
  pageRef.current = page;
  const totalPagesRef = useRef(1);
  totalPagesRef.current = totalPages;
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [segments, setSegments] = useState<ReaderChapter[]>([]);
  const loadingSegment = useRef(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restoredFor = useRef<number | null>(null);
  const ttsQueue = useRef<{ elements: HTMLElement[]; index: number }>({ elements: [], index: 0 });
  const readerRef = useRef(reader);
  readerRef.current = reader;

  // Load settings once.
  useEffect(() => {
    void (async () => {
      const r = (await window.lnreader?.getSetting('CHAPTER_READER_SETTINGS', null)) as
        | Partial<ReaderSettings>
        | null;
      if (r) setReader({ ...DEFAULT_READER, ...r, tts: { ...DEFAULT_READER.tts, ...r.tts } });
      const g = (await window.lnreader?.getSetting('CHAPTER_GENERAL_SETTINGS', null)) as
        | Partial<GeneralSettings>
        | null;
      if (g) setGeneral({ ...DEFAULT_GENERAL, ...g });
    })();
  }, []);

  const updateReader = (patch: Partial<ReaderSettings>) => {
    setReader(prev => {
      const next = { ...prev, ...patch };
      void window.lnreader?.setSetting('CHAPTER_READER_SETTINGS', next);
      return next;
    });
  };
  const updateGeneral = (patch: Partial<GeneralSettings>) => {
    setGeneral(prev => {
      const next = { ...prev, ...patch };
      void window.lnreader?.setSetting('CHAPTER_GENERAL_SETTINGS', next);
      return next;
    });
  };

  // Keep screen awake while reading (Android keepScreenOn).
  useEffect(() => {
    void window.lnreader?.setKeepAwake(general.keepScreenOn);
    return () => void window.lnreader?.setKeepAwake(false);
  }, [general.keepScreenOn]);

  // Voices.
  useEffect(() => {
    const load = () => setVoices(window.speechSynthesis?.getVoices() ?? []);
    load();
    window.speechSynthesis?.addEventListener('voiceschanged', load);
    return () => window.speechSynthesis?.removeEventListener('voiceschanged', load);
  }, []);

  const stopTts = useCallback(() => {
    window.speechSynthesis?.cancel();
    ttsQueue.current.elements.forEach(el => el.classList.remove('tts-active'));
    setTtsState('stopped');
  }, []);

  // Load chapter.
  const load = useCallback(async () => {
    setError(null);
    setData(null);
    setSegments([]);
    restoredFor.current = null;
    try {
      const result = await window.lnreader!.loadChapter(chapterId);
      setData(result);
      setProgress(result.chapter.progress ?? 0);
      void window.lnreader!.readerChapters(result.novel.id).then(setChapters);
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e));
    }
  }, [chapterId]);

  useEffect(() => {
    stopTts();
    void load();
  }, [load, stopTts]);

  // Custom CSS is injected via <style> in render; custom JS runs here
  // with the Android contract: mutate `html` and/or `lnTarget`, with
  // `chapterName` / `lnChapter` available. Plugin JS runs first.
  const customJsRanFor = useRef<string>('');
  useEffect(() => {
    if (!data) return;
    const userJs = [
      ...(reader.codeSnippetsJS ?? []).filter(sn => sn.active),
      ...(reader.customJS
        ? [{ name: 'Custom JS', code: reader.customJS, active: true }]
        : []),
    ];
    const key = `${data.chapter.id}:${userJs.map(sn => sn.code).join('|')}:${data.pluginCustomJS ?? ''}`;
    if (customJsRanFor.current === key) return;
    const target = contentRef.current;
    if (!target) return;
    customJsRanFor.current = key;
    const run = (name: string, code: string) => {
      try {
        const fn = new Function(
          'lnTarget',
          'lnChapter',
          `let chapterName = lnChapter.name; let html = lnTarget.innerHTML;\n${code}\n;lnTarget.innerHTML = html;`,
        );
        fn(target, data.chapter);
      } catch (e) {
        toast(`Error executing ${name}: ${e instanceof Error ? e.message : e}`);
      }
    };
    if (data.pluginCustomJS) run('plugin custom JS', data.pluginCustomJS);
    for (const sn of userJs) run(sn.name, sn.code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, reader.codeSnippetsJS, reader.customJS]);

  // Bionic reading + remove/replace text rules (Android Custom Code).
  const textFxKey = `${general.bionicReading}:${JSON.stringify(reader.removeText ?? [])}:${JSON.stringify(reader.replaceText ?? {})}`;
  useEffect(() => {
    if (!data) return;
    const root = contentRef.current;
    if (!root) return;
    applyTextFx(root, general.bionicReading, reader.removeText ?? [], reader.replaceText ?? {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, textFxKey]);

  // Restore scroll position from integer progress %.
  useEffect(() => {
    if (!data || restoredFor.current === data.chapter.id) return;
    const el = scrollRef.current;
    if (!el) return;
    if (general.pageReader) return;
    restoredFor.current = data.chapter.id;
    const pct = data.chapter.progress ?? 0;
    requestAnimationFrame(() => {
      el.scrollTop = Math.max(0, (el.scrollHeight * pct) / 100 - el.clientHeight);
    });
  }, [data, general.pageReader]);

  // Paged mode: measure viewport, count pages, restore page.
  const measurePages = useCallback(() => {
    const viewportEl = scrollRef.current;
    const contentEl = contentRef.current;
    if (!viewportEl || !contentEl) return;
    const width = viewportEl.clientWidth;
    const height = viewportEl.clientHeight;
    setViewport(prev =>
      prev.width === width && prev.height === height ? prev : { width, height },
    );
    requestAnimationFrame(() => {
      const total = Math.max(
        1,
        Math.floor((contentEl.scrollWidth + 1) / Math.max(1, width) + 0.001) ||
          Math.ceil(contentEl.scrollWidth / Math.max(1, width)),
      );
      setTotalPages(total);
      if (data && restoredFor.current !== -data.chapter.id) {
        restoredFor.current = -data.chapter.id;
        const pct = data.chapter.progress ?? 0;
        setPage(Math.max(0, Math.min(total - 1, Math.round((total * pct) / 100) - 1)));
      }
    });
  }, [data]);

  useEffect(() => {
    if (!general.pageReader || !data) return;
    measurePages();
    const onResize = () => measurePages();
    window.addEventListener('resize', onResize);
    const timer = setTimeout(measurePages, 350);
    return () => {
      window.removeEventListener('resize', onResize);
      clearTimeout(timer);
    };
  }, [general.pageReader, data, reader.textSize, reader.lineHeight, reader.padding, reader.maxWidth, reader.fontFamily, measurePages]);

  const saveProgress = useCallback(
    (pct: number) => {
      if (!data) return;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        void window.lnreader?.saveChapterProgress(data.chapter.id, pct);
      }, 600);
    },
    [data],
  );

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el || !data) return;
    const contentEl = contentRef.current;
    const chapterHeight = contentEl?.offsetHeight ?? el.scrollHeight;
    const pct =
      chapterHeight <= el.clientHeight
        ? 100
        : Math.max(
            0,
            Math.min(
              100,
              Math.round(((el.scrollTop + el.clientHeight) / chapterHeight) * 100),
            ),
          );
    setProgress(pct);
    saveProgress(pct);
    // Infinite scroll: append next chapter when < 2 screens remain.
    if (
      general.infiniteScroll &&
      !general.pageReader &&
      !loadingSegment.current &&
      el.scrollHeight - (el.scrollTop + el.clientHeight) < el.clientHeight * 2
    ) {
      const last = segments[segments.length - 1] ?? data;
      if (last.nextChapterId) {
        loadingSegment.current = true;
        void window.lnreader!
          .loadChapter(last.nextChapterId)
          .then(next => {
            void window.lnreader?.saveChapterProgress(last.chapter.id, 100);
            setSegments(prev =>
              prev.some(seg => seg.chapter.id === next.chapter.id)
                ? prev
                : [...prev, next],
            );
          })
          .catch(() => {})
          .finally(() => {
            loadingSegment.current = false;
          });
      }
    }
  };

  const movePage = useCallback(
    (delta: number) => {
      if (!data) return;
      const next = pageRef.current + delta;
      if (next < 0) {
        if (data.prevChapterId) onOpenChapter(data.prevChapterId);
        return;
      }
      if (next >= totalPagesRef.current) {
        saveProgress(100);
        setProgress(100);
        if (data.nextChapterId) onOpenChapter(data.nextChapterId);
        return;
      }
      setPage(next);
      const pct = Math.round(((next + 1) / totalPagesRef.current) * 100);
      setProgress(prev => Math.max(prev, pct));
      saveProgress(Math.max(progress, pct));
    },
    [data, onOpenChapter, saveProgress, progress],
  );
  const movePageRef = useRef(movePage);
  movePageRef.current = movePage;
  const pageReaderRef = useRef(general.pageReader);
  pageReaderRef.current = general.pageReader;

  // Auto-scroll.
  useEffect(() => {
    if (!general.autoScroll) return;
    const timer = setInterval(() => {
      scrollRef.current?.scrollBy({
        top: scrollRef.current.clientHeight * 0.9,
        behavior: 'smooth',
      });
    }, Math.max(2, general.autoScrollInterval) * 1000);
    return () => clearInterval(timer);
  }, [general.autoScroll, general.autoScrollInterval]);

  // Clock + battery footer.
  useEffect(() => {
    const tick = () =>
      setClock(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    tick();
    const timer = setInterval(tick, 20000);
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{ level: number; addEventListener: (t: string, fn: () => void) => void }>;
    };
    nav.getBattery?.().then(b => {
      const update = () => setBattery(Math.round(b.level * 100));
      update();
      b.addEventListener('levelchange', update);
    }).catch(() => {});
    return () => clearInterval(timer);
  }, []);

  // Reading-time accumulation into Chapter.timeSpent (statistics).
  useEffect(() => {
    if (!data) return;
    const chapterId = data.chapter.id;
    let lastFlush = Date.now();
    const flush = () => {
      const seconds = Math.floor((Date.now() - lastFlush) / 1000);
      if (seconds >= 5) {
        void window.lnreader?.addTimeSpent(chapterId, seconds);
        lastFlush = Date.now();
      }
    };
    const timer = setInterval(flush, 15000);
    return () => {
      clearInterval(timer);
      flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.chapter.id]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => {});
  }, []);

  useEffect(() => {
    const onChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const pokeChrome = useCallback(() => {
    setChromeVisible(true);
    window.clearTimeout(chromeTimer.current);
    chromeTimer.current = window.setTimeout(() => setChromeVisible(false), 3200);
  }, []);

  // Keyboard: paging + chapter navigation.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = scrollRef.current;
      if (!el || !data) return;
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'SELECT') return;
      if (e.key === 'F11') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === 'Escape' && document.fullscreenElement) {
        void document.exitFullscreen();
      } else if (e.key === 'Escape') onBack();
      else if (pageReaderRef.current && (e.key === ' ' || e.key === 'PageDown' || e.key === 'ArrowRight')) {
        e.preventDefault();
        movePageRef.current(1);
      } else if (pageReaderRef.current && (e.key === 'PageUp' || e.key === 'ArrowLeft')) {
        e.preventDefault();
        movePageRef.current(-1);
      } else if (e.key === ' ' || e.key === 'PageDown') {
        e.preventDefault();
        el.scrollBy({ top: el.clientHeight * 0.9, behavior: 'smooth' });
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        el.scrollBy({ top: -el.clientHeight * 0.9, behavior: 'smooth' });
      } else if (e.key === 'ArrowDown') el.scrollBy({ top: 120, behavior: 'smooth' });
      else if (e.key === 'ArrowUp') el.scrollBy({ top: -120, behavior: 'smooth' });
      else if (e.key === 'ArrowRight' && data.nextChapterId) onOpenChapter(data.nextChapterId);
      else if (e.key === 'ArrowLeft' && data.prevChapterId) onOpenChapter(data.prevChapterId);
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setPanel('search');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [data, onBack, onOpenChapter, toggleFullscreen]);

  // In-chapter search with <mark> highlighting.
  const runSearch = (term: string) => {
    const root = contentRef.current;
    if (!root) return;
    root.querySelectorAll('mark.lnr-search').forEach(mark => {
      mark.replaceWith(document.createTextNode(mark.textContent ?? ''));
    });
    root.normalize();
    if (term.trim().length < 2) {
      setSearchInfo({ current: 0, total: 0 });
      return;
    }
    const needle = term.toLowerCase();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode as Text);
    let total = 0;
    for (const node of textNodes) {
      const text = node.textContent ?? '';
      const lower = text.toLowerCase();
      let idx = lower.indexOf(needle);
      if (idx === -1) continue;
      const fragment = document.createDocumentFragment();
      let pos = 0;
      while (idx !== -1 && total < 1500) {
        fragment.appendChild(document.createTextNode(text.slice(pos, idx)));
        const mark = document.createElement('mark');
        mark.className = 'lnr-search';
        mark.textContent = text.slice(idx, idx + needle.length);
        fragment.appendChild(mark);
        total++;
        pos = idx + needle.length;
        idx = lower.indexOf(needle, pos);
      }
      fragment.appendChild(document.createTextNode(text.slice(pos)));
      node.replaceWith(fragment);
    }
    setSearchInfo({ current: total > 0 ? 1 : 0, total });
    if (total > 0) gotoMatch(0);
  };

  const gotoMatch = (index: number) => {
    const marks = contentRef.current?.querySelectorAll('mark.lnr-search');
    if (!marks || marks.length === 0) return;
    const wrapped = ((index % marks.length) + marks.length) % marks.length;
    marks.forEach((m, i) => m.classList.toggle('lnr-search-active', i === wrapped));
    marks[wrapped].scrollIntoView({ block: 'center', behavior: 'smooth' });
    setSearchInfo({ current: wrapped + 1, total: marks.length });
  };

  // TTS: paragraph queue with highlight + autoscroll.
  const speakFrom = useCallback(
    (index: number) => {
      const { elements } = ttsQueue.current;
      if (index >= elements.length) {
        stopTts();
        if (readerRef.current.tts.autoPageAdvance && data?.nextChapterId) {
          onOpenChapter(data.nextChapterId);
        }
        return;
      }
      ttsQueue.current.index = index;
      elements.forEach((el, i) => el.classList.toggle('tts-active', i === index));
      elements[index].scrollIntoView({ block: 'center', behavior: 'smooth' });
      const utterance = new SpeechSynthesisUtterance(elements[index].textContent ?? '');
      utterance.rate = readerRef.current.tts.rate;
      utterance.pitch = readerRef.current.tts.pitch;
      const voice = window.speechSynthesis
        .getVoices()
        .find(v => v.name === readerRef.current.tts.voice);
      if (voice) utterance.voice = voice;
      utterance.onend = () => {
        if (ttsQueue.current.index === index) speakFrom(index + 1);
      };
      utterance.onerror = () => setTtsState('stopped');
      window.speechSynthesis.speak(utterance);
      setTtsState('playing');
    },
    [data, onOpenChapter, stopTts],
  );

  const toggleTts = () => {
    if (!window.speechSynthesis) {
      toast('Text-to-speech is not available');
      return;
    }
    if (ttsState === 'playing') {
      window.speechSynthesis.pause();
      setTtsState('paused');
      return;
    }
    if (ttsState === 'paused') {
      window.speechSynthesis.resume();
      setTtsState('playing');
      return;
    }
    const root = contentRef.current;
    if (!root) return;
    const blocks = Array.from(
      root.querySelectorAll('p, h1, h2, h3, h4, li, blockquote'),
    ) as HTMLElement[];
    const elements = (blocks.length ? blocks : [root]).filter(
      el => (el.textContent ?? '').trim().length > 0,
    );
    ttsQueue.current = { elements, index: 0 };
    speakFrom(0);
  };

  if (error) {
    const needsSignIn = /encryption key|sign.?in|log.?in|auth/i.test(error);
    return (
      <div className="empty">
        <div className="empty-face">(・_・)</div>
        <h2>Could not load this chapter</h2>
        <p>{error}</p>
        {needsSignIn && (
          <p style={{ maxWidth: 560 }}>
            This source locks later chapters behind a free account. Sign in
            on the source site, then retry. For WTR-LAB: open the source
            WebView, choose “Continue with Email”, sign in — or paste the
            sign-in link from that email into Browse → Plugins → WTR-LAB →
            Settings → “Sign-in link”.
          </p>
        )}
        <div>
          <button className="btn tonal" onClick={onBack}>Back</button>{' '}
          {needsSignIn && (
            <>
              <button
                className="btn tonal"
                onClick={async () => {
                  const info = await window.lnreader!.chapterSource(chapterId);
                  if (info) await window.lnreader!.openSourceWebView(info.pluginId);
                }}
              >
                <Icon name="globe" size={16} /> Sign in on source site
              </button>{' '}
              <button
                className="btn tonal"
                onClick={async () => {
                  const info = await window.lnreader!.chapterSource(chapterId);
                  if (!info) return;
                  const names = await window.lnreader!.sourceCookieNames(info.pluginId);
                  alert(
                    names.length
                      ? `Cookies stored for this source:\n${names.join('\n')}`
                      : 'No cookies stored for this source — sign-in did not happen inside the app.',
                  );
                }}
              >
                Check sign-in
              </button>{' '}
            </>
          )}
          <button className="btn filled" onClick={load}>Retry</button>
        </div>
      </div>
    );
  }
  if (!data) return <div className="empty"><p>Loading chapter…</p></div>;

  const { chapter, novel } = data;
  const rtl = /[\u0590-\u08FF]/.test(chapter.name + novel.name);

  return (
    <div
      className={`reader${chromeVisible || panel !== 'none' ? '' : ' chrome-hidden'}`}
      style={{ background: reader.theme, color: reader.textColor }}
      onMouseMove={pokeChrome}
    >
      <style>
        {(data.pluginCustomCSS ?? '') +
          '\n' +
          (reader.codeSnippetsCSS ?? [])
            .filter(sn => sn.active)
            .map(sn => sn.code)
            .join('\n') +
          '\n' +
          (reader.customCSS ?? '')}
      </style>
      <div className="reader-bar">
        <button className="btn text" onClick={onBack}>← Back</button>
        <div className="reader-title" title={`${novel.name} — ${chapter.name}`}>
          <strong>{chapter.name}</strong>
          <span className="muted"> · {novel.name}</span>
        </div>
        <button
          className="btn text"
          title="Search in chapter (Ctrl+F)"
          onClick={() => setPanel(panel === 'search' ? 'none' : 'search')}
        >
          <Icon name="search" size={18} />
        </button>
        <button
          className="btn text"
          title="Bookmark chapter"
          onClick={async () => {
            const updated = await window.lnreader!.toggleChapterBookmark(chapter.id);
            setData({ ...data, chapter: updated });
            toast(updated.bookmark ? 'Bookmarked' : 'Bookmark removed');
          }}
        >
          {chapter.bookmark ? <Icon name="bookmark" size={18} filled /> : <Icon name="bookmark" size={18} />}
        </button>
        {general.TTSEnable && (
          <>
            <button className="btn text" title="Text to speech" onClick={toggleTts}>
              {ttsState === 'playing' ? <><Icon name="pause" size={16} /> TTS</> : ttsState === 'paused' ? <><Icon name="play" size={16} /> TTS</> : <><Icon name="volume" size={16} /> TTS</>}
            </button>
            {ttsState !== 'stopped' && (
              <button className="btn text" title="Stop TTS" onClick={stopTts}><Icon name="stop" size={16} /></button>
            )}
          </>
        )}
        <button
          className="btn text"
          title="Chapters"
          onClick={() => setPanel(panel === 'chapters' ? 'none' : 'chapters')}
        >
          <Icon name="list" size={18} />
        </button>
        <button
          className="btn text"
          title="Fullscreen (F11)"
          onClick={toggleFullscreen}
        >
          {isFullscreen ? <Icon name="minimize" size={18} /> : <Icon name="maximize" size={18} />}
        </button>
        <button
          className="btn text"
          title="Reader settings"
          onClick={() => setPanel(panel === 'settings' ? 'none' : 'settings')}
        >
          Aa
        </button>
      </div>

      {panel === 'search' && (
        <div className="reader-panel reader-search">
          <input
            autoFocus
            placeholder="Search in chapter"
            value={searchTerm}
            onChange={e => {
              setSearchTerm(e.target.value);
              runSearch(e.target.value);
            }}
            onKeyDown={e => {
              if (e.key === 'Enter') gotoMatch(searchInfo.current);
            }}
          />
          <span className="muted">
            {searchInfo.total ? `${searchInfo.current} / ${searchInfo.total}` : 'No matches'}
          </span>
          <button className="btn text" onClick={() => gotoMatch(searchInfo.current - 2)}>↑</button>
          <button className="btn text" onClick={() => gotoMatch(searchInfo.current)}>↓</button>
          <button
            className="btn text"
            onClick={() => {
              setSearchTerm('');
              runSearch('');
              setPanel('none');
            }}
          >
            ✕
          </button>
        </div>
      )}

      {panel === 'settings' && (
        <div className="reader-panel reader-settings">
          <div className="setting-row">
            <span>Theme</span>
            <div className="theme-swatches">
              {PRESET_THEMES.map(t => (
                <button
                  key={t.name}
                  title={t.name}
                  className={`swatch${reader.theme === t.theme ? ' active' : ''}`}
                  style={{ background: t.theme, color: t.textColor }}
                  onClick={() => updateReader({ theme: t.theme, textColor: t.textColor })}
                >
                  A
                </button>
              ))}
            </div>
          </div>
          <label className="setting-row">
            <span>Text size {reader.textSize}px</span>
            <input
              type="range" min={12} max={50} value={reader.textSize}
              onChange={e => updateReader({ textSize: Number(e.target.value) })}
            />
          </label>
          <label className="setting-row">
            <span>Line height {reader.lineHeight.toFixed(1)}</span>
            <input
              type="range" min={1.3} max={2} step={0.1} value={reader.lineHeight}
              onChange={e => updateReader({ lineHeight: Number(e.target.value) })}
            />
          </label>
          <label className="setting-row">
            <span>Padding {reader.padding}px</span>
            <input
              type="range" min={0} max={50} step={2} value={reader.padding}
              onChange={e => updateReader({ padding: Number(e.target.value) })}
            />
          </label>
          <label className="setting-row">
            <span>Text width {reader.maxWidth}px</span>
            <input
              type="range" min={480} max={1400} step={20} value={reader.maxWidth}
              onChange={e => updateReader({ maxWidth: Number(e.target.value) })}
            />
          </label>
          <div className="setting-row">
            <span>Alignment</span>
            <div className="segmented">
              {['left', 'center', 'right', 'justify'].map(align => (
                <button
                  key={align}
                  className={reader.textAlign === align ? 'active' : ''}
                  onClick={() => updateReader({ textAlign: align })}
                >
                  {align}
                </button>
              ))}
            </div>
          </div>
          <label className="setting-row">
            <span>Font</span>
            <select
              value={reader.fontFamily}
              onChange={e => updateReader({ fontFamily: e.target.value })}
            >
              {FONTS.map(f => (
                <option key={f.name} value={f.value}>{f.name}</option>
              ))}
            </select>
          </label>
          <label className="setting-row">
            <span>Keep screen on</span>
            <input
              type="checkbox" checked={general.keepScreenOn}
              onChange={e => updateGeneral({ keepScreenOn: e.target.checked })}
            />
          </label>
          <label className="setting-row">
            <span>Auto-scroll</span>
            <input
              type="checkbox" checked={general.autoScroll}
              onChange={e => updateGeneral({ autoScroll: e.target.checked })}
            />
          </label>
          <label className="setting-row">
            <span>Paged mode (page reader)</span>
            <input
              type="checkbox" checked={general.pageReader}
              onChange={e => updateGeneral({ pageReader: e.target.checked })}
            />
          </label>
          {general.pageReader && (
            <label className="setting-row">
              <span>Disable page animation</span>
              <input
                type="checkbox" checked={general.pageReaderDisableAnimation}
                onChange={e =>
                  updateGeneral({ pageReaderDisableAnimation: e.target.checked })
                }
              />
            </label>
          )}
          <label className="setting-row">
            <span>Show clock & battery</span>
            <input
              type="checkbox" checked={general.showBatteryAndTime}
              onChange={e => updateGeneral({ showBatteryAndTime: e.target.checked })}
            />
          </label>
          <label className="setting-row">
            <span>Vertical seekbar</span>
            <input
              type="checkbox" checked={general.verticalSeekbar}
              onChange={e => updateGeneral({ verticalSeekbar: e.target.checked })}
            />
          </label>
          <label className="setting-row">
            <span>Infinite scroll (next chapter loads below)</span>
            <input
              type="checkbox" checked={general.infiniteScroll}
              onChange={e => updateGeneral({ infiniteScroll: e.target.checked })}
            />
          </label>
          <label className="setting-row">
            <span>Bionic reading</span>
            <input
              type="checkbox" checked={general.bionicReading}
              onChange={e => updateGeneral({ bionicReading: e.target.checked })}
            />
          </label>
          <label className="setting-row">
            <span>Remove extra paragraph spacing</span>
            <input
              type="checkbox" checked={general.removeExtraParagraphSpacing}
              onChange={e =>
                updateGeneral({ removeExtraParagraphSpacing: e.target.checked })
              }
            />
          </label>
          <RemoveReplaceEditor
            removeText={reader.removeText ?? []}
            replaceText={reader.replaceText ?? {}}
            onChange={(removeText, replaceText) =>
              updateReader({ removeText, replaceText })
            }
          />
          <SnippetEditor
            title="Custom CSS"
            snippets={reader.codeSnippetsCSS ?? []}
            placeholder={'.reader-content p { margin-bottom: 1.2em; }'}
            onChange={snippets => updateReader({ codeSnippetsCSS: snippets })}
          />
          <SnippetEditor
            title="Custom JS"
            snippets={reader.codeSnippetsJS ?? []}
            placeholder={'html = html.replace(/\[.*?\]/g, "");'}
            onChange={snippets => updateReader({ codeSnippetsJS: snippets })}
          />
          <label className="setting-row">
            <span>TTS voice</span>
            <select
              value={reader.tts.voice}
              onChange={e => updateReader({ tts: { ...reader.tts, voice: e.target.value } })}
            >
              <option value="">System default</option>
              {voices.map(v => (
                <option key={v.name} value={v.name}>{v.name} ({v.lang})</option>
              ))}
            </select>
          </label>
          <label className="setting-row">
            <span>TTS rate {reader.tts.rate.toFixed(1)}×</span>
            <input
              type="range" min={0.5} max={2.5} step={0.1} value={reader.tts.rate}
              onChange={e => updateReader({ tts: { ...reader.tts, rate: Number(e.target.value) } })}
            />
          </label>
          <label className="setting-row">
            <span>TTS pitch {reader.tts.pitch.toFixed(1)}</span>
            <input
              type="range" min={0.5} max={2} step={0.1} value={reader.tts.pitch}
              onChange={e => updateReader({ tts: { ...reader.tts, pitch: Number(e.target.value) } })}
            />
          </label>
          <label className="setting-row">
            <span>TTS next chapter</span>
            <input
              type="checkbox" checked={reader.tts.autoPageAdvance}
              onChange={e =>
                updateReader({ tts: { ...reader.tts, autoPageAdvance: e.target.checked } })
              }
            />
          </label>
        </div>
      )}

      {panel === 'chapters' && (
        <div className="reader-panel reader-drawer">
          {chapters.map(ch => (
            <div
              key={ch.id}
              className={`list-row clickable${ch.id === chapter.id ? ' current' : ''}${ch.unread ? '' : ' read'}`}
              onClick={() => {
                setPanel('none');
                if (ch.id !== chapter.id) onOpenChapter(ch.id);
              }}
            >
              <div className="list-main">
                <div className="list-title">{ch.name}</div>
              </div>
              {ch.bookmark ? <span><Icon name="bookmark" size={14} filled /></span> : null}
            </div>
          ))}
        </div>
      )}

      <div
        className={`reader-scroll${general.pageReader ? ' paged' : ''}`}
        ref={scrollRef}
        onScroll={general.pageReader ? undefined : onScroll}
        onClick={e => {
          const img = (e.target as HTMLElement).closest('img') as HTMLImageElement | null;
          if (img?.src) {
            setImageModal(img.src);
            return;
          }
          if (!general.pageReader) return;
          if ((e.target as HTMLElement).closest('a, button')) return;
          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
          const x = (e.clientX - rect.left) / rect.width;
          if (x < 1 / 3) movePage(rtl ? 1 : -1);
          else if (x > 2 / 3) movePage(rtl ? -1 : 1);
          else pokeChrome();
        }}
      >
        <div
          key={`${data.chapter.id}-${textFxKey}`}
          ref={contentRef}
          className={`reader-content${general.removeExtraParagraphSpacing ? ' no-extra-spacing' : ''}`}
          dir={rtl ? 'rtl' : 'ltr'}
          style={
            general.pageReader && viewport.width > 0
              ? {
                  fontSize: reader.textSize,
                  lineHeight: reader.lineHeight,
                  textAlign: reader.textAlign as never,
                  fontFamily: reader.fontFamily || undefined,
                  height: viewport.height,
                  columnWidth: Math.min(
                    reader.maxWidth,
                    viewport.width - reader.padding * 2,
                  ),
                  columnGap:
                    viewport.width -
                    Math.min(reader.maxWidth, viewport.width - reader.padding * 2),
                  columnFill: 'auto' as never,
                  padding: `24px ${reader.padding}px`,
                  transform: `translateX(${-page * viewport.width}px)`,
                  transition: general.pageReaderDisableAnimation
                    ? 'none'
                    : 'transform 200ms ease',
                }
              : {
                  fontSize: reader.textSize,
                  lineHeight: reader.lineHeight,
                  textAlign: reader.textAlign as never,
                  fontFamily: reader.fontFamily || undefined,
                  padding: `24px ${reader.padding}px 48px`,
                  maxWidth: reader.maxWidth,
                }
          }
          onClick={e => {
            const anchor = (e.target as HTMLElement).closest('a');
            if (anchor?.href && /^https?:/.test(anchor.href)) {
              e.preventDefault();
              void window.lnreader?.openExternal(anchor.href);
            }
          }}
          dangerouslySetInnerHTML={{ __html: data.html }}
        />
        {segments.map(seg => (
          <div key={seg.chapter.id}>
            <div className="reader-segment-divider" style={{ maxWidth: reader.maxWidth, margin: '0 auto' }}>
              {seg.chapter.name}
            </div>
            <div
              className={`reader-content${general.removeExtraParagraphSpacing ? ' no-extra-spacing' : ''}`}
              dir={rtl ? 'rtl' : 'ltr'}
              style={{
                fontSize: reader.textSize,
                lineHeight: reader.lineHeight,
                textAlign: reader.textAlign as never,
                fontFamily: reader.fontFamily || undefined,
                padding: `24px ${reader.padding}px 48px`,
                maxWidth: reader.maxWidth,
              }}
              dangerouslySetInnerHTML={{ __html: seg.html }}
            />
          </div>
        ))}
        {!general.pageReader && !segments.length && (
        <div className="reader-end" style={{ maxWidth: reader.maxWidth }}>
          {data.nextChapterId ? (
            <button
              className="btn filled"
              onClick={() => onOpenChapter(data.nextChapterId!)}
            >
              Next chapter →
            </button>
          ) : (
            <span className="muted">No next chapter</span>
          )}
        </div>
        )}
      </div>

      {imageModal && (
        <div className="modal-backdrop image-modal" onClick={() => setImageModal(null)}>
          <div className="image-modal-body" onClick={e => e.stopPropagation()}>
            <img src={imageModal} alt="" />
            <div className="toolbar">
              <button
                className="btn filled"
                onClick={async () => {
                  try {
                    const saved = await window.lnreader!.saveReaderImage(imageModal);
                    if (saved) toast(`Image saved: ${saved}`);
                  } catch (e) {
                    toast(e instanceof Error ? e.message : 'Save failed');
                  }
                }}
              >
                Save image…
              </button>
              <button className="btn tonal" onClick={() => setImageModal(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      <div className="reader-bar reader-footer">
        {general.showBatteryAndTime && (
          <span className="muted reader-clock">
            {clock}
            {battery !== null ? ` · ${battery}%` : ''}
          </span>
        )}
        <input
          type="range" min={0} max={100} value={progress}
          className={`reader-seekbar${general.verticalSeekbar ? ' vertical' : ''}`}
          title="Chapter progress"
          onChange={e => {
            const pct = Number(e.target.value);
            setProgress(pct);
            if (general.pageReader && totalPages > 1) {
              const target = Math.min(
                totalPages - 1,
                Math.max(0, Math.round((pct / 100) * totalPages) - 1),
              );
              setPage(target);
              pageRef.current = target;
            } else if (scrollRef.current) {
              const el = scrollRef.current;
              el.scrollTop = (pct / 100) * (el.scrollHeight - el.clientHeight);
            }
            saveProgress(pct);
          }}
        />
        <button
          className="btn text"
          disabled={!data.prevChapterId}
          onClick={() => data.prevChapterId && onOpenChapter(data.prevChapterId)}
        >
          ← Prev
        </button>
        <button
          className="btn text"
          onClick={() => scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
        >
          ⤒ Top
        </button>
        {general.pageReader ? (
          <>
            <button className="btn text" onClick={() => movePage(-1)}>‹ Page</button>
            <span className="muted">
              Page {page + 1} / {totalPages} · {progress}%
            </span>
            <button className="btn text" onClick={() => movePage(1)}>Page ›</button>
          </>
        ) : (
          general.showScrollPercentage && <span className="muted">{progress}%</span>
        )}
        <button
          className="btn text"
          title={chapter.unread ? 'Mark as read' : 'Mark as unread'}
          onClick={async () => {
            const updated = await window.lnreader!.markChapterRead(
              chapter.id,
              !!chapter.unread,
            );
            setData({ ...data, chapter: updated });
          }}
        >
          {chapter.unread ? '○ Mark read' : '● Read'}
        </button>
        <button
          className="btn text"
          disabled={!data.nextChapterId}
          onClick={() => data.nextChapterId && onOpenChapter(data.nextChapterId)}
        >
          Next →
        </button>
      </div>
    </div>
  );
}

export function SnippetEditor({
  title,
  snippets,
  placeholder,
  onChange,
}: {
  title: string;
  snippets: CodeSnippet[];
  placeholder: string;
  onChange: (snippets: CodeSnippet[]) => void;
}) {
  const update = (index: number, patch: Partial<CodeSnippet>) =>
    onChange(snippets.map((sn, i) => (i === index ? { ...sn, ...patch } : sn)));
  return (
    <div className="snippet-editor">
      <div className="setting-row snippet-head">
        <div>
          <div className="snippet-title">{title}</div>
          <div className="muted snippet-desc">
            {title === 'Custom CSS'
              ? 'Styles injected into the reader page'
              : 'Runs on the chapter HTML before it is shown'}
          </div>
        </div>
        <button
          className="btn tonal"
          onClick={() =>
            onChange([
              ...snippets,
              { name: `${title} ${snippets.length + 1}`, code: '', active: true },
            ])
          }
        >
          + Add
        </button>
      </div>
      {snippets.map((sn, i) => (
        <div key={i} className="snippet">
          <div className="setting-row">
            <input
              className="search-input snippet-name"
              value={sn.name}
              onChange={e => update(i, { name: e.target.value })}
            />
            <label className="snippet-active">
              <input
                type="checkbox"
                checked={sn.active}
                onChange={e => update(i, { active: e.target.checked })}
              />{' '}
              Active
            </label>
            <button
              className="btn text"
              onClick={() => onChange(snippets.filter((_, j) => j !== i))}
            >
              Delete
            </button>
          </div>
          <textarea
            className="code-textarea"
            value={sn.code}
            placeholder={placeholder}
            rows={5}
            spellCheck={false}
            onChange={e => update(i, { code: e.target.value })}
          />
        </div>
      ))}
    </div>
  );
}

/** Android remove/replace + bionic reading over text nodes. */
function applyTextFx(
  root: HTMLElement,
  bionic: boolean,
  removeText: string[],
  replaceText: Record<string, string>,
): void {
  const rules: { pattern: RegExp; replacement: string }[] = [];
  for (const text of removeText) {
    if (text) rules.push({ pattern: new RegExp(escapeRegExp(text), 'g'), replacement: '' });
  }
  for (const [from, to] of Object.entries(replaceText)) {
    const regexMatch = /^\/(.+)\/([a-z]*)$/.exec(from);
    try {
      rules.push({
        pattern: regexMatch
          ? new RegExp(regexMatch[1], regexMatch[2].includes('g') ? regexMatch[2] : regexMatch[2] + 'g')
          : new RegExp(escapeRegExp(from), 'g'),
        replacement: to,
      });
    } catch {
      /* invalid user regex ignored */
    }
  }
  if (!bionic && !rules.length) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  for (const node of nodes) {
    let text = node.nodeValue ?? '';
    for (const rule of rules) text = text.replace(rule.pattern, rule.replacement);
    if (!bionic) {
      if (text !== node.nodeValue) node.nodeValue = text;
      continue;
    }
    const frag = document.createDocumentFragment();
    for (const part of text.split(/(\s+)/)) {
      if (!part || /^\s+$/.test(part) || part.length < 2) {
        frag.appendChild(document.createTextNode(part));
        continue;
      }
      const boldLen = Math.max(1, Math.ceil(part.length * 0.4));
      const strong = document.createElement('strong');
      strong.textContent = part.slice(0, boldLen);
      frag.appendChild(strong);
      frag.appendChild(document.createTextNode(part.slice(boldLen)));
    }
    node.parentNode?.replaceChild(frag, node);
  }
}

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function RemoveReplaceEditor({
  removeText,
  replaceText,
  onChange,
}: {
  removeText: string[];
  replaceText: Record<string, string>;
  onChange: (removeText: string[], replaceText: Record<string, string>) => void;
}) {
  const [removeDraft, setRemoveDraft] = useState('');
  const [fromDraft, setFromDraft] = useState('');
  const [toDraft, setToDraft] = useState('');
  return (
    <div className="snippet-editor">
      <div className="setting-row snippet-head">
        <div>
          <div className="snippet-title">Remove / replace text</div>
          <div className="muted snippet-desc">
            Clean up chapter text as it loads. Replace accepts /regex/ too.
          </div>
        </div>
      </div>
      {removeText.map(text => (
        <div key={text} className="setting-row rule-row">
          <span><span className="rule-tag">Remove</span> {text}</span>
          <button
            className="btn text"
            onClick={() =>
              onChange(removeText.filter(t => t !== text), replaceText)
            }
          >
            Delete
          </button>
        </div>
      ))}
      {Object.entries(replaceText).map(([from, to]) => (
        <div key={from} className="setting-row rule-row">
          <span><span className="rule-tag">Replace</span> {from} → {to}</span>
          <button
            className="btn text"
            onClick={() => {
              const next = { ...replaceText };
              delete next[from];
              onChange(removeText, next);
            }}
          >
            Delete
          </button>
        </div>
      ))}
      <div className="toolbar">
        <input
          className="search-input"
          placeholder="Text to remove"
          value={removeDraft}
          onChange={e => setRemoveDraft(e.target.value)}
        />
        <button
          className="btn tonal"
          onClick={() => {
            if (!removeDraft) return;
            onChange([...removeText, removeDraft], replaceText);
            setRemoveDraft('');
          }}
        >
          Add remove
        </button>
      </div>
      <div className="toolbar">
        <input
          className="search-input"
          placeholder="Replace this (or /regex/)"
          value={fromDraft}
          onChange={e => setFromDraft(e.target.value)}
        />
        <input
          className="search-input"
          placeholder="With this"
          value={toDraft}
          onChange={e => setToDraft(e.target.value)}
        />
        <button
          className="btn tonal"
          onClick={() => {
            if (!fromDraft) return;
            onChange(removeText, { ...replaceText, [fromDraft]: toDraft });
            setFromDraft('');
            setToDraft('');
          }}
        >
          Add replace
        </button>
      </div>
    </div>
  );
}
