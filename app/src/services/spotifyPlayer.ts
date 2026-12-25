/**
 * Spotify Web Playback SDK integration.
 *
 * The SDK fires 'ready' with a device_id BEFORE Spotify's API servers
 * have registered that device. Calling the REST API immediately gets
 * 404 "Device not found". To fix this, we poll GET /v1/me/player/devices
 * until our device appears in the list before attempting playback.
 */

let player: Spotify.Player | null = null;
let deviceId: string | null = null;
let sdkDeviceId: string | null = null;
let deviceGeneration = 0;
let connectionAttempt: Promise<boolean> | null = null;
let sdkLoaded = false;
let sdkReady: Promise<void> | null = null;
let pausedTrack: Spotify.Track | null = null;
let deviceConfirmed = false;
let audioUnlocked = false;

/**
 * Pre-unlock the browser's audio context from a user gesture (click/tap).
 * Must be called synchronously from a user interaction handler.
 * The SDK still needs its own activation and may require a direct resume.
 */
export function preUnlockAudio(): void {
  if (audioUnlocked) return;
  try {
    // Method 1: Resume an AudioContext
    const audioWindow = window as Window & { webkitAudioContext?: typeof AudioContext };
    const AudioContextType = window.AudioContext || audioWindow.webkitAudioContext;
    const ctx = new AudioContextType();
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    // Play a silent buffer to fully unlock
    const buf = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(0);

    // Method 2: Also play a silent HTML Audio element
    const audio = new Audio();
    audio.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
    audio.volume = 0;
    audio.play().catch(() => {});

    audioUnlocked = true;
    console.log('[Tunes] Audio pre-unlocked from user gesture');
  } catch (e) {
    console.warn('[Tunes] preUnlockAudio failed:', e);
  }
}

function loadSDK(): Promise<void> {
  if (sdkLoaded) return Promise.resolve();
  if (sdkReady) return sdkReady;

  sdkReady = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://sdk.scdn.co/spotify-player.js';
    script.async = true;

    const fail = () => {
      clearTimeout(timeout);
      script.remove();
      sdkReady = null;
      reject(new Error('Spotify player could not load. Check your connection or content blocker.'));
    };
    const timeout = setTimeout(fail, 12000);
    script.onerror = fail;
    window.onSpotifyWebPlaybackSDKReady = () => {
      clearTimeout(timeout);
      sdkLoaded = true;
      resolve();
    };

    document.body.appendChild(script);
  });

  return sdkReady;
}

export interface SpotifyPlayerCallbacks {
  onReady: (id: string) => void;
  onNotReady: () => void;
  onError: (message: string) => void;
  onStateChange: (paused: boolean, track: Spotify.Track) => void;
  onAutoplayFailed: () => void;
  onActive: (active: boolean) => void;
  onDeviceConfirmed: () => void;
}

