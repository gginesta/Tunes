import {
  getCurrentState, getDeviceId, matchesTrack, pause, playTrack, resumeLoadedTrack,
  SpotifyPlaybackError, spotifyResponseMessage,
} from './spotifyPlayer';
import { getSpotifyToken } from './spotifySession';
import { getSocket } from './socket';

export interface Output { id: string; name: string }
interface Device extends Output { is_restricted?: boolean; volume_percent?: number | null }
interface RemoteState {
  device?: Device; item?: Spotify.Track; is_playing?: boolean; progress_ms?: number;
}

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

async function spotifyRead<T>(path: string): Promise<T | null> {
  for (const refresh of [false, true]) {
    const token = await getSpotifyToken(refresh);
    const response = await fetch('https://api.spotify.com/v1/me/player' + path, {
      headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', signal: AbortSignal.timeout(5000),
    });
    if (response.status === 401 && !refresh) continue;
    if (!response.ok) throw new SpotifyPlaybackError(spotifyResponseMessage(response.status), response.status);
    if (response.status === 204) return null;
    return response.json();
  }
  return null;
}

export async function listOutputs(): Promise<Output[]> {
  const result = await spotifyRead<{ devices: Device[] }>('/devices');
  return (result?.devices ?? []).filter(d => d.id && !d.is_restricted
    && d.id !== getDeviceId() && !d.name.startsWith('Tunes Game '))
    .map(({ id, name }) => ({ id, name }));
}

async function sampleBrowser(trackId: string) {
  const state = await Promise.race([getCurrentState().catch(() => null), delay(700).then(() => null)]);
  const track = state?.track_window?.current_track;
  if (!state || !track || !matchesTrack(track, trackId)) return null;
  if (state.paused) return 'paused';
  return state.loading ? null : state.position;
}

async function sampleOutput(trackId: string, output: Output) {
  const state = await spotifyRead<RemoteState>('');
  if (state?.device?.id !== output.id || !state.item || !matchesTrack(state.item, trackId)) return null;
  if (state.device.volume_percent === 0) {
    throw new SpotifyPlaybackError('The selected Spotify speaker is muted. Turn up its volume and try again.', 'muted');
  }
  return state.is_playing ? state.progress_ms ?? null : 'paused';
}

// A successful PUT and a paused=false event both precede audio on some
// phones. Wait for two positions on this exact track, device and attempt.
async function waitForProgress(trackId: string, output: Output | null, current: () => boolean, timeout: number) {
  const deadline = Date.now() + timeout;
  let last: number | undefined;
  do {
    if (!current()) return false;
    const sample = output ? await sampleOutput(trackId, output) : await sampleBrowser(trackId);
    if (!current()) return false;
    if (typeof sample === 'number') {
      if (last !== undefined && sample > last + 80) return true;
      last = sample;
    } else {
      last = undefined;
    }
    if (sample === 'paused' && !output && deadline - Date.now() < timeout - 650) break;
    await delay(output ? 750 : 280);
  } while (Date.now() < deadline);
  return false;
}

export async function playAndCheck(
  trackId: string, output: Output | null, canResume: boolean, current: () => boolean,
): Promise<boolean> {
  const speaker = output ? 'connect' : 'browser';
  try {
    const moving = await startAndObserve(trackId, output, canResume, current);
    if (current()) getSocket().volatile.emit('sound-check', { speaker, result: moving ? 'progress' : 'stalled' });
    return moving;
  } catch (error) {
    const status = error instanceof SpotifyPlaybackError ? error.status : 0;
    const result = status === 401 ? 'expired' : status === 403 ? 'denied' : status === 404 ? 'offline'
      : status === 429 ? 'limited' : status === 'muted' ? 'muted'
      : typeof status === 'number' && status >= 500 && status < 600 ? 'unavailable' : 'error';
    if (current()) getSocket().volatile.emit('sound-check', { speaker, result });
    throw error;
  }
}

async function startAndObserve(
  trackId: string, output: Output | null, canResume: boolean, current: () => boolean,
): Promise<boolean> {
  // No await before resume. iOS requires it directly inside the tap.
  if (!output && canResume && current()) {
    const resumed = resumeLoadedTrack(trackId);
    if (resumed) {
      void resumed.catch(() => {});
      if (await waitForProgress(trackId, null, current, 2500)) return true;
    }
  }
  if (!current()) return false;
  const token = await getSpotifyToken();
  let sent = await playTrack(trackId, token, current, output?.id);
  if (!sent && current()) {
    const fresh = await getSpotifyToken(true);
    sent = await playTrack(trackId, fresh, current, output?.id);
  }
  if (!current()) return false;
  if (!sent) throw new SpotifyPlaybackError('Could not reach Spotify. Sign in again or choose another speaker.');
  return waitForProgress(trackId, output, current, 6200);
}

// Never use the unspecified account-wide pause target. Only stop the
// selected speaker if it is still playing the track Tunes requested.
export async function pauseOutput(output: Output | null, trackId?: string | null): Promise<void> {
  if (!output) return pause();
  if (!trackId) return;
  const state = await spotifyRead<RemoteState>('');
  if (state?.device?.id !== output.id || !state.is_playing || !state.item || !matchesTrack(state.item, trackId)) return;
  const token = await getSpotifyToken();
  const result = await fetch('https://api.spotify.com/v1/me/player/pause?device_id=' + encodeURIComponent(output.id), {
    method: 'PUT', headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(5000),
  });
  if (!result.ok) throw new SpotifyPlaybackError(spotifyResponseMessage(result.status));
}

export function describePlaybackError(error: unknown): string {
  return error instanceof SpotifyPlaybackError ? error.message : 'Could not reach Spotify. Check your connection and retry.';
}
