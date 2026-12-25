import { useState } from 'react';
import { openSpotifyLogin } from '../services/spotify';
import { SPOTIFY_UNAVAILABLE } from '../services/spotifyPlayer';
import { getSession, getSessionPlaybackIntent } from '../services/socket';
import { useGameStore } from '../store';

/** Rebuild the player in a fresh tab session while retaining the host seat. */
export function SpotifyReconnect() {
  const unavailable = useGameStore(s => s.spotifyError === SPOTIFY_UNAVAILABLE);
  const hasSpeaker = useGameStore(s => s.spotifyReady || !!s.spotifyOutput);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reconnect = async () => {
    const { roomCode, myId } = useGameStore.getState();
    setBusy(true);
    setError('');
    try {
      const { refreshToken } = await openSpotifyLogin();
      const session = getSession();
      if (session?.roomCode !== roomCode || session.playerId !== myId
        || useGameStore.getState().hostId !== myId || getSessionPlaybackIntent() !== 'spotify') return;
      localStorage.setItem('spotify_refresh_token', refreshToken);
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Spotify sign-in failed.');
    } finally {
      setBusy(false);
    }
  };
  if (unavailable && hasSpeaker) return null;
  return (
    <div className="text-xs text-center text-neon-cyan">
      <button className="underline px-2 py-2" disabled={busy} onClick={() => window.location.reload()}>
        {unavailable ? 'Retry connection' : 'Reconnect player'}
      </button>
      {!unavailable && <button className="underline px-2 py-2" disabled={busy} onClick={reconnect}>
        {busy ? 'Signing in…' : 'Sign in again'}
      </button>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
