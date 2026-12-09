#!/usr/bin/env node
/**
 * Zero-API-Key YouTube Live Chat -> Firebase Firestore Bridge
 * Runs on GitHub Actions (Node 20+, zero external npm dependencies).
 *
 * Environment variables:
 *   FIREBASE_SERVICE_ACCOUNT  - JSON string of Firebase service account key
 *   FIREBASE_PROJECT_ID       - Optional override (defaults to service account project_id)
 *   FIRESTORE_DATABASE_ID     - Defaults to ai-studio-d800f107-aee1-4097-8a5f-ca452409ac27
 *   YOUTUBE_VIDEO_ID          - Optional fallback 11-char Video ID if not yet saved in Firestore
 *   WORKER_MODE               - "streaming" | "chat-only"
 *   MAX_RUNTIME_SECONDS       - Default 19800 (5h 30m) so GitHub Actions can self-chain before 6h limit
 */

import crypto from 'node:crypto';
import fs from 'node:fs';

const FIRESTORE_DB_ID =
  process.env.FIRESTORE_DATABASE_ID || 'ai-studio-d800f107-aee1-4097-8a5f-ca452409ac27';
const FALLBACK_VIDEO_ID = (process.env.YOUTUBE_VIDEO_ID || '').trim();
const WORKER_MODE = process.env.WORKER_MODE === 'chat-only' ? 'chat-only' : 'streaming';
const MAX_RUNTIME_SECONDS = Number(process.env.MAX_RUNTIME_SECONDS || 19800);
const STOP_SIGNAL_FILE = process.env.STOP_SIGNAL_FILE || '/tmp/cloud-stream-stop';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function base64Url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

// Parse Firebase Service Account JSON
let serviceAccount;
try {
  const raw =
    process.env.FIREBASE_SERVICE_ACCOUNT_MOCKIA_13086 ||
    process.env.FIREBASE_SERVICE_ACCOUNT ||
    '';
  if (!raw.trim()) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_MOCKIA_13086 secret is missing.');
  }
  serviceAccount = JSON.parse(raw);
} catch (err) {
  console.error('Failed to parse FIREBASE_SERVICE_ACCOUNT_MOCKIA_13086:', err.message);
  process.exit(1);
}

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || serviceAccount.project_id || 'mockia-13086';
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${FIRESTORE_DB_ID}/documents`;

let cachedAccessToken = '';
let tokenExpiresAtMs = 0;

async function getGoogleAccessToken() {
  if (cachedAccessToken && Date.now() < tokenExpiresAtMs - 120_000) {
    return cachedAccessToken;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: 'https://oauth2.googleapis.com/token',
      exp: nowSec + 3600,
      iat: nowSec,
    })
  );

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  const signature = base64Url(signer.sign(serviceAccount.private_key));
  const assertion = `${header}.${claim}.${signature}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`Google OAuth token error: ${JSON.stringify(data)}`);
  }

  cachedAccessToken = data.access_token;
  tokenExpiresAtMs = Date.now() + Number(data.expires_in || 3600) * 1000;
  return cachedAccessToken;
}

function toFirestoreValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  return { stringValue: String(val) };
}

function fromFirestoreFields(fields = {}) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    if ('stringValue' in v) out[k] = v.stringValue;
    else if ('booleanValue' in v) out[k] = v.booleanValue;
    else if ('integerValue' in v) out[k] = Number(v.integerValue);
    else if ('doubleValue' in v) out[k] = Number(v.doubleValue);
    else if ('nullValue' in v) out[k] = null;
  }
  return out;
}

async function readLiveStreamConfig() {
  const token = await getGoogleAccessToken();
  const res = await fetch(`${FIRESTORE_BASE}/LiveStreamConfig/active`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Firestore read error: HTTP ${res.status}`);
  const doc = await res.json();
  return fromFirestoreFields(doc.fields || {});
}

async function patchLiveStreamConfig(fieldsObj) {
  const token = await getGoogleAccessToken();
  const keys = Object.keys(fieldsObj);
  const maskParams = keys.map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
  const fields = {};
  for (const [k, v] of Object.entries(fieldsObj)) {
    fields[k] = toFirestoreValue(v);
  }
  const res = await fetch(`${FIRESTORE_BASE}/LiveStreamConfig/active?${maskParams}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) {
    const txt = await res.text();
    console.warn(`Firestore config patch warning (${res.status}):`, txt.slice(0, 200));
  }
}

