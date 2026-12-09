import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import type { User } from 'firebase/auth';
import { PopulationGlobe } from './components/PopulationGlobe';
import {
  ChatRequestItem,
  GlobeBroadcastHud,
  YouTubeConnectionSummary,
} from './components/GlobeBroadcastHud';
import YouTubeConnectPage, {
  LocalNoKeyStatus,
} from './pages/YouTubeConnectPage';
import Dashboard from './pages/Dashboard';
import { COUNTRIES_DATA, CountryData } from './data/countriesPopulation';
import {
  getCountrySnapshotAt,
  getWorldSnapshotAt,
} from './lib/populationClock';
import { matchCountryFromMessage } from './lib/countryMatcher';
import { trackPageVisit } from './lib/visitorTracker';
import {
  DEFAULT_FIREBASE_LIVE_CONFIG,
  FirebaseLiveConfig,
  isCloudWorkerAlive,
  subscribeAuthUser,
  subscribeLiveChatQueue,
  subscribeLiveStreamConfig,
} from './lib/firebaseLiveBridge';

type AppRoute = 'globe' | 'connect' | 'dashboard';

const DEFAULT_LOCAL_STATUS: LocalNoKeyStatus = {
  connected: false,
  videoId: '',
  broadcastTitle: '',
  channelTitle: '',
  connectedAt: null,
  pollingIntervalMs: 3500,
  lastError: null,
  dwellSeconds: 9,
  cooldownSeconds: 20,
  showChatTicker: true,
};

// Curated global tour order spanning all continents when Auto Tour is enabled
const TOUR_COUNTRY_ISOS = [
  '356', '840', '156', '076', '566', '392', '360', '276', '586', '826',
  '250', '484', '818', '036', '643', '410', '792', '710', '124', '032',
];

function parseRouteFromLocation(): AppRoute {
  try {
    const pathname = window.location.pathname.toLowerCase().replace(/\/+$/, '');
    const hash = window.location.hash.toLowerCase().replace(/\/+$/, '');
    const params = new URLSearchParams(window.location.search);
    const pageParam = (params.get('page') || params.get('view') || '').toLowerCase();

    if (
      pathname === '/dashboard' ||
      pathname.endsWith('/dashboard') ||
      hash === '#/dashboard' ||
      hash === '#dashboard' ||
      pageParam === 'dashboard'
    ) {
      return 'dashboard';
    }

    if (
      pathname === '/connect' ||
      pathname === '/youtube-live' ||
      pathname === '/setup' ||
      hash === '#/connect' ||
      hash === '#connect' ||
      pageParam === 'connect'
    ) {
      return 'connect';
    }
  } catch {
    // Fallback to main globe view
  }
  return 'globe';
}

