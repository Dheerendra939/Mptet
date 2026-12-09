import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const YT_WATCH_BASE = 'https://www.youtube.com/watch';
const YT_INNERTUBE_LIVE_CHAT = 'https://www.youtube.com/youtubei/v1/live_chat/get_live_chat';
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface YouTubeNoKeySession {
  connected: boolean;
  videoId: string;
  broadcastTitle: string;
  channelTitle: string;
  innerTubeKey: string;
  clientVersion: string;
  continuation: string;
  connectedAt: string | null;
  pollingIntervalMs: number;
  lastError: string | null;
  dwellSeconds: number;
  cooldownSeconds: number;
  showChatTicker: boolean;
}

const ytSession: YouTubeNoKeySession = {
  connected: false,
  videoId: '',
  broadcastTitle: '',
  channelTitle: '',
  innerTubeKey: '',
  clientVersion: '2.20250101.00.00',
  continuation: '',
  connectedAt: null,
  pollingIntervalMs: 3500,
  lastError: null,
  dwellSeconds: 9,
  cooldownSeconds: 20,
  showChatTicker: true,
};

const ALLOWED_YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'studio.youtube.com',
]);

const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

function extractYouTubeVideoId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (VIDEO_ID_REGEX.test(trimmed)) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!ALLOWED_YT_HOSTS.has(parsed.hostname.toLowerCase())) return null;

    if (parsed.hostname.toLowerCase() === 'youtu.be') {
      const candidate = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return VIDEO_ID_REGEX.test(candidate) ? candidate : null;
    }

    const vParam = parsed.searchParams.get('v');
    if (vParam && VIDEO_ID_REGEX.test(vParam)) {
      return vParam;
    }

    const segments = parsed.pathname.split('/').filter(Boolean);
    for (let i = 0; i < segments.length; i++) {
      if (['live', 'embed', 'shorts', 'video'].includes(segments[i]) && segments[i + 1]) {
        const candidate = segments[i + 1];
        if (VIDEO_ID_REGEX.test(candidate)) return candidate;
      }
    }
  } catch {
    return null;
  }

  return null;
}

function getSanitizedStatus() {
  return {
    connected: ytSession.connected,
    mode: 'no-api-key',
    videoId: ytSession.videoId,
    broadcastTitle: ytSession.broadcastTitle,
    channelTitle: ytSession.channelTitle,
    connectedAt: ytSession.connectedAt,
    pollingIntervalMs: ytSession.pollingIntervalMs,
    lastError: ytSession.lastError,
    dwellSeconds: ytSession.dwellSeconds,
    cooldownSeconds: ytSession.cooldownSeconds,
    showChatTicker: ytSession.showChatTicker,
  };
}

/**
 * Fetches YouTube's public live watch page (NO API KEY needed) and extracts
 * the live chat continuation token, stream title, and channel name.
 */
