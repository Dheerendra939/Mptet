import React, { useState, useEffect } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Link2,
  LogIn,
  LogOut,
  MessageSquare,
  Play,
  Radio,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Unplug,
  AlertCircle,
} from 'lucide-react';
import { matchCountryFromMessage } from '../lib/countryMatcher';
import { getCountryPopulationAt } from '../lib/populationClock';
import {
  ADMIN_EMAIL,
  FirebaseLiveConfig,
  isAdminUser,
  isCloudWorkerAlive,
  parseYouTubeVideoIdClient,
  pushAdminTestChatComment,
  saveLiveStreamConfig,
  signInAdminWithGoogle,
  signOutAdmin,
} from '../lib/firebaseLiveBridge';

export interface LocalNoKeyStatus {
  connected: boolean;
  videoId: string;
  broadcastTitle: string;
  channelTitle: string;
  connectedAt: string | null;
  pollingIntervalMs: number;
  lastError: string | null;
  dwellSeconds: number;
  cooldownSeconds: number;
  showChatTicker: boolean;
}

interface YouTubeConnectPageProps {
  firebaseConfig: FirebaseLiveConfig;
  localStatus: LocalNoKeyStatus;
  authUser: User | null;
  onLocalStatusUpdated: (next: LocalNoKeyStatus) => void;
  onBackToGlobe: () => void;
}

