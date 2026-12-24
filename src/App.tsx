import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, type AuthUser } from './api';
import { AnimeCard } from './components/AnimeCard';
import { CommentsSection } from './components/CommentsSection';
import { Icon } from './components/Icons';
import { PlayerModal } from './components/PlayerModal';
import { TrailerBanner } from './components/TrailerBanner';
import {
  buildSuggestions,
  DEFAULT_STATE,
  displayTitle,
  epKey,
  firstEpisode,
  groupPage,
  historyRows,
  imgSrc,
  loadState,
  MOODS,
  saveState,
} from './store';
import type { AnimeTitle, AppState, FilterOptions, ScheduleItem, TabName, VideoSource } from './types';

type SheetKind =
  | null
  | { kind: 'moods' }
  | { kind: 'filters' }
  | { kind: 'settings' }
  | { kind: 'account' }
  | { kind: 'about' }
  | { kind: 'cover' }
  | { kind: 'source' };

export const App: React.FC = () => {
  const [state, setState] = useState<AppState>(() => loadState());
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authError, setAuthError] = useState('');
  const [syncLabel, setSyncLabel] = useState('Local browser storage');
  const skipNextSyncRef = useRef(false);
  const [page, setPage] = useState<TabName>('Home');
  const [previous, setPrevious] = useState<TabName>('Home');
  const [homeMode, setHomeMode] = useState<'Series' | 'Movies'>('Series');
  const [featured, setFeatured] = useState<AnimeTitle[]>([]);
  const [latest, setLatest] = useState<AnimeTitle[]>([]);
  const [ranked, setRanked] = useState<AnimeTitle[]>([]);
  const [upcoming, setUpcoming] = useState<AnimeTitle[]>([]);
  const [moviesFeed, setMoviesFeed] = useState<AnimeTitle[]>([]);
  const [moviesLatest, setMoviesLatest] = useState<AnimeTitle[]>([]);
  const [moviesTop, setMoviesTop] = useState<AnimeTitle[]>([]);
  const [trailerMuted, setTrailerMuted] = useState(true);
  const [fields, setFields] = useState<FilterOptions>({});
  const [hero, setHero] = useState(0);
  const [heroPaused, setHeroPaused] = useState(false);
  const [homeMsg, setHomeMsg] = useState('Checking for updates…');

  // Discovery infinite pages
  const [discoveryGroups, setDiscoveryGroups] = useState<{ label: string; items: AnimeTitle[] }[]>([]);
  const [discoveryPage, setDiscoveryPage] = useState(0);
  const [discoveryLast, setDiscoveryLast] = useState(false);
  const [discoveryLoading, setDiscoveryLoading] = useState(false);

  // Browse / Search state
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [shelf, setShelf] = useState('');
  const [results, setResults] = useState<AnimeTitle[]>([]);
  const [searchPage, setSearchPage] = useState(1);
  const [searchMore, setSearchMore] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchNotice, setSearchNotice] = useState('');

  // Detail state
  const [selected, setSelected] = useState<AnimeTitle | null>(null);
  const [episode, setEpisode] = useState(1);
  const [epRangeStart, setEpRangeStart] = useState(1);
  const [synExpanded, setSynExpanded] = useState(false);

  // My List
  const [libTab, setLibTab] = useState<'Favourites' | 'History'>('Favourites');

  // Schedule
  const dates = useMemo(() => {
    return Array.from({ length: 8 }, (_, i) => {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() + i);
      return d;
    });
  }, []);
  const [day, setDay] = useState(0);
  const [scheduleCache, setScheduleCache] = useState<Record<number, ScheduleItem[] | false>>({});

  // Modals & Toast
  const [sheet, setSheet] = useState<SheetKind>(null);
  const [playerTarget, setPlayerTarget] = useState<{ title: AnimeTitle; ep: number; roomCode?: string } | null>(null);
  const [toastMsg, setToastMsg] = useState('');
  const toastTimer = useRef<number | null>(null);
  const catalogRef = useRef<Map<string, AnimeTitle>>(new Map());
  const discoverySentinel = useRef<HTMLDivElement | null>(null);
  const railRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const showToast = (msg: string) => {
    setToastMsg(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(''), 2800);
  };

  const register = (rows: AnimeTitle[]): AnimeTitle[] => {
    return rows.map((t) => {
      const prev = catalogRef.current.get(t.id) || {};
      const next = { ...prev, ...t };
      catalogRef.current.set(t.id, next);
      return next;
    });
  };

  useEffect(() => {
    document.documentElement.dataset.theme = state.theme;
    saveState(state);
    if (!authUser) return;
    if (skipNextSyncRef.current) {
      skipNextSyncRef.current = false;
      return;
    }
    setSyncLabel('Syncing…');
    const t = window.setTimeout(() => {
      api.syncUser(state)
        .then(() => setSyncLabel(`Synced · ${new Date().toLocaleTimeString()}`))
        .catch(() => setSyncLabel('Sync failed'));
    }, 1200);
    return () => window.clearTimeout(t);
  }, [state, authUser]);

  // Restore signed-in session from SQLite database on load
  useEffect(() => {
    api.me()
      .then((res) => {
        if (res.user) {
          setAuthUser(res.user);
          skipNextSyncRef.current = true;
          const dbData = res.data && typeof res.data === 'object' ? (res.data as Partial<AppState>) : {};
          setState({ ...DEFAULT_STATE, ...dbData, name: res.user.name || dbData.name || 'Viewer' });
          setSyncLabel(`Synced · ${res.user.email}`);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    register(Object.values(state.titles));
    try {
      const cached = JSON.parse(localStorage.getItem('anetivi_home_cache_v1') || 'null');
      if (cached) {
        if (cached.featured?.length) setFeatured(register(cached.featured));
        if (cached.latest?.length) setLatest(register(cached.latest));
        if (cached.ranked?.length) setRanked(register(cached.ranked));
        if (cached.upcoming?.length) setUpcoming(register(cached.upcoming));
        if (cached.movies?.length) setMoviesFeed(register(cached.movies));
        setHomeMsg('');
      }
    } catch { /* ignore */ }

    Promise.all([api.featuredSeed(), api.seed(), api.filters()])
      .then(([featSeed, seedRows, filterMap]) => {
        const regFeat = register(featSeed);
        const regSeed = register(seedRows);
        setFeatured((prev) => (prev.length ? prev : regFeat));
        setLatest((prev) => (prev.length ? prev : regSeed));
        setFields(filterMap);
      })
      .catch(() => {});

    refreshHome();

    // Auto-join Watch Together room from ?room=CODE invite link
    const roomParam = new URLSearchParams(window.location.search).get('room')?.trim().toUpperCase();
    if (roomParam && /^[A-Z0-9]{4,10}$/.test(roomParam)) {
      fetch(`/api/room/${encodeURIComponent(roomParam)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          const rm = data?.room;
          if (!rm?.animeId) return;
          const t: AnimeTitle = catalogRef.current.get(rm.animeId) || {
            id: rm.animeId,
            name: rm.animeTitle || rm.animeId,
          };
          setPlayerTarget({ title: t, ep: rm.episode || 1, roomCode: rm.code });
        })
        .catch(() => {});
      return;
    }

    // Restore exact page / search / detail / playing episode on F5 refresh
    const applyHashRoute = () => {
      const raw = window.location.hash.replace(/^#/, '');
      if (!raw || raw === '/' || raw === '/home') return;
      const [pathPart, qsPart = ''] = raw.split('?');
      const params = new URLSearchParams(qsPart);
      const parts = pathPart.split('/').filter(Boolean);

      if (parts[0] === 'browse') {
        const q = params.get('q') || '';
        const restoredFilters: Record<string, string> = {};
        params.forEach((v, k) => {
          if (k !== 'q' && v) restoredFilters[k] = v;
        });
        setQuery(q);
        setFilters(restoredFilters);
        setPage('Browse');
        if (q || Object.keys(restoredFilters).length) {
          runSearch(q, restoredFilters, false);
        }
      } else if (parts[0] === 'schedule') {
        setPage('Schedule');
        loadDay(0);
      } else if (parts[0] === 'list') {
        setLibTab(parts[1] === 'history' ? 'History' : 'Favourites');
        setPage('My List');
      } else if (parts[0] === 'profile') {
        setPage('Profile');
      } else if (parts[0] === 'anime' && parts[1]) {
        const ep = Math.max(1, Number(params.get('ep') || 1) || 1);
        openTitle(decodeURIComponent(parts[1]), ep);
      } else if (parts[0] === 'watch' && parts[1]) {
        const id = decodeURIComponent(parts[1]);
        const ep = Math.max(1, Number(parts[2] || 1) || 1);
        const existing = catalogRef.current.get(id) || state.titles[id] || { id, name: id.replace(/-/g, ' ') };
        setSelected(existing);
        setEpisode(ep);
        setPage('Detail');
        setPlayerTarget({ title: existing, ep });
        api.detail(id).then((d) => {
          const merged = register([d])[0];
          setSelected(merged);
          setPlayerTarget((prev) => (prev && prev.title.id === id ? { ...prev, title: merged } : prev));
        }).catch(() => {});
      }
    };

    applyHashRoute();
    window.addEventListener('hashchange', applyHashRoute);
    return () => window.removeEventListener('hashchange', applyHashRoute);
  }, []);

  const lastRefreshRef = useRef<number>(0);

  const refreshHome = async () => {
    lastRefreshRef.current = Date.now();
    try {
      const feed = await api.home();
      const regLatest = register(feed.items || []);
      const regRanked = register(feed.ranked || []);
      const regUpcoming = register(feed.upcoming || []);
      const regFeat = register(feed.featured?.length ? feed.featured : regLatest);
      setLatest(regLatest);
      setRanked(regRanked);
      setUpcoming(regUpcoming);
      setFeatured(regFeat);
      setHomeMsg(feed.offline ? 'Offline · Saved catalogue' : '');
      try {
        localStorage.setItem('anetivi_home_cache_v1', JSON.stringify({
          featured: regFeat,
          latest: regLatest,
          ranked: regRanked,
          upcoming: regUpcoming,
        }));
      } catch { /* ignore */ }
      api.search({ 'term_type[]': 'Movie', sort: 'most-viewed', page: 1 })
        .then((m) => setMoviesFeed(register(m.items || [])))
        .catch(() => {});
      api.search({ 'term_type[]': 'Movie', sort: 'latest-updated', page: 1 })
        .then((m) => setMoviesLatest(register(m.items || [])))
        .catch(() => {});
      api.search({ 'term_type[]': 'Movie', sort: 'score', page: 1 })
        .then((m) => setMoviesTop(register(m.items || [])))
        .catch(() => {});
    } catch {
      setHomeMsg('Offline · Saved catalogue');
    }
  };

  const isMovie = (t: AnimeTitle) => (t.format || '').toLowerCase().includes('movie');

  const filterByMode = (list: AnimeTitle[]) => {
    return homeMode === 'Movies' ? list.filter(isMovie) : list.filter((t) => !isMovie(t));
  };

  const heroList = useMemo(() => {
    if (homeMode === 'Movies') {
      const m = filterByMode([...featured, ...moviesFeed]);
      return m.length ? Array.from(new Map(m.map((x) => [x.id, x])).values()) : moviesFeed;
    }
    return filterByMode(featured);
  }, [featured, moviesFeed, homeMode]);

  useEffect(() => {
    const refreshIfDue = () => {
      if (!document.hidden && page === 'Home' && Date.now() - lastRefreshRef.current >= 30000) {
        refreshHome();
      }
    };
    const intervalId = window.setInterval(refreshIfDue, 30000);
    document.addEventListener('visibilitychange', refreshIfDue);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', refreshIfDue);
    };
  }, [page]);

  useEffect(() => {
    const sec = Number(state.heroIntervalSec ?? 2);
    if (page !== 'Home' || heroList.length <= 1 || playerTarget || heroPaused || sec <= 0) return;
    const id = window.setInterval(() => {
      setHero((h) => (h + 1) % heroList.length);
    }, sec * 1000);
    return () => window.clearInterval(id);
  }, [page, heroList.length, playerTarget, heroPaused, state.heroIntervalSec]);

  // Lazily enrich active hero item with real synopsis, genres, and premiere year
  const enrichedIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (page !== 'Home') return;
    const current = heroList[hero] || heroList[0];
    if (!current || current.desc || enrichedIdsRef.current.has(current.id)) return;
    enrichedIdsRef.current.add(current.id);
    api.detail(current.id)
      .then((detail) => {
        const merged = register([detail])[0];
        setFeatured((prev) => prev.map((x) => (x.id === merged.id ? merged : x)));
        setMoviesFeed((prev) => prev.map((x) => (x.id === merged.id ? merged : x)));
      })
      .catch(() => {});
  }, [page, hero, heroList]);

  // Live debounced search when typing on Browse
  useEffect(() => {
    if (page !== 'Browse') return;
    if (!query.trim()) return;
    const timer = window.setTimeout(() => {
      runSearch(query, filters, false);
    }, 380);
    return () => window.clearTimeout(timer);
  }, [query, page]);

  const loadDiscoveryPage = async (reset = false) => {
    if (!reset && (discoveryLoading || discoveryLast)) return;
    setDiscoveryLoading(true);
    try {
      const nextNum = reset ? 1 : discoveryPage + 1;
      const params: Record<string, string | number> = { page: nextNum, sort: 'most-viewed' };
      if (homeMode === 'Movies') params['term_type[]'] = 'Movie';
      const res = await api.search(params);
      const reg = register(res.items || []).filter((t) =>
        homeMode === 'Movies' ? isMovie(t) : !isMovie(t)
      );
      if (!reg.length) {
        if (reset) setDiscoveryGroups([]);
        setDiscoveryLast(true);
      } else {
        const groups = groupPage(reg, nextNum);
        setDiscoveryGroups((g) => (reset ? groups : [...g, ...groups]));
        setDiscoveryPage(nextNum);
        setDiscoveryLast(!res.next);
      }
    } catch {
      setDiscoveryLast(true);
    } finally {
      setDiscoveryLoading(false);
    }
  };

  useEffect(() => {
    setHero(0);
    setDiscoveryGroups([]);
    setDiscoveryPage(0);
    setDiscoveryLast(false);
    loadDiscoveryPage(true);
  }, [homeMode]);

  useEffect(() => {
    if ((page !== 'Home' && page !== 'Browse') || !discoverySentinel.current) return;
    const el = discoverySentinel.current;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          loadDiscoveryPage();
        }
      },
      { rootMargin: '0px 0px 500px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [page, discoveryPage, discoveryLoading, discoveryLast, homeMode]);

  const trendRows = useMemo(() => {
    if (homeMode === 'Movies') {
      const combined = filterByMode([...moviesFeed, ...ranked]);
      return Array.from(new Map(combined.map((x) => [x.id, x])).values());
    }
    return filterByMode(ranked.length ? ranked : featured);
  }, [ranked, featured, moviesFeed, homeMode]);

  const latestRows = useMemo(() => {
    if (homeMode === 'Movies') {
      const trendIds = new Set(trendRows.map((x) => x.id));
      const fresh = filterByMode([...moviesLatest, ...latest]).filter((x) => !trendIds.has(x.id));
      return Array.from(new Map(fresh.map((x) => [x.id, x])).values());
    }
    return filterByMode(latest);
  }, [latest, moviesLatest, trendRows, homeMode]);

  const upcomingRows = useMemo(() => filterByMode(upcoming), [upcoming, homeMode]);

  const suggestions = useMemo(() => {
    if (homeMode === 'Movies' && moviesTop.length) {
      const used = new Set([...trendRows, ...latestRows].map((x) => x.id));
      return filterByMode(moviesTop).filter((x) => !used.has(x.id));
    }
    return buildSuggestions(state, catalogRef.current, trendRows, latestRows, heroList);
  }, [state, trendRows, latestRows, heroList, homeMode, moviesTop]);
  const history = useMemo(() => historyRows(state, catalogRef.current), [state]);
  const resumeList = useMemo(() => history.filter((r) => !r.p.done && !r.p.opened), [history]);

  const writeHash = (hash: string) => {
    if (window.location.hash !== hash) {
      window.history.replaceState(null, '', hash);
    }
  };

  const go = (next: TabName) => {
    if (page !== 'Detail' && next !== page) setPrevious(page);
    setPage(next);
    setSheet(null);
    window.scrollTo(0, 0);
    if (next === 'Home') writeHash('#/home');
    else if (next === 'Browse') writeHash('#/browse');
    else if (next === 'Schedule') {
      writeHash('#/schedule');
      if (scheduleCache[day] === undefined) loadDay(day);
    } else if (next === 'My List') writeHash(libTab === 'History' ? '#/list/history' : '#/list/favourites');
    else if (next === 'Profile') writeHash('#/profile');
  };

  const openTitle = async (id: string, ep = 1) => {
    const existing = catalogRef.current.get(id) || state.titles[id] || { id, name: id.replace(/-/g, ' ') };
    if (page !== 'Detail') setPrevious(page);
    setSelected(existing);
    setEpisode(ep);
    setEpRangeStart(Math.floor((ep - 1) / 50) * 50 + 1);
    setSynExpanded(false);
    setTrailerMuted(true);
    setPage('Detail');
    writeHash(`#/anime/${encodeURIComponent(id)}?ep=${ep}`);
    window.scrollTo(0, 0);

    // Preload episode stream in background just like MainActivity.preload()
    api.preload(id, ep);

    try {
      const detail = await api.detail(id);
      if (detail.seasons?.length) {
        register(detail.seasons);
        // Queue all other seasons in the background (1 at a time on server, no tab storm!)
        const otherSeasons = detail.seasons
          .filter((s) => s.id !== id)
          .map((s) => ({ id: s.id, ep: 1 }));
        if (otherSeasons.length) api.preloadBatch(otherSeasons);
      }
      const merged = register([detail])[0];
      setSelected(merged);
    } catch {
      // Keep basic info
    }
  };

  const toggleSave = (t: AnimeTitle) => {
    setState((prev) => {
      const exists = prev.saved.includes(t.id);
      const saved = exists ? prev.saved.filter((id) => id !== t.id) : [t.id, ...prev.saved];
      showToast(exists ? 'Removed from watchlist' : 'Added to watchlist');
      return {
        ...prev,
        saved,
        titles: { ...prev.titles, [t.id]: t },
      };
    });
  };

  const startPlay = (t: AnimeTitle, ep: number) => {
    setState((prev) => ({
      ...prev,
      recent: { ...prev.recent, [t.id]: { ep, at: Date.now() } },
      titles: { ...prev.titles, [t.id]: t },
    }));
    writeHash(`#/watch/${encodeURIComponent(t.id)}/${ep}`);
    setPlayerTarget({ title: t, ep });
  };

  const runSearch = async (kw = query, flt = filters, append = false) => {
    setShelf('');
    const sp = new URLSearchParams();
    if (kw) sp.set('q', kw);
    for (const [k, v] of Object.entries(flt)) if (v) sp.set(k, v);
    const qs = sp.toString();
    writeHash(`#/browse${qs ? `?${qs}` : ''}`);
    const nextPage = append ? searchPage + 1 : 1;
    if (kw && !append) {
      setState((prev) => ({
        ...prev,
        terms: [kw, ...prev.terms.filter((s) => s.toLowerCase() !== kw.toLowerCase())].slice(0, 6),
      }));
    }
    if (flt.local) {
      const local = Array.from(catalogRef.current.values()).filter(
        (t) =>
          t.name.toLowerCase().includes(kw.toLowerCase()) &&
          Object.keys(state.sources).some((k) => k.startsWith(`${t.id}:`) && state.sources[k].length)
      );
      setResults(local);
      setSearchMore(false);
      setSearchNotice('');
      return;
    }
    setSearchLoading(true);
    setSearchNotice('');
    try {
      const res = await api.search({ keyword: kw, page: nextPage, ...flt });
      const reg = register(res.items || []);
      setSearchPage(nextPage);
      setResults((prev) => {
        if (!append) return reg;
        const map = new Map(prev.map((x) => [x.id, x]));
        for (const item of reg) map.set(item.id, item);
        return Array.from(map.values());
      });
      setSearchMore(Boolean(res.next));
      if (res.offline) setSearchNotice('Live search unavailable. Showing saved matches.');
    } catch {
      setSearchNotice('Search unavailable. Showing saved matches.');
      if (!append) {
        const fallback = Array.from(catalogRef.current.values()).filter((t) =>
          t.name.toLowerCase().includes(kw.toLowerCase())
        );
        setResults(fallback);
      }
      setSearchMore(false);
    } finally {
      setSearchLoading(false);
    }
  };

  const loadDay = async (dIdx: number) => {
    setDay(dIdx);
    if (scheduleCache[dIdx] !== undefined) return;
    try {
      const res = await api.schedule(dates[dIdx].getTime() / 1000, dates[dIdx + 1].getTime() / 1000);
      setScheduleCache((c) => ({ ...c, [dIdx]: res.items || [] }));
    } catch {
      setScheduleCache((c) => ({ ...c, [dIdx]: false }));
    }
  };

  const scrollRail = (id: string) => {
    const el = railRefs.current[id];
    if (el) el.scrollBy({ left: 420, behavior: 'smooth' });
  };

  const renderRailSection = (
    id: string,
    title: string,
    items: AnimeTitle[],
    variant: 'poster' | 'continue' = 'poster',
    onSeeAll?: () => void
  ) => {
    if (!items.length) return null;
    return (
      <section className="section" key={id}>
        <div className="section-head">
          <h2>{title}</h2>
          {onSeeAll && (
            <button type="button" className="smallbtn" onClick={onSeeAll}>
              See all ›
            </button>
          )}
        </div>
        <div className="rail-wrap">
          <div className="rail" ref={(el) => { railRefs.current[id] = el; }}>
            {items.map((t) => (
              <AnimeCard key={t.id} title={t} variant={variant} titleLang={state.titleLang} onOpen={openTitle} />
            ))}
          </div>
          {items.length > 3 && (
            <button
              type="button"
              className="rail-next"
              aria-label={`Scroll ${title}`}
              onClick={() => scrollRail(id)}
            >
              <Icon name="chevronRight" />
            </button>
          )}
        </div>
      </section>
    );
  };

  const renderFloatingTopbar = () => (
    <div className="floating-topbar">
      <form
        className="glass-search"
        onSubmit={(e) => {
          e.preventDefault();
          go('Browse');
          runSearch(query, filters, false);
        }}
      >
        <Icon name="search" />
        <input
          type="search"
          placeholder="Search anime, movies, shows..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </form>

      <div className="segmented-pill" role="tablist" aria-label="Content format">
        <button
          type="button"
          className={homeMode === 'Movies' ? 'active' : ''}
          onClick={() => {
            setHomeMode('Movies');
            if (page === 'Browse') {
              const next = { ...filters, 'term_type[]': 'Movie' };
              setFilters(next);
              runSearch(query, next, false);
            }
          }}
        >
          Movies
        </button>
        <button
          type="button"
          className={homeMode === 'Series' ? 'active' : ''}
          onClick={() => {
            setHomeMode('Series');
            if (page === 'Browse') {
              const next = { ...filters };
              delete next['term_type[]'];
              setFilters(next);
              runSearch(query, next, false);
            }
          }}
        >
          Series
        </button>
      </div>
    </div>
  );

  const renderHome = () => {
    const heroItem = heroList[hero] || heroList[0];
    const heroEp = heroItem ? firstEpisode(heroItem, state, catalogRef.current) : 1;
    const isHeroSaved = heroItem ? state.saved.includes(heroItem.id) : false;

    const continueItems = resumeList
      .filter((r) => (homeMode === 'Movies' ? isMovie(r.t) : !isMovie(r.t)))
      .map((r) => ({ t: r.t, ep: r.ep, p: r.p }));

    return (
      <div className="Home">
        {renderFloatingTopbar()}

        {heroItem && (
          <div className="hero-backdrop">
            <div className="hero-art">
              <img
                alt={heroItem.name}
                src={imgSrc(heroItem, true)}
                onError={(e) => {
                  const fallback = imgSrc(heroItem, false);
                  if (fallback && e.currentTarget.src !== fallback) {
                    e.currentTarget.src = fallback;
                  }
                }}
              />
            </div>

            <div
              className="hero-content"
              onPointerEnter={() => setHeroPaused(true)}
              onPointerLeave={() => setHeroPaused(false)}
            >
              <div className="trending-badge">
                <span>★</span> TOP TRENDING ANIME
              </div>
              <h1>{displayTitle(heroItem, state.titleLang)}</h1>
              <div className="hero-meta">
                <span>{heroItem.premiere || '2026'}</span>
                {heroItem.genre && <span>· {heroItem.genre}</span>}
                <span>· {heroItem.format || 'TV'}</span>
                <span>
                  · {[Number(heroItem.sub) > 0 ? 'SUB' : '', Number(heroItem.dub) > 0 ? 'DUB' : ''].filter(Boolean).join('/') || 'HD'}
                </span>
              </div>
              <p className="hero-desc">
                {heroItem.desc ||
                  'Stream trending anime episodes in crisp HD with instant sub/dub switching, resume tracking, and private episode notes.'}
              </p>
              <div className="hero-actions">
                <button
                  type="button"
                  className="btn-watch"
                  onClick={() => startPlay(heroItem, heroEp)}
                >
                  <Icon name="play" /> Watch Now
                </button>
                <button
                  type="button"
                  className={`btn-glass ${isHeroSaved ? 'saved' : ''}`}
                  onClick={() => toggleSave(heroItem)}
                >
                  {isHeroSaved ? '✓ In Watchlist' : '+ Watchlist'}
                </button>
                <button
                  type="button"
                  className="btn-info-circle"
                  aria-label="More info"
                  onClick={() => openTitle(heroItem.id, heroEp)}
                >
                  <Icon name="info" />
                </button>
              </div>
            </div>

            <div className="hero-pager">
              {heroList.map((x, i) => (
                <button key={x.id} type="button" aria-label={x.name} onClick={() => setHero(i)}>
                  <i className={i === hero ? 'lit' : ''} />
                </button>
              ))}
            </div>
          </div>
        )}

        {homeMsg && (
          <div className="feedmsg">
            <span>{homeMsg}</span>
            <button type="button" className="smallbtn" onClick={refreshHome}>
              Retry
            </button>
          </div>
        )}

        {continueItems.length > 0 && (
          <section className="section">
            <div className="section-head">
              <h2>Continue Watching</h2>
              <button
                type="button"
                className="smallbtn"
                onClick={() => { setLibTab('History'); go('My List'); }}
              >
                See all ›
              </button>
            </div>
            <div className="rail-wrap">
              <div className="rail" ref={(el) => { railRefs.current['continue'] = el; }}>
                {continueItems.map((item) => (
                  <AnimeCard
                    key={`cw-${item.t.id}-${item.ep}`}
                    title={item.t}
                    ep={item.ep}
                    progress={item.p}
                    variant="continue"
                    titleLang={state.titleLang}
                    onOpen={openTitle}
                  />
                ))}
              </div>
              {continueItems.length > 3 && (
                <button
                  type="button"
                  className="rail-next"
                  aria-label="Scroll Continue Watching"
                  onClick={() => scrollRail('continue')}
                >
                  <Icon name="chevronRight" />
                </button>
              )}
            </div>
          </section>
        )}

        {renderRailSection('trending', 'Trending Now', trendRows.slice(0, 14), 'poster', () => {
          setShelf('Trending Now');
          setResults(trendRows);
          go('Browse');
        })}

        {renderRailSection('latest', 'Latest Episodes', latestRows.slice(0, 14), 'poster', () => {
          setShelf('Latest Episodes');
          setResults(latestRows);
          go('Browse');
        })}

        {renderRailSection('suggestions', 'Recommended For You', suggestions.slice(0, 14), 'poster', () => {
          setShelf('Recommended');
          setResults(suggestions);
          go('Browse');
        })}

        {renderRailSection('upcoming', 'Upcoming', upcomingRows.slice(0, 14), 'poster', () => {
          setShelf('Upcoming');
          setResults(upcomingRows);
          go('Browse');
        })}

        {discoveryGroups.map((g, idx) =>
          renderRailSection(`disc-${idx}`, g.label, g.items, 'poster', () => {
            setShelf(g.label);
            setResults(g.items);
            go('Browse');
          })
        )}

        <div className="tail" ref={discoverySentinel}>
          {discoveryLast ? 'End of catalogue' : 'Loading more titles…'}
        </div>
      </div>
    );
  };

  const renderBrowse = () => {
    const hasFilter = Object.keys(filters).length > 0;
    const isSearching = Boolean(query || hasFilter || shelf);
    const filteredResults = results.filter((t) => {
      if (filters.exclude_watchlist && state.saved.includes(t.id)) return false;
      if (!filters['term_type[]'] && !filters.local) {
        return homeMode === 'Movies' ? isMovie(t) : !isMovie(t);
      }
      return true;
    });

    return (
      <div className="Browse">
        {renderFloatingTopbar()}
        <div className="finder">
          <div className="switch">
            <button type="button" className="chip" onClick={() => setSheet({ kind: 'filters' })}>
              Filters
            </button>
            <button type="button" className="chip" onClick={() => setSheet({ kind: 'moods' })}>
              Moods
            </button>
            <button
              type="button"
              className={`chip ${filters['language[]'] === 'sub' ? 'active' : ''}`}
              onClick={() => {
                const next = { ...filters, 'language[]': 'sub' };
                setFilters(next);
                runSearch(query, next, false);
              }}
            >
              Sub
            </button>
            <button
              type="button"
              className={`chip ${filters['language[]'] === 'dub' ? 'active' : ''}`}
              onClick={() => {
                const next = { ...filters, 'language[]': 'dub' };
                setFilters(next);
                runSearch(query, next, false);
              }}
            >
              Dub
            </button>
            {(hasFilter || shelf || query) && (
              <button
                type="button"
                className="chip"
                onClick={() => {
                  setQuery('');
                  setFilters({});
                  setShelf('');
                  setResults([]);
                }}
              >
                Clear ×
              </button>
            )}
          </div>
        </div>

        {!isSearching ? (
          <>
            {state.terms.length > 0 ? (
              <div className="terms">
                <h2>Recent searches</h2>
                {state.terms.map((term, i) => (
                  <div className="terms-row" key={term}>
                    <button
                      type="button"
                      className="term"
                      onClick={() => {
                        setQuery(term);
                        runSearch(term, filters, false);
                      }}
                    >
                      <Icon name="search" />
                      <span>{term}</span>
                    </button>
                    <button
                      type="button"
                      className="smallbtn"
                      onClick={() =>
                        setState((p) => ({ ...p, terms: p.terms.filter((_, idx) => idx !== i) }))
                      }
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="ask">
                What are you looking for?
                <small>Find your next anime by title, genre or season.</small>
              </div>
            )}

            {renderRailSection('browse-top', 'Top Anime', trendRows.slice(0, 12), 'poster')}
          </>
        ) : (
          <div className="page">
            {shelf && <h2>{shelf}</h2>}
            {searchNotice && <p className="hint">{searchNotice}</p>}
            {searchLoading && <p className="hint">Searching…</p>}
            <div className="grid">
              {filteredResults.map((t) => (
                <AnimeCard key={t.id} title={t} variant="poster" titleLang={state.titleLang} onOpen={openTitle} />
              ))}
            </div>
            {!filteredResults.length && !searchLoading && (
              <p className="hint">No matches. Try another title or filter.</p>
            )}
            {searchMore && (
              <div className="tail">
                <button
                  type="button"
                  className="ghost"
                  onClick={() => runSearch(query, filters, true)}
                >
                  Load more
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderDetail = () => {
    if (!selected) return null;
    const total = Math.max(selected.sub || 0, selected.dub || 0, episode, selected.total || 0, 1);
    const eps = Array.from({ length: Math.min(50, total - epRangeStart + 1) }, (_, i) => epRangeStart + i);
    const key = epKey(selected.id, episode);
    const p = state.progress[key];
    const customSources = state.sources[key] || [];
    const reaction = state.reactions[selected.id] || {};
    const isSaved = state.saved.includes(selected.id);
    const similar = [...ranked, ...latest, ...featured]
      .filter((x) => x.id !== selected.id)
      .slice(0, 10);

    return (
      <div className="Detail">
              <div className="detail-cover">
          {!playerTarget && state.autoTrailer !== false ? (
            <TrailerBanner
              animeId={selected.id}
              ep={episode}
              titleName={selected.titleEnglish || selected.name}
              trailerId={selected.trailerId}
              posterUrl={imgSrc(selected, true)}
              fallbackUrl={imgSrc(selected, false)}
              alt={displayTitle(selected, state.titleLang)}
              muted={trailerMuted}
            />
          ) : (
            <img alt={displayTitle(selected, state.titleLang)} src={imgSrc(selected, true)} />
          )}
          {!playerTarget && state.autoTrailer !== false && (
            <button
              type="button"
              className="trailer-mute-btn"
              aria-label={trailerMuted ? 'Unmute' : 'Mute'}
              onClick={() => setTrailerMuted((m) => !m)}
            >
              <Icon name={trailerMuted ? 'volumeOff' : 'volumeOn'} />
            </button>
          )}
          <div className="detail-hero-row">
            <div className="detail-poster">
              <img
                alt={displayTitle(selected, state.titleLang)}
                src={imgSrc(selected, false)}
              />
            </div>
            <div className="detail-info">
              <h1>{displayTitle(selected, state.titleLang)}</h1>
              <div className="facts">
                {[selected.premiere, selected.status, `${total} ${total === 1 ? 'episode' : 'episodes'}`]
                  .map((s) => (s || '').replace(/&nbsp;?/gi, ' ').trim())
                  .filter(Boolean)
                  .join('   •   ')}
              </div>
              <div className="tags">
                {[selected.format, Number(selected.sub) > 0 ? `Sub · ${selected.sub}` : '', Number(selected.dub) > 0 ? `Dub · ${selected.dub}` : '']
                  .filter(Boolean)
                  .map((tag) => (
                    <span className="tag" key={tag}>{tag}</span>
                  ))}
              </div>
              <div className="detail-actions">
                <button type="button" className="btn-watch" onClick={() => startPlay(selected, episode)}>
                  <Icon name="play" />
                  {p && p.pos && !p.done ? 'Resume' : 'Watch'} Ep {episode}
                </button>
                <button
                  type="button"
                  className={`btn-glass ${isSaved ? 'saved' : ''}`}
                  onClick={() => toggleSave(selected)}
                >
                  {isSaved ? '✓ In Watchlist' : '+ Watchlist'}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="page">
          {selected.genre && <p className="genre">{selected.genre}</p>}
          {selected.desc && (
            <>
              <p className={`desc ${synExpanded ? 'all' : ''}`}>{selected.desc}</p>
              {selected.desc.length > 135 && (
                <button type="button" className="smallbtn" onClick={() => setSynExpanded((v) => !v)}>
                  {synExpanded ? 'View less' : 'View more'}
                </button>
              )}
            </>
          )}

          {selected.seasons && selected.seasons.length > 1 && (
            <>
              <h2>Seasons</h2>
              <div className="switch">
                {selected.seasons.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`chip ${s.id === selected.id ? 'active' : ''}`}
                    onClick={() => openTitle(s.id, 1)}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            </>
          )}

          <div className="ephead">
            <h2>Episodes</h2>
            <span>{episode} / {total}</span>
          </div>
          <div className="ep-grid">
            {eps.map((n) => (
              <button
                key={n}
                type="button"
                className={`ep-btn ${n === episode ? 'chosen' : ''}`}
                onClick={() => {
                  setEpisode(n);
                  startPlay(selected, n);
                }}
              >
                Ep {n}
              </button>
            ))}
          </div>
          {(epRangeStart > 1 || epRangeStart + 49 < total) && (
            <div className="switch">
              {epRangeStart > 1 && (
                <button type="button" className="ghost small" onClick={() => setEpRangeStart((s) => Math.max(1, s - 50))}>
                  Previous 50
                </button>
              )}
              {epRangeStart + 49 < total && (
                <button type="button" className="ghost small" onClick={() => setEpRangeStart((s) => s + 50)}>
                  Next 50
                </button>
              )}
            </div>
          )}

          <div className="review">
            <h3>Your rating</h3>
            <div>
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  className="star"
                  onClick={() =>
                    setState((prev) => ({
                      ...prev,
                      reactions: {
                        ...prev.reactions,
                        [selected.id]: {
                          ...reaction,
                          stars: reaction.stars === n ? null : n,
                        },
                      },
                    }))
                  }
                >
                  {n <= (reaction.stars || 0) ? '★' : '☆'}
                </button>
              ))}
            </div>
            <h3 style={{ marginTop: 12 }}>How did it make you feel?</h3>
            <div className="switch" style={{ justifyContent: 'center' }}>
              {MOODS.slice(0, 5).map(([emoji, label], n) => (
                <button
                  key={label}
                  type="button"
                  className={`reaction ${reaction.feeling === n ? 'on' : ''}`}
                  onClick={() =>
                    setState((prev) => ({
                      ...prev,
                      reactions: {
                        ...prev.reactions,
                        [selected.id]: {
                          ...reaction,
                          feeling: reaction.feeling === n ? null : n,
                        },
                      },
                    }))
                  }
                >
                  <b>{emoji}</b>
                  {label}
                </button>
              ))}
            </div>
          </div>

          <CommentsSection animeId={selected.id} userName={state.name} />
        </div>

        {renderRailSection('similar', 'More Like This', similar, 'poster')}
      </div>
    );
  };

  const renderMyList = () => {
    const favCards = state.saved
      .map((id) => catalogRef.current.get(id) || state.titles[id])
      .filter(Boolean) as AnimeTitle[];

    return (
      <div className="page">
        <h1 className="page-title">Watchlist & History</h1>
        <div className="switch">
          {(['Favourites', 'History'] as const).map((tabName) => (
            <button
              key={tabName}
              type="button"
              className={`chip ${libTab === tabName ? 'active' : ''}`}
              onClick={() => setLibTab(tabName)}
            >
              {tabName}
            </button>
          ))}
        </div>
        {libTab === 'Favourites' ? (
          favCards.length ? (
            <div className="grid">
              {favCards.map((t) => (
                <AnimeCard key={t.id} title={t} variant="poster" onOpen={openTitle} />
              ))}
            </div>
          ) : (
            <div className="empty">
              <h3>Your watchlist is empty</h3>
              <p>Tap + Watchlist on a title or in the player to save it here.</p>
              <button type="button" className="ghost" onClick={() => go('Home')}>Explore titles</button>
            </div>
          )
        ) : history.length ? (
          <div className="grid">
            {history.map((r) => (
              <AnimeCard
                key={`${r.t.id}-${r.ep}`}
                title={r.t}
                ep={r.ep}
                progress={r.p}
                variant="continue"
                showCaption
                titleLang={state.titleLang}
                onOpen={openTitle}
              />
            ))}
          </div>
        ) : (
          <div className="empty">
            <h3>No viewing history yet</h3>
            <p>Play an episode to start your history.</p>
            <button type="button" className="ghost" onClick={() => go('Home')}>Explore titles</button>
          </div>
        )}
      </div>
    );
  };

  const renderSchedule = () => {
    const rows = scheduleCache[day];
    return (
      <div className="page">
        <h1 className="page-title">Airing Schedule</h1>
        <p className="hint">AniList · Local airing times</p>
        <div className="days">
          {dates.slice(0, 7).map((d, i) => (
            <button
              key={i}
              type="button"
              className={`day ${i === day ? 'active' : ''}`}
              onClick={() => loadDay(i)}
            >
              {d.toLocaleDateString('en', { weekday: 'short' })}
              <b>{d.getDate()}</b>
            </button>
          ))}
        </div>
        {rows === false ? (
          <button
            type="button"
            className="ghost"
            onClick={() => {
              setScheduleCache((c) => { const n = { ...c }; delete n[day]; return n; });
              loadDay(day);
            }}
          >
            Retry schedule
          </button>
        ) : !rows ? (
          <p className="hint">Loading air times…</p>
        ) : !rows.length ? (
          <p className="hint">No releases listed.</p>
        ) : (
          rows.map((r, i) => (
            <button
              key={`${r.name}-${r.ep}-${i}`}
              type="button"
              className="listrow"
              onClick={() => {
                setQuery(r.name);
                setFilters({});
                go('Browse');
                runSearch(r.name, {}, false);
              }}
            >
              <span className="badge">
                {new Date(r.time * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}
              </span>
              <img src={r.img} alt="" />
              <span className="grow">
                <strong>{r.name}</strong>
                <small>Episode {r.ep}</small>
              </span>
            </button>
          ))
        )}
      </div>
    );
  };

  const renderProfile = () => {
    const fav = state.saved
      .map((id) => catalogRef.current.get(id) || state.titles[id])
      .filter(Boolean) as AnimeTitle[];
    const coverTitle = fav.find((x) => x.id === state.cover) || fav[0] || history[0]?.t || featured[1] || featured[0];
    const uniqueShows = new Set(history.map((x) => x.t.id)).size;
    const finished = history.filter((x) => x.p.done).length;

    return (
      <div className="Profile">
        <div className="portrait">
          {coverTitle && <img src={imgSrc(coverTitle, true)} alt="" />}
          <button type="button" className="icon-btn" aria-label="Settings" onClick={() => setSheet({ kind: 'settings' })}>
            <Icon name="gear" />
          </button>
        </div>

        <div className="identityCard">
          <button type="button" className="face" onClick={() => setSheet({ kind: 'cover' })}>
            {coverTitle && <img src={imgSrc(coverTitle)} alt="" />}
          </button>
          <h1>{state.name}</h1>
          <small className="hint">{authUser ? `${authUser.email} · ${syncLabel}` : 'Guest profile · Saved locally'}</small>

          <div className="numbers">
            <button type="button" className="stat" onClick={() => { setLibTab('Favourites'); go('My List'); }}>
              <b>{fav.length}</b>Saved
            </button>
            <button type="button" className="stat" onClick={() => { setLibTab('History'); go('My List'); }}>
              <b>{uniqueShows}</b>Shows
            </button>
            <button type="button" className="stat" onClick={() => { setLibTab('History'); go('My List'); }}>
              <b>{finished}</b>Finished
            </button>
          </div>

          <div className="shortcuts">
            <button type="button" className="primary small" onClick={() => { setAuthError(''); setSheet({ kind: 'account' }); }}>
              {authUser ? 'Account' : 'Sign in'}
            </button>
            <button type="button" className="ghost small" onClick={() => go('Schedule')}>
              Schedule
            </button>
            <button type="button" className="ghost small" onClick={() => { setLibTab('History'); go('My List'); }}>
              History
            </button>
            <button
              type="button"
              className="ghost small"
              onClick={() => {
                const next = { local: '1' };
                setFilters(next);
                go('Browse');
                runSearch('', next, false);
              }}
            >
              Playable
            </button>
            <button type="button" className="ghost small" onClick={() => setSheet({ kind: 'settings' })}>
              Settings
            </button>
          </div>
        </div>

        {renderRailSection('profile-fav', 'Watchlist', fav.slice(0, 12), 'poster')}

        <p className="credit">AneTIVI 1.1 · Web Edition</p>
      </div>
    );
  };

  const avatarSrc = imgSrc(
    state.saved.map((id) => catalogRef.current.get(id) || state.titles[id]).find(Boolean) || featured[0]
  ) || '/art/feature0.jpg';

  return (
    <div className="app-shell">
      {page !== 'Detail' && (
        <nav id="nav" aria-label="Main navigation">
          <button
            type="button"
            className={`nav-btn ${page === 'Profile' ? 'current' : ''}`}
            aria-label="Profile"
            onClick={() => go('Profile')}
          >
            <Icon name="Profile" />
          </button>

          <button
            type="button"
            className={`nav-btn ${page === 'Home' ? 'current' : ''}`}
            aria-label="Home"
            onClick={() => go('Home')}
          >
            <Icon name="Home" />
          </button>
          <button
            type="button"
            className={`nav-btn ${page === 'Browse' ? 'current' : ''}`}
            aria-label="Search"
            onClick={() => go('Browse')}
          >
            <Icon name="search" />
          </button>
          <button
            type="button"
            className={`nav-btn ${page === 'My List' && libTab === 'History' ? 'current' : ''}`}
            aria-label="History"
            onClick={() => { setLibTab('History'); setPage('My List'); writeHash('#/list/history'); window.scrollTo(0, 0); }}
          >
            <Icon name="history" />
          </button>
          <button
            type="button"
            className={`nav-btn ${page === 'My List' && libTab === 'Favourites' ? 'current' : ''}`}
            aria-label="Bookmarks"
            onClick={() => { setLibTab('Favourites'); setPage('My List'); writeHash('#/list/favourites'); window.scrollTo(0, 0); }}
          >
            <Icon name="bookmark" />
          </button>
          <button
            type="button"
            className={`nav-btn ${page === 'Schedule' ? 'current' : ''}`}
            aria-label="Schedule"
            onClick={() => go('Schedule')}
          >
            <Icon name="calendar" />
          </button>
          <button
            type="button"
            className="nav-btn"
            aria-label="Settings"
            onClick={() => setSheet({ kind: 'settings' })}
          >
            <Icon name="gear" />
          </button>
        </nav>
      )}

      {page === 'Detail' && (
        <header className="backbar">
          <button type="button" className="icon-btn" aria-label="Back" onClick={() => go(previous)}>
            <Icon name="back" />
          </button>
        </header>
      )}

      <main className={`main-content ${page === 'Detail' ? 'is-detail' : ''}`}>
        {page === 'Home' && renderHome()}
        {page === 'Browse' && renderBrowse()}
        {page === 'Detail' && renderDetail()}
        {page === 'Schedule' && renderSchedule()}
        {page === 'My List' && renderMyList()}
        {page === 'Profile' && renderProfile()}
      </main>

      {sheet && (
        <div id="sheet" onClick={(e) => { if (e.target === e.currentTarget) setSheet(null); }}>
          <div className="modal">
            <div className="section-head" style={{ padding: '0 0 10px' }}>
              <h2>
                {sheet.kind === 'moods' && 'How do you feel?'}
                {sheet.kind === 'filters' && 'Search filters'}
                {sheet.kind === 'settings' && 'Settings'}
                {sheet.kind === 'account' && (authUser ? 'Your account' : authMode === 'login' ? 'Sign in' : 'Create account')}
                {sheet.kind === 'about' && 'App details'}
                {sheet.kind === 'cover' && 'Profile artwork'}
                {sheet.kind === 'source' && 'Add a video'}
              </h2>
              <button type="button" className="smallbtn" onClick={() => setSheet(null)}>Close</button>
            </div>

            {sheet.kind === 'moods' && (
              <div className="moods">
                {MOODS.map(([emoji, label, genreName]) => (
                  <button
                    key={label}
                    type="button"
                    className="mood"
                    onClick={() => {
                      const match = (fields['genre[]'] || []).find(
                        ([, gLabel]) => gLabel.toLowerCase() === genreName.toLowerCase()
                      );
                      setSheet(null);
                      if (!match) return showToast('Genre unavailable');
                      const next = { 'genre[]': match[0], sort: 'most-viewed' };
                      setQuery('');
                      setFilters(next);
                      go('Browse');
                      runSearch('', next, false);
                    }}
                  >
                    <b>{emoji}</b>
                    {label}
                  </button>
                ))}
              </div>
            )}

            {sheet.kind === 'filters' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = Object.fromEntries(new FormData(e.currentTarget).entries()) as Record<string, string>;
                  for (const k of Object.keys(fd)) if (!fd[k]) delete fd[k];
                  setFilters(fd);
                  setSheet(null);
                  runSearch(query, fd, false);
                }}
              >
                <div className="filtergrid">
                  {Object.entries(fields).map(([k, opts]) => (
                    <label className="field" key={k}>
                      {k.replace('[]', '').replace('_', ' ')}
                      <select name={k} defaultValue={filters[k] || ''}>
                        <option value="">Any</option>
                        {opts.map(([val, label]) => (
                          <option key={val} value={val}>{label}</option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
                <button className="primary" type="submit" style={{ marginTop: 12, width: '100%' }}>
                  Apply filters
                </button>
              </form>
            )}

            {sheet.kind === 'settings' && (
              <>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const fd = Object.fromEntries(new FormData(e.currentTarget).entries()) as Record<string, string>;
                    setState((prev) => ({
                      ...prev,
                      name: fd.name.trim().slice(0, 30) || 'Guest',
                      theme: fd.theme === 'light' ? 'light' : 'dark',
                      titleLang: fd.titleLang === 'japanese' ? 'japanese' : 'english',
                      defaultAudio: fd.defaultAudio === 'DUB' ? 'DUB' : 'SUB',
                      autoNext: fd.autoNext === 'on',
                      autoTrailer: fd.autoTrailer === 'on',
                      autoCaptions: fd.autoCaptions === 'on',
                      heroIntervalSec: Number(fd.heroIntervalSec ?? 2),
                      quality: fd.quality || '720',
                    }));
                    setSheet(null);
                    showToast('Settings saved');
                  }}
                >
                  <label className="field">
                    Display name
                    <input name="name" defaultValue={state.name} />
                  </label>
                  <div className="filtergrid">
                    <label className="field">
                      Anime Title Language
                      <select name="titleLang" defaultValue={state.titleLang || 'english'}>
                        <option value="english">English</option>
                        <option value="japanese">Japanese</option>
                      </select>
                    </label>
                    <label className="field">
                      Default Audio
                      <select name="defaultAudio" defaultValue={state.defaultAudio || 'SUB'}>
                        <option value="SUB">SUB (Japanese)</option>
                        <option value="DUB">DUB (English)</option>
                      </select>
                    </label>
                    <label className="field">
                      Appearance
                      <select name="theme" defaultValue={state.theme}>
                        <option value="dark">Dark</option>
                        <option value="light">Light</option>
                      </select>
                    </label>
                    <label className="field">
                      Preferred quality
                      <select name="quality" defaultValue={state.quality}>
                        {['360', '480', '720', '1080'].map((q) => (
                          <option key={q} value={q}>{q}p</option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      Hero Carousel Speed
                      <select name="heroIntervalSec" defaultValue={String(state.heroIntervalSec ?? 2)}>
                        <option value="2">Fast (2s)</option>
                        <option value="4">Normal (4s)</option>
                        <option value="6">Slow (6s)</option>
                        <option value="0">Paused</option>
                      </select>
                    </label>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10, margin: '14px 0' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5 }}>
                      <input type="checkbox" name="autoNext" defaultChecked={state.autoNext !== false} />
                      Auto-play next episode
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5 }}>
                      <input type="checkbox" name="autoTrailer" defaultChecked={state.autoTrailer !== false} />
                      Auto-play banner trailer preview
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5 }}>
                      <input type="checkbox" name="autoCaptions" defaultChecked={state.autoCaptions !== false} />
                      Auto-enable English subtitles for SUB
                    </label>
                  </div>
                  <button className="primary" type="submit" style={{ width: '100%', marginTop: 6 }}>
                    Save settings
                  </button>
                </form>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
                  <button
                    type="button"
                    className="ghost small"
                    onClick={() => {
                      setState((prev) => ({ ...prev, recent: {}, progress: {} }));
                      showToast('Watch history cleared');
                    }}
                  >
                    Clear history
                  </button>
                  <button
                    type="button"
                    className="ghost small"
                    onClick={() => {
                      setState((prev) => ({ ...prev, saved: [] }));
                      showToast('Watchlist cleared');
                    }}
                  >
                    Clear watchlist
                  </button>
                  <button
                    type="button"
                    className="ghost small"
                    onClick={() => {
                      setState((prev) => ({
                        ...prev,
                        theme: 'dark',
                        titleLang: 'english',
                        quality: '720',
                        defaultAudio: 'SUB',
                        autoNext: true,
                        autoTrailer: true,
                        autoCaptions: true,
                        heroIntervalSec: 2,
                      }));
                      setSheet(null);
                      showToast('Settings reset to defaults');
                    }}
                  >
                    Reset settings
                  </button>
                </div>
                <button type="button" className="smallbtn" style={{ marginTop: 14 }} onClick={() => setSheet({ kind: 'about' })}>
                  Know your developer
                </button>
              </>
            )}

            {sheet.kind === 'account' && (
              authUser ? (
                <div>
                  <p><strong>{authUser.name}</strong></p>
                  <p className="hint">{authUser.email}</p>
                  <p className="hint">{syncLabel}</p>
                  <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
                    <button
                      type="button"
                      className="primary"
                      onClick={() => {
                        setSyncLabel('Syncing…');
                        api.syncUser(state)
                          .then(() => { setSyncLabel(`Synced · ${new Date().toLocaleTimeString()}`); showToast('Database synced'); })
                          .catch(() => setSyncLabel('Sync failed'));
                      }}
                    >
                      Sync now
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      onClick={async () => {
                        await api.logout().catch(() => {});
                        setAuthUser(null);
                        setState({ ...DEFAULT_STATE, theme: state.theme, titleLang: state.titleLang });
                        setSyncLabel('Local browser storage');
                        setSheet(null);
                        showToast('Signed out');
                      }}
                    >
                      Sign out
                    </button>
                  </div>
                </div>
              ) : (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setAuthError('');
                    const fd = Object.fromEntries(new FormData(e.currentTarget).entries()) as Record<string, string>;
                    try {
                      const res = authMode === 'register'
                        ? await api.register({ email: fd.email, password: fd.password, name: fd.name || undefined })
                        : await api.login({ email: fd.email, password: fd.password });
                      if (res.user) {
                        setAuthUser(res.user);
                        skipNextSyncRef.current = true;
                        if (authMode === 'register') {
                          // Fresh account: strictly empty history, bookmarks, notes, and continue watching
                          setState({ ...DEFAULT_STATE, theme: state.theme, titleLang: state.titleLang, name: res.user.name || 'Viewer' });
                        } else {
                          // Returning user: load strictly their saved database state (no guest data mixed in)
                          const dbData = res.data && typeof res.data === 'object' ? (res.data as Partial<AppState>) : {};
                          setState({ ...DEFAULT_STATE, ...dbData, name: res.user.name || dbData.name || 'Viewer' });
                        }
                        setSyncLabel(`Synced · ${res.user.email}`);
                        setSheet(null);
                        showToast(authMode === 'register' ? 'Fresh account created!' : 'Welcome back — data loaded!');
                      }
                    } catch (err) {
                      setAuthError(err instanceof Error ? err.message : 'Authentication failed');
                    }
                  }}
                >
                  {authMode === 'register' && (
                    <label className="field">
                      Display name
                      <input name="name" placeholder="Your name" defaultValue={state.name === 'Guest' ? '' : state.name} />
                    </label>
                  )}
                  <label className="field">
                    Email
                    <input name="email" type="email" required placeholder="you@example.com" />
                  </label>
                  <label className="field">
                    Password
                    <input name="password" type="password" required minLength={6} placeholder="At least 6 characters" />
                  </label>
                  {authError && <p style={{ color: '#ff6b81', fontSize: 13 }}>{authError}</p>}
                  <button className="primary" type="submit" style={{ width: '100%', marginTop: 10 }}>
                    {authMode === 'login' ? 'Sign in' : 'Create account'}
                  </button>
                  <button
                    type="button"
                    className="smallbtn"
                    style={{ marginTop: 12, display: 'block', marginInline: 'auto' }}
                    onClick={() => { setAuthError(''); setAuthMode(authMode === 'login' ? 'register' : 'login'); }}
                  >
                    {authMode === 'login' ? 'Need an account? Create one' : 'Already have an account? Sign in'}
                  </button>
                </form>
              )
            )}

            {sheet.kind === 'about' && (
              <div>
                <p><strong>App name:</strong> AneTIVI</p>
                <p><strong>Developing company:</strong> Xylon Media Corp Ltd</p>
                <p><strong>App version:</strong> 1.1 (Build 17 · Web Edition)</p>
                <button type="button" className="ghost" onClick={() => setSheet({ kind: 'settings' })}>
                  Back to settings
                </button>
              </div>
            )}

            {sheet.kind === 'cover' && (
              <div className="grid">
                {state.saved.map((id) => {
                  const t = catalogRef.current.get(id) || state.titles[id];
                  if (!t) return null;
                  return (
                    <button
                      key={id}
                      type="button"
                      className="card card-poster"
                      onClick={() => {
                        setState((p) => ({ ...p, cover: id }));
                        setSheet(null);
                      }}
                    >
                      <div className="cover">
                        <img src={imgSrc(t)} alt="" />
                      </div>
                      <div className="card-caption">
                        <strong>{t.name}</strong>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {sheet.kind === 'source' && selected && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = Object.fromEntries(new FormData(e.currentTarget).entries()) as Record<string, string>;
                  if (!fd.uri?.startsWith('https://')) {
                    showToast('Enter a direct HTTPS video URL or choose a local file');
                    return;
                  }
                  const k = epKey(selected.id, episode);
                  const srcObj: VideoSource = {
                    version: fd.version || 'Original',
                    server: fd.server || new URL(fd.uri).hostname,
                    quality: fd.quality || 'Source default',
                    uri: fd.uri,
                  };
                  setState((p) => ({
                    ...p,
                    sources: { ...p.sources, [k]: [...(p.sources[k] || []), srcObj] },
                  }));
                  setSheet(null);
                  showToast('Video added');
                }}
              >
                <label className="field">
                  Version
                  <select name="version" defaultValue="Original">
                    <option value="Original">Original</option>
                    <option value="Sub">Sub</option>
                    <option value="Dub">Dub</option>
                  </select>
                </label>
                <label className="field">
                  Server or file label
                  <input name="server" placeholder="e.g. Direct CDN" />
                </label>
                <label className="field">
                  Quality label
                  <input name="quality" defaultValue="Source default" />
                </label>
                <label className="field">
                  Direct HTTPS video or HLS URL
                  <input name="uri" type="url" placeholder="https://example.com/master.m3u8" />
                </label>
                <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
                  <button className="primary" type="submit">Save stream</button>
                  <label className="ghost" style={{ cursor: 'pointer' }}>
                    Choose local file
                    <input
                      type="file"
                      accept="video/*"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file || !selected) return;
                        const k = epKey(selected.id, episode);
                        const srcObj: VideoSource = {
                          version: 'Original',
                          server: file.name,
                          quality: 'Local file',
                          uri: URL.createObjectURL(file),
                        };
                        setState((p) => ({
                          ...p,
                          sources: { ...p.sources, [k]: [...(p.sources[k] || []), srcObj] },
                        }));
                        setSheet(null);
                        showToast('Local video added');
                      }}
                    />
                  </label>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {playerTarget && (
        <PlayerModal
          title={playerTarget.title}
          episode={playerTarget.ep}
          titleLang={state.titleLang}
          defaultAudio={state.defaultAudio}
          autoNext={state.autoNext}
          autoCaptions={state.autoCaptions}
          userName={state.name}
          initialRoomCode={playerTarget.roomCode}
          customSources={state.sources[epKey(playerTarget.title.id, playerTarget.ep)] || []}
          initialProgress={state.progress[epKey(playerTarget.title.id, playerTarget.ep)]}
          saved={state.saved.includes(playerTarget.title.id)}
          notes={state.notes[epKey(playerTarget.title.id, playerTarget.ep)] || []}
          noteStars={state.noteStars[epKey(playerTarget.title.id, playerTarget.ep)] || 0}
          onClose={() => {
            const t = playerTarget.title;
            const ep = playerTarget.ep;
            setPlayerTarget(null);
            if (page === 'Detail') writeHash(`#/anime/${encodeURIComponent(t.id)}?ep=${ep}`);
            else writeHash('#/home');
          }}
          onEpisodeChange={(ep) => {
            setEpisode(ep);
            writeHash(`#/watch/${encodeURIComponent(playerTarget.title.id)}/${ep}`);
            setPlayerTarget({ title: playerTarget.title, ep });
          }}
          onToggleSave={() => toggleSave(playerTarget.title)}
          onSaveProgress={(k, prog) =>
            setState((p) => ({ ...p, progress: { ...p.progress, [k]: prog } }))
          }
          onSaveNotes={(k, notesList) =>
            setState((p) => ({ ...p, notes: { ...p.notes, [k]: notesList } }))
          }
          onSaveStars={(k, stars) =>
            setState((p) => ({ ...p, noteStars: { ...p.noteStars, [k]: stars } }))
          }
          onAddSource={(ep, source) => {
            const k = epKey(playerTarget.title.id, ep);
            setState((p) => ({
              ...p,
              sources: { ...p.sources, [k]: [...(p.sources[k] || []), source] },
            }));
          }}
        />
      )}

      {toastMsg && <div id="toast">{toastMsg}</div>}
    </div>
  );
};
