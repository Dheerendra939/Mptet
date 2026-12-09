import React, { useState, useMemo, useEffect } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Compass,
  Globe2,
  MessageSquare,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Search,
  Send,
  X,
} from 'lucide-react';
import { CountryData } from '../data/countriesPopulation';
import { LiveCountrySnapshot, LiveWorldSnapshot } from '../lib/populationClock';
import { matchCountryFromMessage, searchCountries } from '../lib/countryMatcher';

export interface ChatRequestItem {
  id: string;
  country: CountryData;
  authorName: string;
  authorAvatar?: string;
  messageText: string;
  source: 'youtube' | 'simulator' | 'manual' | 'tour';
  timestamp: number;
}

export interface YouTubeConnectionSummary {
  connected: boolean;
  broadcastTitle: string;
  channelTitle: string;
  concurrentViewers: string | null;
  dwellSeconds: number;
  cooldownSeconds: number;
  showChatTicker: boolean;
  lastError: string | null;
}

interface GlobeBroadcastHudProps {
  worldSnapshot: LiveWorldSnapshot;
  focusedCountry: CountryData | null;
  countrySnapshot: LiveCountrySnapshot | null;
  activeRequest: ChatRequestItem | null;
  queue: ChatRequestItem[];
  recentMatches: ChatRequestItem[];
  ytStatus: YouTubeConnectionSummary;
  autoRotate: boolean;
  demoTour: boolean;
  controlsCollapsed: boolean;
  isObsMode?: boolean;
  dwellProgressPct: number;
  onToggleAutoRotate: () => void;
  onToggleDemoTour: () => void;
  onToggleControlsCollapsed: () => void;
  onResetView: () => void;
  onSelectCountry: (country: CountryData, source?: 'manual' | 'simulator', author?: string, msg?: string) => void;
  onOpenConnectPage: () => void;
}