export default function YouTubeConnectPage({
  firebaseConfig,
  localStatus,
  authUser,
  onLocalStatusUpdated,
  onBackToGlobe,
}: YouTubeConnectPageProps) {
  const [videoInput, setVideoInput] = useState(
    firebaseConfig.videoUrl || firebaseConfig.videoId || localStatus.videoId || ''
  );
  const [dwellSeconds, setDwellSeconds] = useState(firebaseConfig.dwellSeconds || 9);
  const [cooldownSeconds, setCooldownSeconds] = useState(firebaseConfig.cooldownSeconds || 20);
  const [autoTour, setAutoTour] = useState(firebaseConfig.autoTour ?? true);
  const [showChatTicker, setShowChatTicker] = useState(firebaseConfig.showChatTicker ?? true);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [testComment, setTestComment] = useState('Hello from India 🇮🇳 please zoom!');
  const parsedCountry = matchCountryFromMessage(testComment);

  const adminSignedIn = isAdminUser(authUser);
  const workerAlive = isCloudWorkerAlive(firebaseConfig);

  useEffect(() => {
    const prev = document.title;
    document.title = '24/7 YouTube Live Setup (No API Key) — Mockia Globe';
    return () => {
      document.title = prev;
    };
  }, []);

  useEffect(() => {
    if (firebaseConfig.videoId && !videoInput) {
      setVideoInput(firebaseConfig.videoUrl || firebaseConfig.videoId);
    }
    setDwellSeconds(firebaseConfig.dwellSeconds || 9);
    setCooldownSeconds(firebaseConfig.cooldownSeconds || 20);
    setAutoTour(firebaseConfig.autoTour ?? true);
    setShowChatTicker(firebaseConfig.showChatTicker ?? true);
  }, [firebaseConfig]);

  const hostedCleanUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/?obs=1` : 'https://mockia.in/?obs=1';

  const copyText = (key: string, text: string) => {
    const markCopied = () => {
      setCopiedField(key);
      setTimeout(() => setCopiedField(null), 2200);
    };
    const fallbackCopy = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        markCopied();
      } catch {
        // Ignore if browser blocks programmatic copy
      }
    };
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(markCopied).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
  };

  const handleGoogleSignIn = async () => {
    setBusyAction('signin');
    setErrorMsg(null);
    try {
      const user = await signInAdminWithGoogle();
      if (!isAdminUser(user)) {
        setErrorMsg(
          `Signed in as ${user.email}, but only the site owner (${ADMIN_EMAIL}) can update Firebase Live Stream settings.`
        );
      } else {
        setSuccessMsg(`Signed in as ${user.email}. You can now control Firebase 24/7 stream settings remotely.`);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Google Sign-In popup was cancelled or blocked.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleSignOut = async () => {
    try {
      await signOutAdmin();
      setSuccessMsg('Signed out.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to sign out.');
    }
  };

  // Save Video URL + Enable 24/7 Cloud Stream directly in Firebase Firestore
  const handleSaveToFirebase = async (enableStream: boolean) => {
    setErrorMsg(null);
    setSuccessMsg(null);

    const extractedId = parseYouTubeVideoIdClient(videoInput);
    if (enableStream && !extractedId) {
      setErrorMsg(
        'Paste a valid YouTube Live URL (e.g. https://youtube.com/watch?v=...) or 11-character Video ID first.'
      );
      return;
    }

    if (!adminSignedIn) {
      setErrorMsg(`Please sign in with Google (${ADMIN_EMAIL}) first to save settings to Firebase.`);
      return;
    }

    setBusyAction(enableStream ? 'save-firebase' : 'stop-firebase');
    try {
      await saveLiveStreamConfig({
        videoId: extractedId || firebaseConfig.videoId || '',
        videoUrl: extractedId ? `https://www.youtube.com/watch?v=${extractedId}` : '',
        streamEnabled: enableStream,
        dwellSeconds,
        cooldownSeconds,
        autoTour,
        showChatTicker,
        workerStatus: enableStream ? firebaseConfig.workerStatus : 'stopped',
        workerMessage: enableStream
          ? 'Saved to Firebase. Start the GitHub Actions workflow to stream 24/7.'
          : 'Stop signal sent to GitHub Actions cloud streamer.',
      });

      setSuccessMsg(
        enableStream
          ? `Saved Video ID (${extractedId}) to Firebase! No YouTube API key needed — your GitHub Actions cloud worker will pick this up automatically.`
          : 'Stop signal written to Firebase. Any running GitHub Actions cloud streamer will shut down cleanly within 15 seconds.'
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to save live config to Firebase Firestore.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  // Test instant Zero-API-Key chat connection via local/preview backend (works without API key right now!)
  const handleConnectInstantPreview = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);

    const extractedId = parseYouTubeVideoIdClient(videoInput);
    if (!extractedId) {
      setErrorMsg(
        'Paste a valid YouTube Live URL (e.g. https://youtube.com/watch?v=...) or 11-character Video ID.'
      );
      return;
    }

    setBusyAction('local-connect');
    try {
      const res = await fetch('/api/youtube/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoInput: extractedId,
          dwellSeconds,
          cooldownSeconds,
          showChatTicker,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(
          data.error ||
            'Could not connect in preview mode (on Firebase Hosting static deployment, use the GitHub Actions cloud bridge below).'
        );
        return;
      }
      if (data.status) {
        onLocalStatusUpdated(data.status);
      }
      setSuccessMsg(
        `Connected directly to "${data.status?.broadcastTitle || extractedId}" without any YouTube API key! Open the 3D Globe to watch live comments zoom in real time.`
      );
    } catch {
      setErrorMsg(
        'Direct preview proxy is unavailable on static hosting — save to Firebase and run the GitHub Actions 24/7 workflow instead.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnectLocal = async () => {
    setBusyAction('local-disconnect');
    try {
      const res = await fetch('/api/youtube/disconnect', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (data.status) onLocalStatusUpdated(data.status);
      setSuccessMsg('Disconnected direct preview chat reader.');
    } catch {
      setErrorMsg('Failed to disconnect preview session.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendFirebaseTest = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!adminSignedIn) {
      setErrorMsg(`Sign in with Google (${ADMIN_EMAIL}) to send a real-time Firebase test comment.`);
      return;
    }
    if (!testComment.trim()) return;
    setBusyAction('firebase-test');
    try {
      await pushAdminTestChatComment('LiveTestViewer', testComment.trim(), firebaseConfig.videoId);
      setSuccessMsg(
        'Test comment pushed to Firebase Firestore! Every open Globe screen (including GitHub cloud Chromium) will zoom immediately.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not push test comment to Firebase.');
    } finally {
      setBusyAction(null);
    }
  };

  const isAnyConnected = workerAlive || localStatus.connected;

  return (
    <div className="min-h-screen bg-[#050b16] text-slate-100 pb-20">
      {/* Clean 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 bg-[#070f1f]/95 border-b border-white/10">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={onBackToGlobe}
            className="text-base sm:text-lg font-bold tracking-tight text-white hover:text-amber-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Mockia Globe
          </button>

          <nav className="hidden sm:flex items-center gap-6 text-sm text-slate-400">
            <a href="#stream-control" className="hover:text-white transition-colors whitespace-nowrap">
              Zero-Key Control
            </a>
            <a href="#github-cloud" className="hover:text-white transition-colors whitespace-nowrap">
              24/7 GitHub Cloud
            </a>
            <a href="#parser-test" className="hover:text-white transition-colors whitespace-nowrap">
              Chat Test
            </a>
          </nav>

          <button
            type="button"
            onClick={onBackToGlobe}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Open Live 3D Globe</span>
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 pt-10 space-y-10">
        {/* Hero Intro */}
        <section className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-8 border-b border-white/10">
          <div className="max-w-2xl">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white text-balance">
              24/7 YouTube Live — No API Key &amp; No PC Needed
            </h1>
            <p className="mt-3 text-sm sm:text-base text-slate-400 leading-relaxed">
              Run your interactive 3D World Population Globe continuously in the cloud using{' '}
              <strong className="text-slate-200">GitHub Actions + Firebase</strong>. Just paste your YouTube Live Video URL below — zero YouTube API key required, zero quota limits, and you can turn off your phone and computer once started.
            </p>
          </div>

          {/* Admin Auth Control */}
          <div className="shrink-0">
            {authUser ? (
              <div className="flex items-center gap-3 text-xs">
                <div className="text-right">
                  <div className="font-semibold text-white">{authUser.email}</div>
                  <div className={adminSignedIn ? 'text-emerald-400' : 'text-rose-400'}>
                    {adminSignedIn ? 'Firebase Admin Ready' : 'Not Admin Account'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/8 hover:bg-white/15 border border-white/12 text-slate-200 cursor-pointer whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={busyAction === 'signin'}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-white text-slate-950 hover:bg-slate-200 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>{busyAction === 'signin' ? 'Signing in...' : 'Sign In as Admin (Firebase)'}</span>
              </button>
            )}
          </div>
        </section>

        {/* Live Cloud / Preview Connection Status Strip */}
        <section
          className={`rounded-xl p-5 border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
            isAnyConnected
              ? 'bg-emerald-950/35 border-emerald-500/30'
              : 'bg-[#091326] border-white/10'
          }`}
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Cloud className={`w-4 h-4 ${workerAlive ? 'text-emerald-400' : 'text-slate-400'}`} />
              <span className={isAnyConnected ? 'text-emerald-300' : 'text-slate-200'}>
                {workerAlive
                  ? 'GitHub Actions 24/7 Cloud Streamer is Active'
                  : localStatus.connected
                    ? 'Direct Zero-Key Preview Reader Connected'
                    : 'Cloud Streamer Idle'}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              {workerAlive
                ? `${firebaseConfig.workerMessage} · Bridged ${firebaseConfig.chatMessagesBridged.toLocaleString()} viewer messages`
                : localStatus.connected
                  ? `Reading live chat for "${localStatus.broadcastTitle}" (${localStatus.channelTitle}) without any API key.`
                  : firebaseConfig.videoId
                    ? `Firebase target Video ID: ${firebaseConfig.videoId} · Run the GitHub Actions workflow to stream 24/7.`
                    : 'Paste your YouTube Live Video URL below to get started.'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {localStatus.connected && (
              <button
                type="button"
                onClick={handleDisconnectLocal}
                disabled={busyAction === 'local-disconnect'}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/8 hover:bg-rose-500/20 border border-white/12 text-xs font-medium text-slate-200 cursor-pointer whitespace-nowrap"
              >
                <Unplug className="w-3.5 h-3.5" />
                <span>Disconnect Preview</span>
              </button>
            )}
            <button
              type="button"
              onClick={onBackToGlobe}
              className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
            >
              View Live Globe
            </button>
          </div>
        </section>

        {/* Feedback Banners */}
        {errorMsg && (
          <div className="bg-rose-950/45 border border-rose-500/35 rounded-xl px-4 py-3.5 text-sm text-rose-200 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}
        {successMsg && (
          <div className="bg-emerald-950/45 border border-emerald-500/35 rounded-xl px-4 py-3.5 text-sm text-emerald-200 flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Main 2-Column Configuration Section */}
        <div id="stream-control" className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left: Zero-API-Key Video URL + Firebase Remote Control (7 cols) */}
          <div className="lg:col-span-7 bg-[#091326] border border-white/10 rounded-xl p-6 space-y-6">
            <div>
              <h2 className="text-lg font-semibold text-white">
                Step 1. Paste Your YouTube Live Video Link (No API Key)
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Both the GitHub Actions cloud worker and instant preview read your YouTube Live chat directly from your public broadcast URL — no Google Cloud API key or quota needed.
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="yt-video-url" className="block text-xs font-semibold text-slate-200">
                YouTube Live Video URL or 11-Character Video ID
              </label>
              <div className="relative">
                <Link2 className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="yt-video-url"
                  type="text"
                  value={videoInput}
                  onChange={(e) => setVideoInput(e.target.value)}
                  placeholder="https://www.youtube.com/watch?v=xxxxxxxxxxx or https://youtube.com/live/..."
                  className="w-full bg-[#050b16] border border-white/15 rounded-lg pl-10 pr-4 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>

            {/* Timing & Overlay Sliders */}
            <div className="pt-4 border-t border-white/10 space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
                <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
                <span>Zoom Timing &amp; Broadcast Behavior (Synced via Firebase)</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-slate-300">Focus Dwell Time</span>
                    <span className="font-mono tabular-nums text-amber-300 font-semibold">
                      {dwellSeconds}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={25}
                    value={dwellSeconds}
                    onChange={(e) => setDwellSeconds(Number(e.target.value))}
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-slate-300">Same-Country Cooldown</span>
                    <span className="font-mono tabular-nums text-amber-300 font-semibold">
                      {cooldownSeconds}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={60}
                    step={5}
                    value={cooldownSeconds}
                    onChange={(e) => setCooldownSeconds(Number(e.target.value))}
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-6 pt-1">
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoTour}
                    onChange={(e) => setAutoTour(e.target.checked)}
                    className="w-4 h-4 accent-amber-500"
                  />
                  <span>Auto-tour countries when chat is quiet</span>
                </label>

                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showChatTicker}
                    onChange={(e) => setShowChatTicker(e.target.checked)}
                    className="w-4 h-4 accent-amber-500"
                  />
                  <span>Show recent requests ticker</span>
                </label>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="pt-2 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => handleSaveToFirebase(true)}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs sm:text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
              >
                <Play className="w-4 h-4" />
                <span>
                  {busyAction === 'save-firebase'
                    ? 'Saving to Firebase...'
                    : 'Save to Firebase (Enable 24/7 Cloud)'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleConnectInstantPreview}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/12 text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
              >
                <Radio className="w-4 h-4 text-emerald-400" />
                <span>
                  {busyAction === 'local-connect'
                    ? 'Connecting...'
                    : 'Connect Preview Now (No API Key)'}
                </span>
              </button>

              {firebaseConfig.streamEnabled && (
                <button
                  type="button"
                  onClick={() => handleSaveToFirebase(false)}
                  disabled={busyAction !== null}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/35 text-rose-200 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>Stop Cloud Stream</span>
                </button>
              )}
            </div>
          </div>

          {/* Right: 24/7 GitHub Actions + Firebase Setup Guide (5 cols) */}
          <div id="github-cloud" className="lg:col-span-5 space-y-6">
            <div className="bg-[#091326] border border-white/10 rounded-xl p-6 space-y-4">
              <div className="flex items-center gap-2">
                <Cloud className="w-4 h-4 text-amber-400 shrink-0" />
                <h2 className="text-base font-semibold text-white">
                  Step 2. Run 24/7 on GitHub Actions (Device Off)
                </h2>
              </div>

              <p className="text-xs text-slate-400 leading-relaxed">
                Your repository now includes{' '}
                <code className="text-amber-300 font-mono">.github/workflows/youtube-live-24x7.yml</code>{' '}
                which renders your Firebase-hosted 3D Globe in headless Chromium, relays YouTube Live chat without an API key, streams HD video to YouTube Live via FFmpeg, and auto-chains every 5.5 hours.
              </p>

              <ol className="space-y-3 text-xs text-slate-300 leading-relaxed">
                <li>
                  <strong className="text-white block">
                    01. Add 2 GitHub Repository Secrets
                  </strong>
                  In GitHub → <em>Settings → Secrets and variables → Actions</em>, add:
                  <div className="mt-1.5 space-y-1.5 font-mono text-[11px]">
                    <div className="flex items-center justify-between bg-[#050b16] border border-white/10 rounded px-2.5 py-1.5">
                      <span className="text-amber-300">YOUTUBE_STREAM_KEY</span>
                      <button
                        type="button"
                        onClick={() => copyText('secret-yt', 'YOUTUBE_STREAM_KEY')}
                        className="text-slate-400 hover:text-white cursor-pointer"
                      >
                        {copiedField === 'secret-yt' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    <div className="flex items-center justify-between bg-[#050b16] border border-white/10 rounded px-2.5 py-1.5">
                      <span className="text-sky-300 truncate pr-2">FIREBASE_SERVICE_ACCOUNT_MOCKIA_13086</span>
                      <button
                        type="button"
                        onClick={() => copyText('secret-fb', 'FIREBASE_SERVICE_ACCOUNT_MOCKIA_13086')}
                        className="text-slate-400 hover:text-white cursor-pointer shrink-0"
                      >
                        {copiedField === 'secret-fb' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                </li>

                <li>
                  <strong className="text-white block">
                    02. Start the Cloud Stream Once
                  </strong>
                  Open GitHub → <em>Actions</em> → <em>24/7 Cloud YouTube Live Globe Streamer</em> → click <strong>Run workflow</strong>.
                </li>

                <li>
                  <strong className="text-white block">
                    03. Turn Off Your Device
                  </strong>
                  Close your laptop or phone. To change the YouTube video or stop the 24/7 stream anytime, just come back to this page from your phone and update Firebase.
                </li>
              </ol>

              <div className="pt-3 border-t border-white/10 flex items-start gap-2 text-[11px] text-slate-400">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  Your YouTube RTMP Stream Key stays strictly inside GitHub Secrets and is never stored in code or Firestore.
                </span>
              </div>
            </div>

            {/* Clean Stream Capture URL */}
            <div className="bg-[#091326] border border-white/10 rounded-xl p-5 space-y-2.5">
              <div className="text-xs font-semibold text-white">Clean Fullscreen Globe URL</div>
              <div className="flex items-center gap-2">
                <code className="flex-1 bg-[#050b16] border border-white/12 rounded-lg px-3 py-2 text-xs font-mono text-amber-300 truncate">
                  {hostedCleanUrl}
                </code>
                <button
                  type="button"
                  onClick={() => copyText('obs-url', hostedCleanUrl)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/8 hover:bg-white/15 border border-white/12 text-xs font-medium text-white cursor-pointer whitespace-nowrap"
                >
                  {copiedField === 'obs-url' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedField === 'obs-url' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Live Chat Parser + Firebase Real-Time Push Tester */}
        <section
          id="parser-test"
          className="bg-[#091326] border border-white/10 rounded-xl p-6 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-amber-400" />
              <span>Test Country Detection &amp; Real-Time Firebase Push</span>
            </h2>
            <span className="text-xs text-slate-400">
              Supports 200+ countries, aliases (Bharat, USA, UK, Deutschland, Brasil), and flag emojis
            </span>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={testComment}
              onChange={(e) => setTestComment(e.target.value)}
              placeholder="e.g. Zoom to Japan 🇯🇵 please!"
              className="flex-1 bg-[#050b16] border border-white/15 rounded-lg px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
            />
            <button
              type="button"
              onClick={handleSendFirebaseTest}
              disabled={busyAction === 'firebase-test' || !parsedCountry}
              className="px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              {busyAction === 'firebase-test' ? 'Sending...' : 'Push Live Test via Firebase'}
            </button>
          </div>

          <div className="bg-[#050b16] border border-white/10 rounded-lg p-4">
            {parsedCountry ? (
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs text-emerald-400 font-medium">Matched Country</div>
                  <div className="mt-1 text-lg font-bold text-white">
                    {parsedCountry.flag} {parsedCountry.name}
                  </div>
                  <div className="text-xs text-slate-400">
                    Rank #{parsedCountry.rank} · {parsedCountry.region} · {parsedCountry.capital}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs text-slate-400">Live Population</div>
                  <div className="mt-1 font-mono tabular-nums text-lg font-bold text-amber-400">
                    {getCountryPopulationAt(parsedCountry, Date.now()).toLocaleString()}
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-500">
                No country matched in this test comment.
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