function connectPlayer(): Promise<boolean> {
  if (!player || deviceId) return Promise.resolve(!!deviceId);
  const source = player;
  connectionAttempt ??= player.connect().catch(() => false).finally(() => {
    if (player === source) connectionAttempt = null;
  });
  return connectionAttempt;
}
export async function initPlayer(
  getToken: () => Promise<string>,
  callbacks: SpotifyPlayerCallbacks,
): Promise<void> {
  if (player) {
    await connectPlayer();
    return;
  }

  const generation = deviceGeneration;
  try {
    await loadSDK();
  } catch (error) {
    if (generation !== deviceGeneration) return;
    throw error;
  }
  if (player || generation !== deviceGeneration) return;

  const playerName = 'Tunes Game ' + Math.random().toString(36).slice(2, 8);
  player = new window.Spotify.Player({
    name: playerName,
    getOAuthToken: (cb) => {
      getToken().then(cb).catch(() => cb(''));
    },
    volume: 0.8,
  });

  const currentPlayer = player;
  player.addListener('ready', ({ device_id }) => {
    if (player !== currentPlayer) return;
    pausedTrack = null;
    sdkDeviceId = device_id;
    deviceId = device_id;
    deviceConfirmed = false;
    console.log('[Tunes] SDK ready');
    callbacks.onReady(device_id);

    // Start polling to confirm the device is registered with Spotify's servers
    void pollForDevice(device_id, playerName, ++deviceGeneration, getToken, callbacks);
  });

  player.addListener('not_ready', ({ device_id }) => {
    if (sdkDeviceId !== device_id) return;
    pausedTrack = null;
    sdkDeviceId = null;
    deviceGeneration++;
    console.warn('[Tunes] Device offline');
    deviceId = null;
    deviceConfirmed = false;
    callbacks.onNotReady();
  });

  player.addListener('authentication_error', (err) => {
    console.error('[Tunes] Auth error:', err.message);
    callbacks.onError('Spotify session expired — go back to Home and reconnect Spotify.');
  });

  player.addListener('initialization_error', (err) => {
    console.error('[Tunes] Init error:', err.message);
    callbacks.onError('Couldn\'t start the Spotify player — refresh this page and try again.');
  });

  player.addListener('account_error', (err) => {
    console.error('[Tunes] Account error:', err.message);
    callbacks.onError('Spotify Premium is required to host with full tracks.');
  });

  player.addListener('playback_error', (err) => {
    console.error('[Tunes] Playback error:', err.message);
    callbacks.onError('Spotify could not play this track. Tap Play to retry or skip the song.');
  });

  player.addListener('autoplay_failed', () => {
    console.warn('[Tunes] Autoplay blocked by browser');
    callbacks.onAutoplayFailed();
  });

  player.addListener('player_state_changed', (state) => {
    const track = state?.track_window?.current_track;
    pausedTrack = state?.paused && track ? track : null;
    if (!state || !track) {
      callbacks.onActive(false);
      return;
    }
    callbacks.onActive(true);
    callbacks.onStateChange(state.paused, track);
  });

  const connected = await connectPlayer();
  if (player !== currentPlayer) return;
  if (!connected) {
    callbacks.onError('Couldn\'t reach Spotify — check your connection, then tap the play button to retry.');
  } else {
    console.log('[Tunes] Player connected, waiting for device registration...');
  }
}

/**
 * Poll GET /v1/me/player/devices until our device appears.
 *
 * Some SDK device IDs differ from the REST API IDs. Use the exact ID
 * when available, or this document's player name if Spotify rewrites the ID.
 */
async function pollForDevice(
  _sdkDeviceId: string,
  playerName: string,
  generation: number,
  getToken: () => Promise<string>,
  callbacks: SpotifyPlayerCallbacks,
): Promise<void> {
  const MAX_POLLS = 6;
  const POLL_INTERVAL = 2000;
  let failure: string | null = null;

  for (let i = 0; i < MAX_POLLS; i++) {
    if (generation !== deviceGeneration) return;
    try {
      const token = await getToken();
      const res = await fetch('https://api.spotify.com/v1/me/player/devices', {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
      });

      if (generation !== deviceGeneration) return;
      failure = res.ok ? null : spotifyResponseMessage(res.status);
      if ([401, 403, 429].includes(res.status)) {
        callbacks.onError(spotifyResponseMessage(res.status));
        return;
      }
      if (res.ok) {
        const data = await res.json();
        if (generation !== deviceGeneration) return;
        const devices: { name: string; id: string | null; is_restricted?: boolean }[] = data.devices || [];
        const found = devices.find((d) => d.id === _sdkDeviceId)
          ?? devices.find((d) => d.name === playerName && d.id);
        if (found?.is_restricted) {
          callbacks.onError('Spotify cannot control playback on this device. Try another browser.');
          return;
        }
        if (found?.id) {
          // Use the API's device ID for REST calls, not the SDK's
          deviceId = found.id;
          deviceConfirmed = true;
          callbacks.onDeviceConfirmed();
          return;
        }
      }
    } catch (err) {
      failure = 'Could not reach Spotify. Check your connection and retry.';
      console.warn('[Tunes] Device poll error:', err);
    }

    if (i + 1 < MAX_POLLS) await new Promise((r) => setTimeout(r, POLL_INTERVAL));
  }

  if (generation !== deviceGeneration) return;
  callbacks.onError(failure ?? 'Spotify could not find this browser as a speaker. Reconnect to try again.');
}

export function activateElement(): void {
  if (!player) return;
  try {
    void Promise.resolve(player.activateElement()).catch(() => {
      console.warn('[Tunes] Spotify needs another tap to enable audio.');
    });
  } catch {
    console.warn('[Tunes] Spotify activation was unavailable.');
  }
}

export const SPOTIFY_UNAVAILABLE = 'Spotify is temporarily unavailable. Try again in a moment.';