export const GlobeBroadcastHud: React.FC<GlobeBroadcastHudProps> = ({
  worldSnapshot,
  focusedCountry,
  countrySnapshot,
  activeRequest,
  queue,
  recentMatches,
  ytStatus,
  autoRotate,
  demoTour,
  controlsCollapsed,
  isObsMode = false,
  dwellProgressPct,
  onToggleAutoRotate,
  onToggleDemoTour,
  onToggleControlsCollapsed,
  onResetView,
  onSelectCountry,
  onOpenConnectPage,
}) => {
  const [inputText, setInputText] = useState('');
  const [simAuthor, setSimAuthor] = useState('LiveViewer');
  const [showDropdown, setShowDropdown] = useState(false);
  const [showChatDrawer, setShowChatDrawer] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [isPortrait, setIsPortrait] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return params.get('layout') === 'vertical' || window.innerHeight > window.innerWidth;
  });

  useEffect(() => {
    const onResize = () => {
      const params = new URLSearchParams(window.location.search);
      setIsPortrait(params.get('layout') === 'vertical' || window.innerHeight > window.innerWidth);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isVerticalBroadcast = isObsMode && isPortrait;

  const suggestions = useMemo(() => {
    if (!inputText.trim()) return [];
    return searchCountries(inputText, 6);
  }, [inputText]);

  const handleSubmitInput = (e: React.FormEvent) => {
    e.preventDefault();
    const text = inputText.trim();
    if (!text) return;

    const matched = matchCountryFromMessage(text);
    if (matched) {
      const isSimulatedComment = text.split(' ').length > 2 || text.includes('!') || text.includes('from');
      onSelectCountry(
        matched,
        isSimulatedComment ? 'simulator' : 'manual',
        isSimulatedComment ? simAuthor.trim() || 'LiveViewer' : 'Host Control',
        text
      );
      setInputText('');
      setShowDropdown(false);
      setFeedbackMsg(null);
    } else if (suggestions.length > 0) {
      onSelectCountry(suggestions[0], 'manual', 'Host Control', text);
      setInputText('');
      setShowDropdown(false);
      setFeedbackMsg(null);
    } else {
      setFeedbackMsg(`No country matched "${text}". Try a country name, alias, or flag emoji.`);
      setTimeout(() => setFeedbackMsg(null), 3500);
    }
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between">
      {/* Top Bar: Clean Vertical 9:16 Broadcast Header vs Standard 3-Zone Top Bar */}
      {isVerticalBroadcast ? (
        <header className="pointer-events-none px-5 pt-16 pb-4 bg-gradient-to-b from-[#050b16]/95 via-[#050b16]/75 to-transparent text-center">
          <div className="text-xs font-semibold uppercase tracking-[0.22em] text-amber-300">
            World Live Population
          </div>
          <div className="mt-1 font-mono tabular-nums text-4xl font-extrabold tracking-tight text-white">
            {worldSnapshot.totalPopulation.toLocaleString()}
          </div>
          <div className="mt-1.5 flex items-center justify-center gap-2 text-xs text-slate-300">
            <span className="font-mono tabular-nums font-semibold text-emerald-400">
              +{worldSnapshot.netToday.toLocaleString()} today
            </span>
            <span aria-hidden="true">·</span>
            <span>Comment your country name to zoom!</span>
          </div>
        </header>
      ) : (
        <header className="pointer-events-auto flex items-center justify-between gap-4 sm:gap-8 px-4 sm:px-7 py-3.5 bg-[#070f1f]/90 border-b border-white/10">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={onResetView}
            className="text-base sm:text-lg font-bold tracking-tight text-white hover:text-amber-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Mockia Globe
          </button>

          {/* Zone 2: Live World Population Center Readout */}
          <div className="flex items-center gap-3 sm:gap-5 min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-baseline gap-0.5 sm:gap-3">
              <span className="text-[11px] sm:text-xs font-medium text-slate-400 whitespace-nowrap">
                World Population
              </span>
              <span className="font-mono tabular-nums text-lg sm:text-2xl font-bold tracking-tight text-white">
                {worldSnapshot.totalPopulation.toLocaleString()}
              </span>
            </div>
            <div className="hidden lg:flex items-center gap-2 text-xs text-slate-400 whitespace-nowrap">
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-emerald-400">
                +{worldSnapshot.netToday.toLocaleString()} today
              </span>
              <span aria-hidden="true">·</span>
              <span>Comment a country in live chat to zoom</span>
            </div>
          </div>

          {/* Zone 3: 1 Primary Action — YouTube Live Credentials Page (hidden in clean OBS mode) */}
          {!isObsMode && (
            <div className="flex items-center shrink-0">
              <button
                type="button"
                onClick={onOpenConnectPage}
                className={`inline-flex items-center gap-2 px-3.5 sm:px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  ytStatus.connected
                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                }`}
              >
                <Radio className="w-3.5 h-3.5 shrink-0" />
                <span>{ytStatus.connected ? 'YouTube Live Connected' : 'Connect YouTube Live'}</span>
              </button>
            </div>
          )}
        </header>
      )}

      {/* Active Country Spotlight Overlay */}
      <div
        className={`flex-1 relative px-4 sm:px-7 ${
          isVerticalBroadcast ? 'pt-2 flex flex-col items-center justify-start' : 'pt-4'
        }`}
      >
        {focusedCountry && countrySnapshot && (
          <aside
            aria-live="polite"
            className={`pointer-events-auto w-full bg-[#091326]/92 border border-white/12 rounded-xl shadow-2xl transition-opacity duration-200 ${
              isVerticalBroadcast ? 'max-w-[92%] p-4' : 'max-w-sm p-5'
            }`}
          >
            {/* Viewer Chat Request Attribution */}
            {activeRequest && (activeRequest.source === 'youtube' || activeRequest.source === 'simulator') && (
              <div className="flex items-center gap-2.5 pb-3 mb-3 border-b border-white/10">
                {activeRequest.authorAvatar ? (
                  <img
                    src={activeRequest.authorAvatar}
                    alt={activeRequest.authorName}
                    referrerPolicy="no-referrer"
                    className="w-7 h-7 rounded-full object-cover border border-white/15 shrink-0"
                  />
                ) : (
                  <div className="w-7 h-7 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-300 flex items-center justify-center text-xs font-bold shrink-0">
                    {activeRequest.authorName.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-xs">
                    <span className="font-semibold text-amber-300 truncate">
                      {activeRequest.authorName}
                    </span>
                    <span className="text-slate-500" aria-hidden="true">·</span>
                    <span className="text-slate-400 whitespace-nowrap">
                      {activeRequest.source === 'youtube' ? 'YouTube Live' : 'Chat Preview'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-200 truncate">
                    “{activeRequest.messageText}”
                  </p>
                </div>
              </div>
            )}

            {/* Country Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2.5">
                  <span className="text-2xl leading-none" role="img" aria-label={focusedCountry.name}>
                    {focusedCountry.flag}
                  </span>
                  <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight truncate">
                    {focusedCountry.name}
                  </h1>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
                  <span>Rank #{focusedCountry.rank}</span>
                  <span aria-hidden="true">·</span>
                  <span>{focusedCountry.region}</span>
                  <span aria-hidden="true">·</span>
                  <span>{focusedCountry.capital}</span>
                </div>
              </div>

              {!isObsMode && (
                <button
                  type="button"
                  onClick={onResetView}
                  aria-label="Close country spotlight"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Live Ticking Population Hero Number */}
            <div className="mt-4 pt-4 border-t border-white/10">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-medium text-slate-400">Current Population</span>
                <span
                  className={`font-mono tabular-nums text-xs font-semibold ${
                    focusedCountry.growthRatePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {focusedCountry.growthRatePct >= 0 ? '+' : ''}
                  {focusedCountry.growthRatePct.toFixed(2)}% / yr
                </span>
              </div>
              <div className="mt-1 font-mono tabular-nums text-3xl sm:text-4xl font-bold tracking-tight text-amber-400">
                {countrySnapshot.currentPopulation.toLocaleString()}
              </div>
            </div>

            {/* Vital Demographic Strip */}
            <div className="mt-4 pt-3.5 border-t border-white/10 grid grid-cols-3 gap-3 text-xs">
              <div>
                <div className="text-slate-400">World Share</div>
                <div className="mt-0.5 font-mono tabular-nums font-semibold text-white">
                  {countrySnapshot.worldSharePct.toFixed(2)}%
                </div>
              </div>
              <div>
                <div className="text-slate-400">Births Today</div>
                <div className="mt-0.5 font-mono tabular-nums font-semibold text-emerald-300">
                  +{countrySnapshot.birthsToday.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-slate-400">Density</div>
                <div className="mt-0.5 font-mono tabular-nums font-semibold text-white">
                  {Math.round(countrySnapshot.densityPerKm2).toLocaleString()}/km²
                </div>
              </div>
            </div>

            {/* Secondary Demographic Footer Line */}
            <div className="mt-3 pt-3 border-t border-white/8 flex items-center justify-between text-xs text-slate-400">
              <span>
                Median Age <strong className="text-slate-200 font-mono tabular-nums">{focusedCountry.medianAge.toFixed(1)} yrs</strong>
              </span>
              <span>
                Net Today{' '}
                <strong
                  className={`font-mono tabular-nums ${
                    countrySnapshot.netToday >= 0 ? 'text-emerald-300' : 'text-rose-300'
                  }`}
                >
                  {countrySnapshot.netToday >= 0 ? '+' : ''}
                  {countrySnapshot.netToday.toLocaleString()}
                </strong>
              </span>
            </div>

            {/* Dwell Progress Bar when Queue or Demo Tour is active */}
            {(queue.length > 0 || demoTour) && (
              <div className="mt-3.5">
                <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                  <span>
                    {queue.length > 0
                      ? `Next in queue: ${queue[0].country.flag} ${queue[0].country.name} (${queue.length} waiting)`
                      : 'Global tour advancing'}
                  </span>
                </div>
                <div className="h-1 w-full bg-white/10 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-amber-400 transition-transform duration-150 origin-left"
                    style={{ transform: `scaleX(${Math.max(0, Math.min(1, dwellProgressPct / 100))})` }}
                  />
                </div>
              </div>
            )}
          </aside>
        )}

        {/* Compact Live Chat Ticker (Bottom-Right when YouTube Live is connected or recent matches exist & enabled) */}
        {ytStatus.showChatTicker && recentMatches.length > 0 && !controlsCollapsed && (
          <div className="hidden xl:block pointer-events-auto absolute right-7 bottom-24 w-72 bg-[#091326]/88 border border-white/10 rounded-xl p-3.5">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-300 pb-2 mb-2 border-b border-white/10">
              <span>Recent Country Requests</span>
              <span className="font-mono tabular-nums text-slate-400">
                {queue.length > 0 ? `${queue.length} queued` : `${recentMatches.length} recent`}
              </span>
            </div>
            <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
              {recentMatches.slice(0, 5).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectCountry(item.country, 'manual', item.authorName, item.messageText)}
                  className="w-full text-left flex items-center justify-between gap-2 py-1 px-1.5 rounded-md hover:bg-white/8 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-white truncate">
                      {item.country.flag} {item.country.name}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {item.authorName}: {item.messageText}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Unified Collapsible Bottom Control Dock (hidden completely in clean OBS mode) */}
      {!isObsMode && (
      <div className="pointer-events-none fixed bottom-4 left-1/2 -translate-x-1/2 z-20 w-[min(920px,94vw)] flex flex-col items-center">
        {/* Collapse / Expand Lip Toggle */}
        <button
          type="button"
          onClick={onToggleControlsCollapsed}
          className="pointer-events-auto mb-1.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#091326]/92 border border-white/12 text-[11px] font-medium text-slate-300 hover:text-white hover:border-white/25 transition-colors cursor-pointer"
          title="Press H to hide/show controls for clean OBS streaming"
        >
          {controlsCollapsed ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              <span>Show Controls (H)</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              <span>Hide Controls (H)</span>
            </>
          )}
        </button>

        {/* Expandable Queue / Chat Simulator Panel */}
        {!controlsCollapsed && showChatDrawer && (
          <div className="pointer-events-auto w-full mb-2 bg-[#091326]/95 border border-white/12 rounded-xl p-4 shadow-2xl">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 mb-3 border-b border-white/10">
              <div>
                <h2 className="text-sm font-semibold text-white">YouTube Live Chat Queue & Simulator</h2>
                <p className="text-xs text-slate-400">
                  {ytStatus.connected
                    ? `Polling live chat for "${ytStatus.broadcastTitle}" (${ytStatus.channelTitle})`
                    : 'Not connected to YouTube Live yet — simulate viewer comments here or open Connect YouTube Live.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowChatDrawer(false)}
                className="self-start sm:self-center text-xs text-slate-400 hover:text-white px-2 py-1 cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Quick Test Comment Buttons */}
              <div>
                <div className="text-xs font-medium text-slate-400 mb-2">
                  Test Viewer Comment Triggers
                </div>
                <div className="flex items-center gap-2 mb-2.5">
                  <input
                    type="text"
                    value={simAuthor}
                    onChange={(e) => setSimAuthor(e.target.value)}
                    placeholder="Viewer handle"
                    className="w-36 bg-[#0d1b34] border border-white/12 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
                  />
                  <span className="text-xs text-slate-400">Quick click to test zoom:</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: 'India 🇮🇳', msg: 'Zoom to India 🇮🇳' },
                    { label: 'United States 🇺🇸', msg: 'Show USA please!' },
                    { label: 'Brazil 🇧🇷', msg: 'Brasil!' },
                    { label: 'Japan 🇯🇵', msg: 'Hello from Japan 🇯🇵' },
                    { label: 'Nigeria 🇳🇬', msg: 'Nigeria!' },
                    { label: 'Germany 🇩🇪', msg: 'Deutschland' },
                    { label: 'Indonesia 🇮🇩', msg: 'Indonesia' },
                    { label: 'Pakistan 🇵🇰', msg: 'Pakistan 🇵🇰' },
                  ].map((sample) => (
                    <button
                      key={sample.label}
                      type="button"
                      onClick={() => {
                        const c = matchCountryFromMessage(sample.msg);
                        if (c) {
                          onSelectCountry(c, 'simulator', simAuthor.trim() || 'LiveViewer', sample.msg);
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-md bg-white/6 hover:bg-amber-500/20 border border-white/10 hover:border-amber-400/40 text-xs text-slate-200 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      {sample.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Active Request Queue */}
              <div>
                <div className="text-xs font-medium text-slate-400 mb-2">
                  Live Queue ({queue.length} pending)
                </div>
                {queue.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3">
                    Queue is empty. Incoming YouTube Live comments naming any country will automatically appear and fly the globe here.
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-28 overflow-y-auto">
                    {queue.map((qItem, idx) => (
                      <div
                        key={qItem.id}
                        className="flex items-center justify-between text-xs py-1 px-2 rounded bg-white/5"
                      >
                        <span className="text-white truncate">
                          {idx + 1}. {qItem.country.flag} {qItem.country.name}
                        </span>
                        <span className="text-slate-400 truncate ml-2 max-w-[140px]">
                          @{qItem.authorName}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Main Horizontal Control Dock */}
        <div
          className={`pointer-events-auto w-full bg-[#091326]/94 border border-white/12 rounded-xl px-3.5 py-2.5 shadow-2xl transition-transform duration-200 ${
            controlsCollapsed ? 'translate-y-28 opacity-0 pointer-events-none' : 'translate-y-0 opacity-100'
          }`}
        >
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5">
            {/* Search Country / Simulate Comment Input */}
            <form onSubmit={handleSubmitInput} className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={inputText}
                onFocus={() => setShowDropdown(true)}
                onBlur={() => setTimeout(() => setShowDropdown(false), 180)}
                onChange={(e) => {
                  setInputText(e.target.value);
                  setShowDropdown(true);
                }}
                placeholder="Search country or type chat comment (e.g. 'Zoom to Japan 🇯🇵')..."
                className="w-full bg-[#0d1b34] border border-white/12 rounded-lg pl-9 pr-10 py-2 text-xs sm:text-sm text-white placeholder-slate-400 focus:outline-none focus:border-amber-400"
              />
              <button
                type="submit"
                aria-label="Zoom to country"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
              </button>

              {/* Autocomplete Suggestions */}
              {showDropdown && suggestions.length > 0 && (
                <div className="absolute left-0 right-0 bottom-full mb-2 bg-[#091326] border border-white/15 rounded-xl overflow-hidden shadow-2xl">
                  {suggestions.map((c) => (
                    <button
                      key={c.isoNumeric}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        onSelectCountry(c, 'manual', 'Host Control', c.name);
                        setInputText('');
                        setShowDropdown(false);
                      }}
                      className="w-full flex items-center justify-between px-3.5 py-2 text-left text-xs hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      <span className="font-medium text-white">
                        {c.flag} {c.name}
                      </span>
                      <span className="text-slate-400 font-mono tabular-nums">
                        #{c.rank} · {c.region}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </form>

            {/* Compact Dock Buttons */}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onToggleDemoTour}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                  demoTour
                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                    : 'bg-white/5 border-white/10 text-slate-300 hover:text-white hover:bg-white/10'
                }`}
                title="Automatically tour countries when chat is quiet"
              >
                {demoTour ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>Auto Tour</span>
              </button>

              <button
                type="button"
                onClick={onToggleAutoRotate}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                  autoRotate
                    ? 'bg-sky-500/20 border-sky-400/50 text-sky-300'
                    : 'bg-white/5 border-white/10 text-slate-300 hover:text-white hover:bg-white/10'
                }`}
                title="Toggle globe orbital rotation"
              >
                <Globe2 className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Spin</span>
              </button>

              <button
                type="button"
                onClick={() => setShowChatDrawer((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                  showChatDrawer
                    ? 'bg-white/15 border-white/25 text-white'
                    : 'bg-white/5 border-white/10 text-slate-300 hover:text-white hover:bg-white/10'
                }`}
                title="Open chat queue and comment simulator"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Chat{queue.length > 0 ? ` (${queue.length})` : ''}</span>
              </button>

              <button
                type="button"
                onClick={onResetView}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-white/5 border border-white/10 text-slate-300 hover:text-white hover:bg-white/10 transition-colors whitespace-nowrap cursor-pointer"
                title="Zoom back out to full globe overview"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Reset</span>
              </button>
            </div>
          </div>

          {feedbackMsg && (
            <div className="mt-2 text-xs text-amber-300 flex items-center gap-1.5">
              <Compass className="w-3.5 h-3.5 shrink-0" />
              <span>{feedbackMsg}</span>
            </div>
          )}
        </div>
      </div>
      )}
    </div>
  );
};
