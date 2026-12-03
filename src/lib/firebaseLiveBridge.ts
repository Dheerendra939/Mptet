import {
  doc,
  setDoc,
  addDoc,
  collection,
  onSnapshot,
  query,
  orderBy,
  limit,
} from 'firebase/firestore';
import {
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import { auth, db } from './firebase';

export const ADMIN_EMAIL = 'qzquiz50@gmail.com';

export interface FirebaseLiveConfig {
  videoId: string;
  videoUrl: string;
  broadcastTitle: string;
  channelTitle: string;
  streamEnabled: boolean;
  dwellSeconds: number;
  cooldownSeconds: number;
  autoTour: boolean;
  showChatTicker: boolean;
  workerStatus: 'idle' | 'streaming' | 'chat-only' | 'stopped' | 'error';
  workerHeartbeatAt: string | null;
  workerMessage: string;
  chatMessagesBridged: number;
  updatedAt: string;
}

export interface FirebaseChatEvent {
  docId: string;
  messageId: string;
  authorName: string;
  authorAvatar: string;
  messageText: string;
  videoId: string;
  source: 'youtube-nokey' | 'admin-test';
  publishedAt: string;
  createdAtMs: number;
}

export const DEFAULT_FIREBASE_LIVE_CONFIG: FirebaseLiveConfig = {
  videoId: '',
  videoUrl: '',
  broadcastTitle: '',
  channelTitle: '',
  streamEnabled: false,
  dwellSeconds: 9,
  cooldownSeconds: 20,
  autoTour: true,
  showChatTicker: true,
  workerStatus: 'idle',
  workerHeartbeatAt: null,
  workerMessage: 'Waiting for GitHub Actions cloud streamer to start.',
  chatMessagesBridged: 0,
  updatedAt: '',
};

const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const ALLOWED_YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'studio.youtube.com',
]);

export function parseYouTubeVideoIdClient(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;
  if (VIDEO_ID_REGEX.test(trimmed)) return trimmed;

  try {
    const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!ALLOWED_YT_HOSTS.has(parsed.hostname.toLowerCase())) return null;

    if (parsed.hostname.toLowerCase() === 'youtu.be') {
      const candidate = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return VIDEO_ID_REGEX.test(candidate) ? candidate : null;
    }

    const vParam = parsed.searchParams.get('v');
    if (vParam && VIDEO_ID_REGEX.test(vParam)) return vParam;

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

export function isAdminUser(user: User | null): boolean {
  return Boolean(user?.email && user.email.toLowerCase() === ADMIN_EMAIL);
}

export function subscribeAuthUser(callback: (user: User | null) => void) {
  return onAuthStateChanged(auth, callback);
}

export async function signInAdminWithGoogle(): Promise<User> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(auth, provider);
  return result.user;
}

export async function signOutAdmin(): Promise<void> {
  await signOut(auth);
}

/**
 * Real-time subscription to Firestore LiveStreamConfig/active.
 * Works on both Firebase Hosting static builds and local dev without any backend server.
 */
export function subscribeLiveStreamConfig(
  onUpdate: (config: FirebaseLiveConfig) => void
) {
  const ref = doc(db, 'LiveStreamConfig', 'active');
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        onUpdate({
          ...DEFAULT_FIREBASE_LIVE_CONFIG,
          videoId: typeof d.videoId === 'string' ? d.videoId : '',
          videoUrl: typeof d.videoUrl === 'string' ? d.videoUrl : '',
          broadcastTitle: typeof d.broadcastTitle === 'string' ? d.broadcastTitle : '',
          channelTitle: typeof d.channelTitle === 'string' ? d.channelTitle : '',
          streamEnabled: Boolean(d.streamEnabled),
          dwellSeconds: typeof d.dwellSeconds === 'number' ? d.dwellSeconds : 9,
          cooldownSeconds: typeof d.cooldownSeconds === 'number' ? d.cooldownSeconds : 20,
          autoTour: typeof d.autoTour === 'boolean' ? d.autoTour : true,
          showChatTicker: typeof d.showChatTicker === 'boolean' ? d.showChatTicker : true,
          workerStatus: d.workerStatus || 'idle',
          workerHeartbeatAt: typeof d.workerHeartbeatAt === 'string' ? d.workerHeartbeatAt : null,
          workerMessage: typeof d.workerMessage === 'string' ? d.workerMessage : '',
          chatMessagesBridged: typeof d.chatMessagesBridged === 'number' ? d.chatMessagesBridged : 0,
          updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : '',
        });
      } else {
        onUpdate(DEFAULT_FIREBASE_LIVE_CONFIG);
      }
    },
    (err) => {
      console.debug('LiveStreamConfig subscription notice:', err.message);
    }
  );
}