export function spotifyResponseMessage(status: number): string {
  if (status >= 500 && status < 600) return SPOTIFY_UNAVAILABLE;
  switch (status) {
    case 401: return 'Spotify sign-in expired. Please sign in again.';
    case 403: return 'Spotify denied playback. Check Premium and access to this Spotify app.';
    case 404: return 'Spotify lost this speaker. Open Spotify, play and pause a song, then choose the speaker again.';
    case 429: return 'Spotify is busy. Wait a minute before trying again.';
    default: return 'Spotify could not complete the request. Please try again.';
  }
}

export function matchesTrack(track: Spotify.Track, id: string): boolean {
  return track.id === id || track.uri === 'spotify:track:' + id
    || track.linked_from?.id === id || track.linked_from?.uri === 'spotify:track:' + id;
}

// iOS can accept a transfer yet leave the local element paused. Calling
// getCurrentState() first would move resume() outside the trusted tap.
export function resumeLoadedTrack(id: string): Promise<void> | null {
  if (!player || !pausedTrack || !matchesTrack(pausedTrack, id)) return null;
  return player.resume();
}

export class SpotifyPlaybackError extends Error {
  readonly status?: number | 'muted';
  constructor(message: string, status?: number | 'muted') {
    super(message);
    this.status = status;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Play a track via the Spotify Web API.
 * Waits for device to be confirmed before calling the API.
 */
export async function playTrack(
  trackId: string,
  accessToken: string,
  isCurrent: () => boolean = () => true,
  outputId?: string,
): Promise<boolean> {
  if (!outputId && !deviceId) {
    console.error('[Tunes] playTrack: no deviceId');
    return false;
  }

  // If device isn't confirmed yet, wait briefly
  if (!outputId && !deviceConfirmed) {
    console.log('[Tunes] Waiting for device confirmation...');
    await sleep(3000);
  }

  const doPlay = () => {
    const id = outputId ?? deviceId;
    if (!id) return Promise.resolve(new Response(null, { status: 404 }));

    return fetch(
      `https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        signal: AbortSignal.timeout(8000),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          uris: [`spotify:track:${trackId}`],
          position_ms: 0,
        }),
      },
    );
  };

  // Try up to 3 times with delays
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) {
      console.log(`[Tunes] playTrack retry ${attempt}, waiting ${attempt * 2000}ms...`);
      await sleep(attempt * 2000);
    }

    if (!isCurrent()) return false;
    const res = await doPlay();

    if (res.ok || res.status === 204) {
      console.log('[Tunes] playTrack success');
      return true;
    }

    if (res.status === 401) {
      console.warn('[Tunes] playTrack: token expired (401)');
      return false;
    }

    if (res.status === 403 || res.status === 429 || (outputId && res.status === 404) || attempt === 2) {
      throw new SpotifyPlaybackError(spotifyResponseMessage(res.status), res.status);
    }
  }

  return false;
}

export async function pause(): Promise<void> {
  if (player) {
    await player.pause().catch((err) => {
      console.warn('[Tunes] pause failed:', err);
    });
  }
}

export async function getCurrentState(): Promise<Spotify.PlaybackState | null> {
  if (!player) return null;
  const source = player;
  const state = await source.getCurrentState();
  if (player !== source) return null;
  if (state?.paused) pausedTrack = state.track_window?.current_track ?? null;
  return state;
}

export async function setPlayerVolume(vol: number): Promise<void> {
  if (player) {
    await player.setVolume(vol).catch((err) => {
      console.warn('[Tunes] setVolume failed:', err);
    });
  }
}

export function disconnect(): void {
  // Invalidate an in-flight SDK load even if a player hasn't been built yet.
  deviceGeneration++;
  if (player) {
    const old = player;
    player = null;
    for (const event of ['ready', 'not_ready', 'authentication_error', 'initialization_error',
      'account_error', 'playback_error', 'autoplay_failed', 'player_state_changed']) old.removeListener(event);
    old.disconnect();
    connectionAttempt = null;
    deviceId = null;
    sdkDeviceId = null;
    deviceConfirmed = false;
    pausedTrack = null;
  }
}

export function getDeviceId(): string | null {
  return deviceId;
}

export function isDeviceConfirmed(): boolean {
  return deviceConfirmed;
}

export function isInitialized(): boolean {
  return player !== null && deviceId !== null;
}