async function writeChatMessageToFirestore(msg, videoId) {
  const token = await getGoogleAccessToken();
  const safeDocId = msg.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || `m_${Date.now()}`;
  const fields = {
    messageId: toFirestoreValue(msg.id),
    authorName: toFirestoreValue(msg.authorName.slice(0, 120)),
    authorAvatar: toFirestoreValue(msg.authorAvatar),
    messageText: toFirestoreValue(msg.messageText.slice(0, 500)),
    videoId: toFirestoreValue(videoId),
    source: toFirestoreValue('youtube-nokey'),
    publishedAt: toFirestoreValue(msg.publishedAt),
    createdAtMs: toFirestoreValue(Date.now()),
  };

  const res = await fetch(`${FIRESTORE_BASE}/LiveChatQueue/${encodeURIComponent(safeDocId)}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) {
    console.warn(`Failed to write chat message ${safeDocId}: HTTP ${res.status}`);
  }
}

async function initNoKeyLiveChat(videoId) {
  const res = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, {
    headers: {
      'User-Agent': BROWSER_UA,
      'Accept-Language': 'en-US,en;q=0.9',
    },
  });
  if (!res.ok) throw new Error(`Watch page HTTP ${res.status}`);
  const html = await res.text();

  const apiKeyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
  const versionMatch = html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/);
  const titleMatch = html.match(/<title>([^<]+)<\/title>/);
  const channelMatch = html.match(/"ownerChannelName":"([^"]+)"/);

  let continuation = '';
  const liveMatch = html.match(/"liveChatRenderer"[\s\S]{0,4000}?"continuation":"([^"]+)"/);
  if (liveMatch?.[1]) {
    continuation = liveMatch[1];
  } else {
    const reloadMatch = html.match(/"reloadContinuationData":\{"continuation":"([^"]+)"/);
    if (reloadMatch?.[1]) continuation = reloadMatch[1];
  }

  if (!apiKeyMatch?.[1] || !continuation) {
    throw new Error('No active Live Chat found on this video yet.');
  }

  return {
    innerTubeKey: apiKeyMatch[1],
    clientVersion: versionMatch?.[1] || '2.20250101.00.00',
    continuation,
    broadcastTitle: (titleMatch?.[1] || 'YouTube Live').replace(/\s*-\s*YouTube\s*$/, ''),
    channelTitle: channelMatch?.[1] || 'YouTube Channel',
  };
}

function parseRuns(runs) {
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

async function pollChat(session) {
  const url = `https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?key=${encodeURIComponent(session.innerTubeKey)}`;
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
          clientVersion: session.clientVersion,
        },
      },
      continuation: session.continuation,
    }),
  });
  if (!res.ok) throw new Error(`InnerTube HTTP ${res.status}`);
  const data = await res.json();
  const lc = data?.continuationContents?.liveChatContinuation;
  if (!lc) throw new Error('Live chat continuation ended.');

  let nextCont = session.continuation;
  let timeoutMs = 3500;
  for (const c of lc.continuations || []) {
    const inner =
      c.invalidationContinuationData || c.timedContinuationData || c.reloadContinuationData;
    if (inner?.continuation) {
      nextCont = inner.continuation;
      if (inner.timeoutMs) {
        timeoutMs = Math.max(2000, Math.min(10000, Number(inner.timeoutMs)));
      }
      break;
    }
  }
  session.continuation = nextCont;

  const messages = [];
  for (const act of lc.actions || []) {
    const item = act?.addChatItemAction?.item;
    const renderer = item?.liveChatTextMessageRenderer || item?.liveChatPaidMessageRenderer;
    if (!renderer) continue;
    const id = String(renderer.id || '');
    const authorName = String(renderer.authorName?.simpleText || 'Viewer');
    const thumbs = renderer.authorPhoto?.thumbnails;
    const rawAvatar =
      Array.isArray(thumbs) && thumbs.length > 0 ? String(thumbs[thumbs.length - 1]?.url || '') : '';
    const authorAvatar = rawAvatar.startsWith('https://') ? rawAvatar : '';
    const messageText = parseRuns(renderer.message?.runs || []);
    const usec = Number(renderer.timestampUsec || 0);
    const publishedAt =
      usec > 0 ? new Date(Math.floor(usec / 1000)).toISOString() : new Date().toISOString();

    if (id && messageText) {
      messages.push({ id, authorName, authorAvatar, messageText, publishedAt });
    }
  }

  return { messages, timeoutMs };
}

async function main() {
  const startedAt = Date.now();
  const maxRuntimeMs = MAX_RUNTIME_SECONDS * 1000;
  const seenIds = new Set();

  let activeVideoId = '';
  let chatSession = null;
  let bridgedCount = 0;
  let lastConfigCheck = 0;
  let lastHeartbeat = 0;
  let streamEnabled = true;

  console.log(`Starting Zero-API-Key YouTube Chat Bridge (mode=${WORKER_MODE}, project=${PROJECT_ID})`);

  while (Date.now() - startedAt < maxRuntimeMs) {
    // 1. Periodically read Firestore LiveStreamConfig/active (every 15s)
    if (Date.now() - lastConfigCheck >= 15_000) {
      lastConfigCheck = Date.now();
      try {
        const cfg = await readLiveStreamConfig();
        if (cfg) {
          streamEnabled = cfg.streamEnabled !== false;
          if (!streamEnabled) {
            console.log('streamEnabled set to false in Firestore. Stopping gracefully...');
            await patchLiveStreamConfig({
              workerStatus: 'stopped',
              workerHeartbeatAt: new Date().toISOString(),
              workerMessage: 'Stopped cleanly from dashboard.',
              updatedAt: new Date().toISOString(),
            });
            try {
              fs.writeFileSync(STOP_SIGNAL_FILE, 'stop');
            } catch {}
            process.exit(0);
          }

          const nextVid =
            cfg.videoId && VIDEO_ID_REGEX.test(cfg.videoId)
              ? cfg.videoId
              : FALLBACK_VIDEO_ID && VIDEO_ID_REGEX.test(FALLBACK_VIDEO_ID)
                ? FALLBACK_VIDEO_ID
                : '';

          if (nextVid && nextVid !== activeVideoId) {
            console.log(`Switching live chat target to Video ID: ${nextVid}`);
            activeVideoId = nextVid;
            chatSession = null;
          }
        } else if (FALLBACK_VIDEO_ID && VIDEO_ID_REGEX.test(FALLBACK_VIDEO_ID) && !activeVideoId) {
          activeVideoId = FALLBACK_VIDEO_ID;
        }
      } catch (err) {
        console.warn('Config check error:', err.message);
      }
    }

    // 2. If no video ID yet, wait and heartbeat
    if (!activeVideoId) {
      if (Date.now() - lastHeartbeat >= 20_000) {
        lastHeartbeat = Date.now();
        await patchLiveStreamConfig({
          streamEnabled: true,
          workerStatus: WORKER_MODE,
          workerHeartbeatAt: new Date().toISOString(),
          workerMessage: 'Cloud streamer running — paste your YouTube Live Video URL on /connect to attach live chat.',
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }
      await sleep(4000);
      continue;
    }

    // 3. Initialize Zero-API-Key InnerTube chat session if needed
    if (!chatSession) {
      try {
        console.log(`Connecting to YouTube Live Chat (no API key) for ${activeVideoId}...`);
        chatSession = await initNoKeyLiveChat(activeVideoId);
        console.log(`Connected to "${chatSession.broadcastTitle}" (${chatSession.channelTitle})`);
        // Prime first page so older pre-connect chat history is skipped
        try {
          const initial = await pollChat(chatSession);
          for (const m of initial.messages) seenIds.add(m.id);
        } catch {}

        await patchLiveStreamConfig({
          streamEnabled: true,
          broadcastTitle: chatSession.broadcastTitle,
          channelTitle: chatSession.channelTitle,
          workerStatus: WORKER_MODE,
          workerHeartbeatAt: new Date().toISOString(),
          workerMessage: `Live chat active for "${chatSession.broadcastTitle}" (No API Key).`,
          chatMessagesBridged: bridgedCount,
          updatedAt: new Date().toISOString(),
        });
        lastHeartbeat = Date.now();
      } catch (err) {
        console.warn(`Live chat init retry (${activeVideoId}): ${err.message}`);
        await patchLiveStreamConfig({
          streamEnabled: true,
          workerStatus: WORKER_MODE,
          workerHeartbeatAt: new Date().toISOString(),
          workerMessage: `Waiting for live chat on ${activeVideoId}: ${err.message}`,
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
        await sleep(10_000);
        continue;
      }
    }

    // 4. Poll fresh viewer comments and write them into Firestore LiveChatQueue
    let waitMs = 3500;
    try {
      const { messages, timeoutMs } = await pollChat(chatSession);
      waitMs = timeoutMs;

      for (const msg of messages) {
        if (seenIds.has(msg.id)) continue;
        seenIds.add(msg.id);
        if (seenIds.size > 5000) {
          const oldest = seenIds.values().next().value;
          if (oldest) seenIds.delete(oldest);
        }
        await writeChatMessageToFirestore(msg, activeVideoId);
        bridgedCount += 1;
        console.log(`[CHAT] ${msg.authorName}: ${msg.messageText}`);
      }
    } catch (err) {
      console.warn('Chat poll error, will reconnect:', err.message);
      chatSession = null;
      waitMs = 6000;
    }

    // 5. Periodic heartbeat every 25s
    if (Date.now() - lastHeartbeat >= 25_000) {
      lastHeartbeat = Date.now();
      await patchLiveStreamConfig({
        streamEnabled: true,
        workerStatus: WORKER_MODE,
        workerHeartbeatAt: new Date().toISOString(),
        workerMessage: `Active (${bridgedCount} live comments bridged without API key).`,
        chatMessagesBridged: bridgedCount,
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    }

    await sleep(waitMs);
  }

  console.log('Completed 5h 30m shift cleanly. Exiting for next GitHub Actions relay.');
}

main().catch((err) => {
  console.error('Bridge fatal error:', err);
  process.exit(1);
});