/**
 * Admin writes non-secret broadcast config into Firestore LiveStreamConfig/active.
 */
export async function saveLiveStreamConfig(
  partial: Partial<FirebaseLiveConfig>
): Promise<void> {
  const ref = doc(db, 'LiveStreamConfig', 'active');
  const payload = {
    streamEnabled: Boolean(partial.streamEnabled),
    updatedAt: new Date().toISOString(),
    ...partial,
  };
  await setDoc(ref, payload, { merge: true });
}

/**
 * Real-time subscription to incoming YouTube Live chat comments bridged into Firestore by GitHub Actions.
 */
export function subscribeLiveChatQueue(
  onNewEvents: (events: FirebaseChatEvent[]) => void
) {
  const q = query(
    collection(db, 'LiveChatQueue'),
    orderBy('createdAtMs', 'desc'),
    limit(25)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: FirebaseChatEvent[] = [];
      snapshot.forEach((docSnap) => {
        const d = docSnap.data();
        const rawAvatar = typeof d.authorAvatar === 'string' ? d.authorAvatar : '';
        items.push({
          docId: docSnap.id,
          messageId: typeof d.messageId === 'string' ? d.messageId : docSnap.id,
          authorName: typeof d.authorName === 'string' ? d.authorName : 'Viewer',
          authorAvatar: rawAvatar.startsWith('https://') ? rawAvatar : '',
          messageText: typeof d.messageText === 'string' ? d.messageText : '',
          videoId: typeof d.videoId === 'string' ? d.videoId : '',
          source: d.source === 'admin-test' ? 'admin-test' : 'youtube-nokey',
          publishedAt:
            typeof d.publishedAt === 'string' ? d.publishedAt : new Date().toISOString(),
          createdAtMs: typeof d.createdAtMs === 'number' ? d.createdAtMs : Date.now(),
        });
      });
      // Return in chronological order (oldest first among recent batch)
      onNewEvents(items.reverse());
    },
    (err) => {
      console.debug('LiveChatQueue subscription notice:', err.message);
    }
  );
}

/**
 * Admin helper to send a real live test comment through Firebase Firestore to verify instant globe zoom.
 */
export async function pushAdminTestChatComment(
  authorName: string,
  messageText: string,
  videoId = ''
): Promise<void> {
  const now = Date.now();
  await addDoc(collection(db, 'LiveChatQueue'), {
    messageId: `admin_${now}_${Math.random().toString(36).slice(2, 7)}`,
    authorName: authorName.trim().slice(0, 60) || 'Admin Test',
    authorAvatar: '',
    messageText: messageText.trim().slice(0, 300),
    videoId,
    source: 'admin-test',
    publishedAt: new Date(now).toISOString(),
    createdAtMs: now,
  });
}

/**
 * Returns true if the cloud worker sent a heartbeat within the last 90 seconds.
 */
export function isCloudWorkerAlive(config: FirebaseLiveConfig): boolean {
  if (!config.workerHeartbeatAt) return false;
  const ts = Date.parse(config.workerHeartbeatAt);
  if (Number.isNaN(ts)) return false;
  return Date.now() - ts < 90_000;
}