async function initNoKeyLiveChat(videoId: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const watchUrl = `${YT_WATCH_BASE}?v=${encodeURIComponent(videoId)}`;
    const res = await fetch(watchUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Could not load YouTube video page (HTTP ${res.status}).`);
    }
    const html = await res.text();

    const apiKeyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
    const versionMatch = html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/);
    const titleMatch = html.match(/<title>([^<]+)<\/title>/);
    const channelMatch = html.match(/"ownerChannelName":"([^"]+)"/);

    // Extract live chat continuation token (top chat or live chat)
    let continuation = '';
    const liveChatBlockMatch = html.match(
      /"liveChatRenderer"[\s\S]{0,4000}?"continuation":"([^"]+)"/
    );
    if (liveChatBlockMatch?.[1]) {
      continuation = liveChatBlockMatch[1];
    } else {
      const fallbackMatch = html.match(
        /"reloadContinuationData":\{"continuation":"([^"]+)"/
      );
      if (fallbackMatch?.[1]) {
        continuation = fallbackMatch[1];
      }
    }

    if (!apiKeyMatch?.[1] || !continuation) {
      throw new Error(
        'No active Live Chat detected on this YouTube video. Ensure the stream is currently Live (Public or Unlisted) with Live Chat enabled.'
      );
    }

    const rawTitle = (titleMatch?.[1] || 'YouTube Live Broadcast').replace(/\s*-\s*YouTube\s*$/, '');
    const channelTitle = channelMatch?.[1] || 'YouTube Live Channel';

    return {
      innerTubeKey: apiKeyMatch[1],
      clientVersion: versionMatch?.[1] || '2.20250101.00.00',
      continuation,
      broadcastTitle: rawTitle,
      channelTitle,
    };
  } finally {
    clearTimeout(timeout);
  }
}

function parseInnerTubeRuns(runs: any[]): string {
  if (!Array.isArray(runs)) return '';
  return runs
    .map((r) => {
      if (typeof r?.text === 'string') return r.text;
      if (r?.emoji?.isCustomEmoji) return r?.emoji?.shortcuts?.[0] || '';
      if (typeof r?.emoji?.emojiId === 'string') return r.emoji.emojiId;
      return '';
    })
    .join('')
    .trim();
}

async function pollNoKeyLiveChat() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const url = `${YT_INNERTUBE_LIVE_CHAT}?key=${encodeURIComponent(ytSession.innerTubeKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': BROWSER_UA,
        Origin: 'https://www.youtube.com',
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: ytSession.clientVersion,
          },
        },
        continuation: ytSession.continuation,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`YouTube live chat feed returned HTTP ${res.status}`);
    }

    const data: any = await res.json();
    const lc = data?.continuationContents?.liveChatContinuation;
    if (!lc) {
      throw new Error('Live chat stream ended or continuation expired.');
    }

    // Extract next continuation token & polling timeout
    let nextContinuation = ytSession.continuation;
    let timeoutMs = 3500;
    const continuations = Array.isArray(lc.continuations) ? lc.continuations : [];
    for (const c of continuations) {
      const inner =
        c.invalidationContinuationData ||
        c.timedContinuationData ||
        c.reloadContinuationData;
      if (inner?.continuation) {
        nextContinuation = inner.continuation;
        if (inner.timeoutMs) {
          timeoutMs = Math.max(2000, Math.min(12000, Number(inner.timeoutMs)));
        }
        break;
      }
    }

    ytSession.continuation = nextContinuation;
    ytSession.pollingIntervalMs = timeoutMs;

    const actions = Array.isArray(lc.actions) ? lc.actions : [];
    const messages: Array<{
      id: string;
      authorName: string;
      authorAvatar: string;
      messageText: string;
      publishedAt: string;
    }> = [];

    for (const act of actions) {
      const item = act?.addChatItemAction?.item;
      const renderer =
        item?.liveChatTextMessageRenderer || item?.liveChatPaidMessageRenderer;
      if (!renderer) continue;

      const id = String(renderer.id || '');
      const authorName = String(renderer.authorName?.simpleText || 'Viewer');
      const thumbs = renderer.authorPhoto?.thumbnails;
      const rawAvatar =
        Array.isArray(thumbs) && thumbs.length > 0
          ? String(thumbs[thumbs.length - 1]?.url || '')
          : '';
      const authorAvatar = rawAvatar.startsWith('https://') ? rawAvatar : '';
      const messageText = parseInnerTubeRuns(renderer.message?.runs || []);
      const usec = Number(renderer.timestampUsec || 0);
      const publishedAt =
        usec > 0 ? new Date(Math.floor(usec / 1000)).toISOString() : new Date().toISOString();

      if (id && messageText) {
        messages.push({
          id,
          authorName,
          authorAvatar,
          messageText,
          publishedAt,
        });
      }
    }

    return { messages, pollingIntervalMs: timeoutMs };
  } finally {
    clearTimeout(timeout);
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/youtube/status', (_req: Request, res: Response) => {
    res.json(getSanitizedStatus());
  });

  app.post('/api/youtube/settings', (req: Request, res: Response) => {
    const { dwellSeconds, cooldownSeconds, showChatTicker } = req.body || {};
    if (typeof dwellSeconds === 'number' && Number.isFinite(dwellSeconds)) {
      ytSession.dwellSeconds = Math.max(3, Math.min(30, Math.round(dwellSeconds)));
    }
    if (typeof cooldownSeconds === 'number' && Number.isFinite(cooldownSeconds)) {
      ytSession.cooldownSeconds = Math.max(0, Math.min(120, Math.round(cooldownSeconds)));
    }
    if (typeof showChatTicker === 'boolean') {
      ytSession.showChatTicker = showChatTicker;
    }
    res.json(getSanitizedStatus());
  });

  // Zero-API-Key YouTube Live Chat Connection
  app.post('/api/youtube/connect', async (req: Request, res: Response) => {
    try {
      const body = req.body || {};
      const rawVideoInput = typeof body.videoInput === 'string' ? body.videoInput.trim() : '';

      if (typeof body.dwellSeconds === 'number' && Number.isFinite(body.dwellSeconds)) {
        ytSession.dwellSeconds = Math.max(3, Math.min(30, Math.round(body.dwellSeconds)));
      }
      if (typeof body.cooldownSeconds === 'number' && Number.isFinite(body.cooldownSeconds)) {
        ytSession.cooldownSeconds = Math.max(0, Math.min(120, Math.round(body.cooldownSeconds)));
      }
      if (typeof body.showChatTicker === 'boolean') {
        ytSession.showChatTicker = body.showChatTicker;
      }

      const videoId = extractYouTubeVideoId(rawVideoInput);
      if (!videoId) {
        res.status(400).json({
          error:
            'Please paste a valid YouTube Live URL (e.g. https://youtube.com/watch?v=...) or 11-character Video ID.',
        });
        return;
      }

      const init = await initNoKeyLiveChat(videoId);

      ytSession.connected = true;
      ytSession.videoId = videoId;
      ytSession.broadcastTitle = init.broadcastTitle;
      ytSession.channelTitle = init.channelTitle;
      ytSession.innerTubeKey = init.innerTubeKey;
      ytSession.clientVersion = init.clientVersion;
      ytSession.continuation = init.continuation;
      ytSession.connectedAt = new Date().toISOString();
      ytSession.pollingIntervalMs = 3500;
      ytSession.lastError = null;

      // Prime one poll so old pre-connect chat messages are skipped
      try {
        await pollNoKeyLiveChat();
      } catch {
        // Non-fatal priming skip
      }

      res.json({ ok: true, status: getSanitizedStatus() });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to connect to YouTube Live Chat.';
      ytSession.lastError = message;
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/youtube/disconnect', (_req: Request, res: Response) => {
    ytSession.connected = false;
    ytSession.videoId = '';
    ytSession.broadcastTitle = '';
    ytSession.channelTitle = '';
    ytSession.innerTubeKey = '';
    ytSession.continuation = '';
    ytSession.connectedAt = null;
    ytSession.lastError = null;
    res.json({ ok: true, status: getSanitizedStatus() });
  });

  app.get('/api/youtube/poll', async (_req: Request, res: Response) => {
    if (!ytSession.connected || !ytSession.continuation) {
      res.json({ connected: false, messages: [], pollingIntervalMs: 4000 });
      return;
    }

    try {
      const { messages, pollingIntervalMs } = await pollNoKeyLiveChat();
      ytSession.lastError = null;
      res.json({
        connected: true,
        messages,
        pollingIntervalMs,
        broadcastTitle: ytSession.broadcastTitle,
        channelTitle: ytSession.channelTitle,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to poll YouTube Live Chat.';
      ytSession.lastError = message;
      res.status(502).json({
        connected: ytSession.connected,
        messages: [],
        pollingIntervalMs: 6000,
        error: message,
      });
    }
  });

  // Mount Vite dev middleware or serve static production build
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
      plugins: [
        {
          name: 'disable-hmr-client-connect',
          enforce: 'post',
          transform(code, id) {
            if (id.includes('vite/dist/client/client.mjs')) {
              return code.replace(
                'transport.connect(createHMRHandler(handleMessage));',
                '/* HMR disabled in middleware mode */'
              );
            }
            return null;
          },
        },
      ],
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