function isObsCleanModeParam(): boolean {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('obs') === '1' || params.get('clean') === '1';
  } catch {
    return false;
  }
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() => parseRouteFromLocation());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [authUser, setAuthUser] = useState<User | null>(null);

  // Globe & Broadcast state
  const [focusedCountry, setFocusedCountry] = useState<CountryData | null>(null);
  const [activeRequest, setActiveRequest] = useState<ChatRequestItem | null>(null);
  const [queue, setQueue] = useState<ChatRequestItem[]>([]);
  const [recentMatches, setRecentMatches] = useState<ChatRequestItem[]>([]);
  const [autoRotate, setAutoRotate] = useState<boolean>(true);
  const [demoTour, setDemoTour] = useState<boolean>(() => isObsCleanModeParam());
  const [controlsCollapsed, setControlsCollapsed] = useState<boolean>(() => isObsCleanModeParam());
  const [resetSignal, setResetSignal] = useState<number>(0);
  const [dwellStartedAt, setDwellStartedAt] = useState<number>(0);

  // Dual live source states: Firebase Cloud Bridge + optional local preview proxy
  const [firebaseConfig, setFirebaseConfig] = useState<FirebaseLiveConfig>(
    DEFAULT_FIREBASE_LIVE_CONFIG
  );
  const [localStatus, setLocalStatus] = useState<LocalNoKeyStatus>(DEFAULT_LOCAL_STATUS);

  // Deduplication, mount timestamp (ignore stale old Firestore messages on initial load), and cooldown tracking
  const mountTimestampRef = useRef<number>(Date.now() - 8000);
  const seenMsgIdsRef = useRef<Set<string>>(new Set());
  const lastCountryTriggeredRef = useRef<Map<string, number>>(new Map());
  const tourIndexRef = useRef<number>(0);

  const effectiveDwellSeconds = firebaseConfig.dwellSeconds || localStatus.dwellSeconds || 9;
  const effectiveCooldownSeconds =
    typeof firebaseConfig.cooldownSeconds === 'number'
      ? firebaseConfig.cooldownSeconds
      : localStatus.cooldownSeconds;

  const navigateTo = useCallback((target: AppRoute) => {
    setRoute(target);
    try {
      const nextPath =
        target === 'connect' ? '/connect' : target === 'dashboard' ? '/dashboard' : '/';
      if (window.location.pathname !== nextPath) {
        window.history.pushState({ route: target }, '', nextPath);
      }
    } catch {
      // Ignore in sandboxed frames
    }
  }, []);

  useEffect(() => {
    const onPopState = () => setRoute(parseRouteFromLocation());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Firebase Auth listener
  useEffect(() => {
    return subscribeAuthUser((u) => setAuthUser(u));
  }, []);

  // Track visitor analytics for all public pages (excluding secret dashboard)
  useEffect(() => {
    if (route === 'dashboard') return;
    if (route === 'connect') {
      void trackPageVisit('/connect', 'YouTube Live Cloud Setup').catch(() => {});
    } else {
      void trackPageVisit('/', 'Live World Population Globe').catch(() => {});
    }
  }, [route]);

  // Real-time Firebase Firestore LiveStreamConfig subscription (works on Firebase Hosting & GitHub Actions Chromium!)
  useEffect(() => {
    return subscribeLiveStreamConfig((cfg) => {
      setFirebaseConfig(cfg);
      if (isObsCleanModeParam()) {
        setDemoTour(cfg.autoTour);
      }
    });
  }, []);

  // Enqueue helper shared by both Firebase Firestore bridge & local zero-key preview proxy
  const enqueueIncomingMessages = useCallback(
    (
      incoming: Array<{
        id: string;
        authorName: string;
        authorAvatar?: string;
        messageText: string;
        createdAtMs?: number;
      }>
    ) => {
      const newRequests: ChatRequestItem[] = [];
      const now = Date.now();
      const cooldownMs = effectiveCooldownSeconds * 1000;

      for (const msg of incoming) {
        if (!msg?.id || seenMsgIdsRef.current.has(msg.id)) continue;
        // Skip historical Firestore chat logs older than page mount
        if (typeof msg.createdAtMs === 'number' && msg.createdAtMs < mountTimestampRef.current) {
          seenMsgIdsRef.current.add(msg.id);
          continue;
        }
        seenMsgIdsRef.current.add(msg.id);
        if (seenMsgIdsRef.current.size > 4000) {
          const oldest = seenMsgIdsRef.current.values().next().value;
          if (oldest) seenMsgIdsRef.current.delete(oldest);
        }

        const matchedCountry = matchCountryFromMessage(msg.messageText);
        if (!matchedCountry) continue;

        const lastTs = lastCountryTriggeredRef.current.get(matchedCountry.isoNumeric) || 0;
        if (cooldownMs > 0 && now - lastTs < cooldownMs) continue;
        lastCountryTriggeredRef.current.set(matchedCountry.isoNumeric, now);

        newRequests.push({
          id: msg.id,
          country: matchedCountry,
          authorName: msg.authorName || 'YouTube Viewer',
          authorAvatar: msg.authorAvatar || '',
          messageText: msg.messageText,
          source: 'youtube',
          timestamp: now,
        });
      }

      if (newRequests.length > 0) {
        setQueue((prev) => [...prev, ...newRequests].slice(0, 40));
      }
    },
    [effectiveCooldownSeconds]
  );

  // Real-time Firebase Firestore LiveChatQueue subscription (Zero API key comments bridged by GitHub Actions!)
  useEffect(() => {
    return subscribeLiveChatQueue((events) => {
      enqueueIncomingMessages(
        events.map((ev) => ({
          id: ev.messageId || ev.docId,
          authorName: ev.authorName,
          authorAvatar: ev.authorAvatar,
          messageText: ev.messageText,
          createdAtMs: ev.createdAtMs,
        }))
      );
    });
  }, [enqueueIncomingMessages]);

  // Check optional local Express preview backend status (gracefully skipped on Firebase Hosting static build)
  useEffect(() => {
    let mounted = true;
    fetch('/api/youtube/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (mounted && data && typeof data.connected === 'boolean') {
          setLocalStatus((prev) => ({ ...prev, ...data }));
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  // Poll local zero-key preview proxy ONLY when connected in preview mode
  useEffect(() => {
    if (!localStatus.connected) return;

    let cancelled = false;
    let pollTimeout = 0;

    const pollOnce = async () => {
      if (cancelled) return;
      let nextDelay = localStatus.pollingIntervalMs || 3500;
      try {
        const res = await fetch('/api/youtube/poll');
        const data = await res.json().catch(() => ({}));
        if (typeof data.pollingIntervalMs === 'number') {
          nextDelay = Math.max(2000, Math.min(15000, data.pollingIntervalMs));
        }
        if (data.connected === false) {
          setLocalStatus((prev) => ({ ...prev, connected: false }));
          return;
        }
        if (Array.isArray(data.messages) && data.messages.length > 0) {
          enqueueIncomingMessages(data.messages);
        }
      } catch {
        nextDelay = 6000;
      }
      if (!cancelled) {
        pollTimeout = window.setTimeout(pollOnce, nextDelay);
      }
    };

    pollTimeout = window.setTimeout(pollOnce, 1200);
    return () => {
      cancelled = true;
      clearTimeout(pollTimeout);
    };
  }, [localStatus.connected, localStatus.pollingIntervalMs, enqueueIncomingMessages]);

  // Real-time live population tick (500ms interval)
  useEffect(() => {
    if (route !== 'globe') return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(timer);
  }, [route]);

  // Keyboard shortcuts: 'H' hides/shows controls for clean OBS/GitHub capture; Escape resets view
  useEffect(() => {
    if (route !== 'globe') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'h' || e.key === 'H') {
        setControlsCollapsed((v) => !v);
      } else if (e.key === 'Escape') {
        setFocusedCountry(null);
        setActiveRequest(null);
        setResetSignal((s) => s + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [route]);

  const focusCountryRequest = useCallback((req: ChatRequestItem) => {
    setFocusedCountry(req.country);
    setActiveRequest(req);
    setDwellStartedAt(Date.now());
    setRecentMatches((prev) => [req, ...prev.filter((p) => p.id !== req.id)].slice(0, 20));
  }, []);

  const handleManualSelect = useCallback(
    (
      country: CountryData,
      source: 'manual' | 'simulator' = 'manual',
      author = 'Host Control',
      msg?: string
    ) => {
      focusCountryRequest({
        id: `${source}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        country,
        authorName: author,
        messageText: msg || country.name,
        source,
        timestamp: Date.now(),
      });
    },
    [focusCountryRequest]
  );

  const handleResetView = useCallback(() => {
    setFocusedCountry(null);
    setActiveRequest(null);
    setDemoTour(false);
    setDwellStartedAt(0);
    setResetSignal((s) => s + 1);
  }, []);

  // Queue & Auto-Tour Scheduler
  const dwellMs = Math.max(3, effectiveDwellSeconds) * 1000;

  useEffect(() => {
    if (route !== 'globe') return;
    const elapsed = dwellStartedAt > 0 ? nowMs - dwellStartedAt : dwellMs;

    if (queue.length > 0 && (!focusedCountry || elapsed >= dwellMs)) {
      const [nextReq, ...rest] = queue;
      setQueue(rest);
      focusCountryRequest(nextReq);
      return;
    }

    if (demoTour && queue.length === 0 && (!focusedCountry || elapsed >= dwellMs)) {
      const iso = TOUR_COUNTRY_ISOS[tourIndexRef.current % TOUR_COUNTRY_ISOS.length];
      tourIndexRef.current += 1;
      const country = COUNTRIES_DATA.find((c) => c.isoNumeric === iso) || COUNTRIES_DATA[0];
      focusCountryRequest({
        id: `tour_${Date.now()}`,
        country,
        authorName: 'World Tour',
        messageText: `Exploring ${country.name}`,
        source: 'tour',
        timestamp: Date.now(),
      });
    }
  }, [route, nowMs, dwellStartedAt, dwellMs, queue, focusedCountry, demoTour, focusCountryRequest]);

  // Unified HUD connection summary
  const hudYtStatus: YouTubeConnectionSummary = useMemo(() => {
    const cloudAlive = isCloudWorkerAlive(firebaseConfig);
    return {
      connected: cloudAlive || localStatus.connected,
      broadcastTitle:
        (cloudAlive ? firebaseConfig.broadcastTitle : localStatus.broadcastTitle) ||
        'YouTube Live Broadcast',
      channelTitle:
        (cloudAlive ? firebaseConfig.channelTitle : localStatus.channelTitle) ||
        'Zero-Key Cloud Bridge',
      concurrentViewers: null,
      dwellSeconds: effectiveDwellSeconds,
      cooldownSeconds: effectiveCooldownSeconds,
      showChatTicker: firebaseConfig.showChatTicker ?? localStatus.showChatTicker,
      lastError: localStatus.lastError,
    };
  }, [firebaseConfig, localStatus, effectiveDwellSeconds, effectiveCooldownSeconds]);

  const worldSnapshot = useMemo(() => getWorldSnapshotAt(nowMs), [nowMs]);
  const countrySnapshot = useMemo(
    () =>
      focusedCountry
        ? getCountrySnapshotAt(focusedCountry, nowMs, worldSnapshot.totalPopulation)
        : null,
    [focusedCountry, nowMs, worldSnapshot.totalPopulation]
  );

  const dwellProgressPct = useMemo(() => {
    if (!dwellStartedAt || (!queue.length && !demoTour)) return 0;
    return Math.min(100, Math.max(0, ((nowMs - dwellStartedAt) / dwellMs) * 100));
  }, [nowMs, dwellStartedAt, dwellMs, queue.length, demoTour]);

  if (route === 'dashboard') {
    return <Dashboard onBackToHome={() => navigateTo('globe')} />;
  }

  if (route === 'connect') {
    return (
      <YouTubeConnectPage
        firebaseConfig={firebaseConfig}
        localStatus={localStatus}
        authUser={authUser}
        onLocalStatusUpdated={(next) => setLocalStatus(next)}
        onBackToGlobe={() => navigateTo('globe')}
      />
    );
  }

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#050b16] select-none">
      <PopulationGlobe
        focusedCountry={focusedCountry}
        autoRotate={autoRotate && !focusedCountry}
        resetSignal={resetSignal}
        onSelectCountry={(country) => handleManualSelect(country, 'manual', 'Globe Click', country.name)}
      />

      <GlobeBroadcastHud
        worldSnapshot={worldSnapshot}
        focusedCountry={focusedCountry}
        countrySnapshot={countrySnapshot}
        activeRequest={activeRequest}
        queue={queue}
        recentMatches={recentMatches}
        ytStatus={hudYtStatus}
        autoRotate={autoRotate}
        demoTour={demoTour}
        controlsCollapsed={controlsCollapsed}
        isObsMode={isObsCleanModeParam()}
        dwellProgressPct={dwellProgressPct}
        onToggleAutoRotate={() => setAutoRotate((v) => !v)}
        onToggleDemoTour={() => setDemoTour((v) => !v)}
        onToggleControlsCollapsed={() => setControlsCollapsed((v) => !v)}
        onResetView={handleResetView}
        onSelectCountry={handleManualSelect}
        onOpenConnectPage={() => navigateTo('connect')}
      />
    </div>
  );
}
