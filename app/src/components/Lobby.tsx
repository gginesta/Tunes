import { PartyRecord } from './PartyArt';
import { useState, useCallback, useEffect } from 'react';
import { Users, Crown, Settings, LogOut, Play, Music, ListMusic, Link, Share2, ChevronDown, Globe, CheckCircle, XCircle, ArrowDownToLine } from 'lucide-react';
import { motion } from 'motion/react';
import { getSocket, clearSession, getSessionPlaybackIntent } from '../services/socket';
import { useGameStore } from '../store';
import { SpotifyReconnect } from './SpotifyReconnect';
import { SpotifySound } from './SpotifySound';
import { activateElement, preUnlockAudio } from '../services/spotifyPlayer';
import {
  restoreSavedSpotifyAccessToken,
  restoreSpotifyForCurrentHost,
} from '../services/spotifySession';
import type { GameMode, SongPack, SongGenre, SongRegion } from '@tunes/shared';
import { MIN_CARDS_TO_WIN, MAX_CARDS_TO_WIN, MIN_PLAYERS } from '@tunes/shared';

const AVAILABLE_DECADES = [
  { value: 1950, label: '50s' },
  { value: 1960, label: '60s' },
  { value: 1970, label: '70s' },
  { value: 1980, label: '80s' },
  { value: 1990, label: '90s' },
  { value: 2000, label: '00s' },
  { value: 2010, label: '10s' },
  { value: 2020, label: '20s' },
];

const AVAILABLE_GENRES: { value: SongGenre; label: string }[] = [
  { value: 'rock', label: 'Rock' },
  { value: 'pop', label: 'Pop' },
  { value: 'hip-hop', label: 'Hip-Hop' },
  { value: 'r-and-b', label: 'R&B' },
  { value: 'country', label: 'Country' },
  { value: 'electronic', label: 'Electronic' },
  { value: 'jazz', label: 'Jazz' },
  { value: 'latin', label: 'Latin' },
];

const AVAILABLE_REGIONS: { value: SongRegion; label: string }[] = [
  { value: 'uk', label: 'UK' },
  { value: 'latin', label: 'Latin' },
  { value: 'kpop', label: 'K-Pop' },
  { value: 'bollywood', label: 'Bollywood' },
];

/** Curated Spotify playlists for genre packs */
const GENRE_PACKS = [
  { label: 'Summer Hits', icon: '\u2600', playlistId: '37i9dQZF1DXdwTUxmGKrdN', dec: 'dec-1970s' },
  { label: 'Movie Soundtracks', icon: '\uD83C\uDFAC', playlistId: '37i9dQZF1DX4dyzvuaRJ0n', dec: 'dec-1960s' },
  { label: 'Rock Classics', icon: '\uD83E\uDD18', playlistId: '37i9dQZF1DWXRqgorJj26U', dec: 'dec-1950s' },
  { label: 'Hip-Hop', icon: '\uD83C\uDFA4', playlistId: '37i9dQZF1DX48TTZL62Yht', dec: 'dec-1940s' },
  { label: 'Latin Hits', icon: '\uD83D\uDD25', playlistId: '37i9dQZF1DX10zKzsJ2jva', dec: 'dec-1980s' },
  { label: '90s Throwback', icon: '\uD83D\uDCFC', playlistId: '37i9dQZF1DXbTxRt5MxAvz', dec: 'dec-2000s' },
  { label: 'Indie Hits', icon: '\uD83C\uDF3B', playlistId: '37i9dQZF1DX2Nc3B70tvx0', dec: 'dec-2020s' },
  { label: 'All-Time Greatest', icon: '\uD83C\uDFC6', playlistId: '37i9dQZF1DXcBWIGoYBM5M', dec: 'dec-1930s' },
];

export function Lobby() {
  const players = useGameStore((s) => s.players);
  const myId = useGameStore((s) => s.myId);
  const roomCode = useGameStore((s) => s.roomCode);
  const hostId = useGameStore((s) => s.hostId);
  const settings = useGameStore((s) => s.settings);
  const error = useGameStore((s) => s.error);
  const reset = useGameStore((s) => s.reset);
  const spotifyToken = useGameStore((s) => s.spotifyToken);

  const isHost = hostId === myId;
  const hasSpotify = !!spotifyToken || (isHost && getSessionPlaybackIntent() === 'spotify');
  const spotifyReady = useGameStore((s) => s.spotifyReady || !!s.spotifyOutput);
  const output = useGameStore((s) => s.spotifyOutput);
  const testingSound = useGameStore((s) => s.testingSound);
  const soundTestResult = useGameStore((s) => s.soundTestResult);
  const soundTestFailed = soundTestResult === 'failed';
  const previewAvailable = useGameStore((s) => s.previewSongsAvailable);
  const muted = useGameStore((s) => s.volume === 0);
  const spotifyError = useGameStore((s) => s.spotifyError);
  const waitingForSpotify = isHost && hasSpotify && (!spotifyToken || !spotifyReady);
  useEffect(() => {
    if (!waitingForSpotify || spotifyError) return;
    const timeout = setTimeout(() => {
      useGameStore.setState({ spotifyError: 'Spotify is taking too long to connect. Try reconnecting the player.' });
    }, 16000);
    return () => clearTimeout(timeout);
  }, [waitingForSpotify, spotifyError]);
  const playerList = Object.values(players);
  const socket = getSocket();

  const [playlistInput, setPlaylistInput] = useState(settings.playlistUrl || '');
  const [playlistImported, setPlaylistImported] = useState(!!settings.playlistUrl);
  const [shareMessage, setShareMessage] = useState('');
  const [starting, setStarting] = useState(false);

  // Reset starting state when an error arrives from the server
  useEffect(() => {
    if (error) setStarting(false);
  }, [error]);

  // Zustand is intentionally ephemeral, while the refresh credential survives
  // a tab reload. Restore it when an authenticated player regains host status.
  useEffect(() => {
    if (!isHost || spotifyToken) return;
    void restoreSpotifyForCurrentHost(roomCode, myId, hostId).catch(() => {});
  }, [hostId, isHost, myId, roomCode, spotifyToken]);

  /** Check if a string looks like a valid Spotify playlist URL/URI */
  const isValidPlaylistUrl = useCallback((url: string): boolean => {
    if (!url.trim()) return false;
    return /open\.spotify\.com\/playlist\/[a-zA-Z0-9]+/.test(url)
      || /spotify:playlist:[a-zA-Z0-9]+/.test(url);
  }, []);

  const handleCopyInviteLink = async () => {
    const link = `${window.location.origin}/join/${roomCode}`;
    setShareMessage('');
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Join my Tunes game!', text: `Room code ${roomCode}`, url: link });
        return;
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(link);
      setShareMessage('Invite link copied');
    } catch {
      setShareMessage(`Share this link · ${link}`);
    }
  };

  const handleLeave = () => {
    socket.emit('leave-room');
    clearSession();
    reset();
  };

  const handleStart = async () => {
    // Pre-unlock audio synchronously from the click gesture BEFORE any async work
    if (waitingForSpotify || testingSound || (hasSpotify && soundTestFailed) || starting) return;
    if (!hasSpotify) preUnlockAudio();
    else if (!output) activateElement();
    setStarting(true);
    useGameStore.getState().setError(null);

    // Refresh Spotify token before starting to handle expiry
    const playbackIntent = getSessionPlaybackIntent();
    let playbackToken = playbackIntent === 'spotify' ? spotifyToken || undefined : undefined;
    const savedRefresh = localStorage.getItem('spotify_refresh_token');
    if (savedRefresh && playbackIntent === 'spotify') {
      try {
        playbackToken = await restoreSavedSpotifyAccessToken(savedRefresh, roomCode, myId);
      } catch {
        // Token refresh failed — try with the existing token
      }
    }

    const currentState = useGameStore.getState();
    if (currentState.roomCode !== roomCode || currentState.myId !== myId) return;
    if (hasSpotify && (getSessionPlaybackIntent() !== 'spotify' || !playbackToken || (!currentState.spotifyReady && !currentState.spotifyOutput))) {
      setStarting(false);
      currentState.setError('Reconnect Spotify before starting.');
      return;
    }

    socket.emit('start-game', playbackToken ? { spotifyAccessToken: playbackToken, waitForPlayback: true } : undefined);
    // If the server never responds, don't just silently re-enable the
    // button — tell the host what happened.
    setTimeout(() => {
      setStarting(false);
      const state = useGameStore.getState();
      if (state.screen === 'lobby' && state.phase === 'lobby' && !state.error) {
        state.setError('The server is not responding — please try starting again.');
      }
    }, 45000);
  };

  const handleUpdateMode = (mode: GameMode) => {
    socket.emit('update-settings', { mode });
  };

  const handleUpdateCards = (cardsToWin: number) => {
    socket.emit('update-settings', { cardsToWin });
  };

  const handleSetSongPack = (songPack: SongPack) => {
    socket.emit('update-settings', { songPack, decades: undefined, genres: undefined, playlistUrl: undefined });
  };

  const handleToggleDecade = (decade: number) => {
    const current = settings.decades || [];
    const next = current.includes(decade)
      ? current.filter((d) => d !== decade)
      : [...current, decade];
    const pack = settings.songPack === 'genre-decade' ? 'genre-decade' : 'decades';
    socket.emit('update-settings', { songPack: pack, decades: next });
  };

  const handleToggleGenre = (genre: SongGenre) => {
    const current = settings.genres || [];
    const next = current.includes(genre)
      ? current.filter((g) => g !== genre)
      : [...current, genre];
    socket.emit('update-settings', { genres: next });
  };

  const handleToggleRegion = (region: SongRegion) => {
    const current = settings.regions || [];
    const next = current.includes(region)
      ? current.filter((r) => r !== region)
      : [...current, region];
    socket.emit('update-settings', { regions: next });
  };

  const handleSelectGenrePack = (playlistId: string) => {
    const url = `https://open.spotify.com/playlist/${playlistId}`;
    setPlaylistInput(url);
    setPlaylistImported(true);
    socket.emit('update-settings', { songPack: 'playlist', playlistUrl: url });
  };

  const handlePlaylistUrlChange = (url: string) => {
    setPlaylistInput(url);
    setPlaylistImported(false);
  };

  const handleImportPlaylist = () => {
    if (!isValidPlaylistUrl(playlistInput)) return;
    setPlaylistImported(true);
    socket.emit('update-settings', { songPack: 'playlist', playlistUrl: playlistInput });
  };

  const modes: { value: GameMode; label: string; desc: string }[] = [
    { value: 'original', label: 'Original', desc: 'Place correctly to keep the card' },
    { value: 'pro', label: 'Pro', desc: 'Place it and name the title and artist' },
    { value: 'expert', label: 'Expert', desc: 'Place it and guess title, artist and year' },
    { value: 'coop', label: 'Co-op', desc: 'Shared timeline, work together' },
  ];

  const mode = modes.find(m => m.value === settings.mode)!;
  const decades = [...(settings.decades ?? [])].sort().map(d => `${d}s`).join(', ');
  const genres = AVAILABLE_GENRES.filter(g => settings.genres?.includes(g.value)).map(g => g.label).join(', ');
  const regions = AVAILABLE_REGIONS.filter(r => settings.regions?.includes(r.value)).map(r => r.label).join(', ');
  const songs = {
    standard: 'Standard mix',
    decades: decades || 'Choose decades',
    genre: genres || 'Choose genres',
    'genre-decade': [genres || 'Choose genres', decades || 'Choose decades'].join(' · '),
    playlist: 'Spotify playlist',
  };
  const songPackLabel = [songs[settings.songPack], settings.songPack !== 'playlist' && regions].filter(Boolean).join(' · ');
  const needsGenreSelection = hasSpotify && (settings.songPack === 'genre' || settings.songPack === 'genre-decade');
  const needsDecadeSelection = hasSpotify && (settings.songPack === 'decades' || settings.songPack === 'genre-decade');
  const startHint = testingSound ? 'Finish the sound test to start.'
    : hasSpotify && !output && muted ? 'Unmute Tunes to start.'
    : waitingForSpotify ? 'Waiting for your Spotify player…'
    : hasSpotify && soundTestFailed ? (previewAvailable ? 'Retry the sound test or switch to clips.' : 'Retry the sound test before starting.')
    : playerList.length < MIN_PLAYERS ? 'Share the room code with a friend to start.'
    : needsDecadeSelection && !settings.decades?.length ? 'Choose at least one decade in Music.'
    : needsGenreSelection && !settings.genres?.length ? 'Choose at least one genre in Music.'
    : hasSpotify && settings.songPack === 'playlist' && (!settings.playlistUrl || !playlistImported)
      ? 'Import a Spotify playlist in Music.' : '';

  return (
    <main className="green-room">
      <div className="room-band"><PartyRecord /><strong>Tunes</strong></div>
      <header className="room-ticket">
        <button onClick={handleLeave} aria-label="Leave" className="btn-icon"><LogOut size={19} /></button>
        <div>
          <p>Room code</p>
          <h2>{roomCode}</h2>
        </div>
        <button onClick={handleCopyInviteLink} className="btn btn-ghost"><Share2 size={16} />Invite</button>
      </header>
      {shareMessage && <p role="status" className="text-sm text-neon-cyan text-center select-text break-all">{shareMessage}</p>}

      {isHost && hasSpotify && (
        <div role="status" className="panel p-3 text-center text-sm room-audio">
          <p className={spotifyError || (soundTestFailed && !testingSound) ? 'text-red-300' : 'text-neon-cyan'}>
            {spotifyError || (waitingForSpotify ? 'Connecting to Spotify on this device…'
              : soundTestFailed && !testingSound ? 'Sound check failed'
              : output ? 'Using Spotify on ' + output.name : 'Spotify connected to this browser')}
          </p>
          {spotifyError && <SpotifyReconnect />}
          {spotifyToken && !starting && <SpotifySound lobby />}
          {/* Even a moving Spotify timer cannot tell us whether the host heard sound. */}
          {previewAvailable && !testingSound && !starting && (soundTestResult || spotifyError) && (
            <button type="button" className="btn btn-ghost mt-2 w-full flex-col"
              onClick={() => socket.emit('switch-to-previews', { code: roomCode })}>
              <span>Switch to 30-second clips</span>
              <span className="text-xs font-medium">Same room · Standard mix · No Spotify</span>
            </button>
          )}
        </div>
      )}

      {error && !isHost && (
        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="text-red-400 text-sm text-center bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-2 mb-4"
        >
          {error}
        </motion.p>
      )}

      <div className="room-content">
        {/* Player list */}
        <div className="panel roster">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-[10px] uppercase tracking-[0.3em] font-bold text-white/50 flex items-center gap-2">
              <Users className="w-4 h-4 text-neon-pink" />
              PLAYERS · {playerList.length}/12
            </h3>
          </div>

          <div className="space-y-2">
            {playerList.map((player) => (
              <motion.div
                key={player.id}
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                className="flex items-center justify-between roster-row"
              >
                <div className="flex items-center gap-3">
                  <div className="avatar">
                    {player.name.charAt(0).toUpperCase()}
                  </div>
                  <span className="font-medium text-base break-all">{player.name}</span>
                  {player.id === myId && (
                    <span className="chip chip-mode-cyan text-[9px]">YOU</span>
                  )}
                  {!player.connected && (
                    <span className="text-[9px] bg-red-500/20 border border-red-500/30 px-2 py-0.5 rounded-full text-red-400 font-bold uppercase tracking-wider">
                      Offline
                    </span>
                  )}
                </div>
                {player.isHost && <Crown aria-label="Host" className="shrink-0 w-5 h-5 text-neon-amber" />}
              </motion.div>
            ))}
          </div>
        </div>

        {isHost && (
          <details className="panel setup">
            <summary>
              <Settings size={20} />
              <span><strong>Game settings</strong>{mode.label} · {settings.cardsToWin} cards to win</span>
              <ChevronDown size={18} />
            </summary>
            <div className="space-y-4">
              <div>
                <label className="text-xs text-white/60 font-bold uppercase tracking-wider mb-2 block">
                  Game Mode
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {modes.map(({ value, label, desc }) => (
                    <button
                      key={value}
                      aria-pressed={settings.mode === value}
                      onClick={() => handleUpdateMode(value)}
                      className={`py-3 px-3 rounded-xl text-left transition-all ${
                        settings.mode === value
                          ? 'bg-neon-pink text-[#0a0318] glow-pink'
                          : 'bg-black/30 text-white/75 hover:bg-black/50 border border-white/[0.06]'
                      }`}
                    >
                      <span className="text-sm font-bold block">{label}</span>
                      <span className={`text-xs block mt-0.5 ${
                        settings.mode === value ? 'text-black/85' : 'text-white/75'
                      }`}>{desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex justify-between mb-2">
                  <label className="text-xs text-white/60 font-bold uppercase tracking-wider">
                    Cards to Win
                  </label>
                  <span className="text-neon-amber font-display text-2xl tabular-nums">
                    {settings.cardsToWin}
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Cards to win"
                  min={MIN_CARDS_TO_WIN}
                  max={MAX_CARDS_TO_WIN}
                  value={settings.cardsToWin}
                  onChange={(e) => handleUpdateCards(parseInt(e.target.value))}
                  className="w-full accent-[#1DB954]"
                />
              </div>
            </div>
          </details>
        )}

        {isHost && hasSpotify && (
          <details className="panel setup">
            <summary>
              <Music size={20} />
              <span><strong>Music</strong>{songPackLabel}</span>
              <ChevronDown size={18} />
            </summary>
            {/* Pack type selector */}
            <div className="grid grid-cols-3 gap-2">
              <button
                aria-pressed={settings.songPack === 'standard'}
                onClick={() => handleSetSongPack('standard')}
                className={`py-3 px-2 rounded-xl text-center transition-all ${
                  settings.songPack === 'standard'
                    ? 'bg-neon-pink text-[#0a0318] glow-pink'
                    : 'bg-black/30 text-white/75 hover:bg-black/50 border border-white/[0.06]'
                }`}
              >
                <ListMusic className={`w-5 h-5 mx-auto mb-1 ${settings.songPack === 'standard' ? 'text-[#0a0318]' : 'text-white/70'}`} />
                <span className="text-xs font-bold block">Standard</span>
              </button>
              <button
                aria-pressed={settings.songPack === 'decades'}
                onClick={() => handleSetSongPack('decades')}
                className={`py-3 px-2 rounded-xl text-center transition-all ${
                  settings.songPack === 'decades'
                    ? 'bg-neon-pink text-[#0a0318] glow-pink'
                    : 'bg-black/30 text-white/75 hover:bg-black/50 border border-white/[0.06]'
                }`}
              >
                <span className={`text-lg block ${settings.songPack === 'decades' ? 'text-[#0a0318]' : 'text-white/70'}`}>#</span>
                <span className="text-xs font-bold block">Decades</span>
              </button>
              <button
                aria-pressed={settings.songPack === 'genre'}
                onClick={() => handleSetSongPack('genre')}
                className={`py-3 px-2 rounded-xl text-center transition-all ${
                  settings.songPack === 'genre'
                    ? 'bg-neon-pink text-[#0a0318] glow-pink'
                    : 'bg-black/30 text-white/75 hover:bg-black/50 border border-white/[0.06]'
                }`}
              >
                <Music className={`w-5 h-5 mx-auto mb-1 ${settings.songPack === 'genre' ? 'text-[#0a0318]' : 'text-white/70'}`} />
                <span className="text-xs font-bold block">By Genre</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                aria-pressed={settings.songPack === 'genre-decade'}
                onClick={() => handleSetSongPack('genre-decade')}
                className={`py-3 px-2 rounded-xl text-center transition-all ${
                  settings.songPack === 'genre-decade'
                    ? 'bg-neon-pink text-[#0a0318] glow-pink'
                    : 'bg-black/30 text-white/75 hover:bg-black/50 border border-white/[0.06]'
                }`}
              >
                <span className={`text-xs font-bold block ${settings.songPack === 'genre-decade' ? 'text-[#0a0318]' : 'text-white/70'}`}>Genre + Decade</span>
              </button>
              <button
                aria-pressed={settings.songPack === 'playlist'}
                onClick={() => handleSetSongPack('playlist')}
                className={`py-3 px-2 rounded-xl text-center transition-all ${
                  settings.songPack === 'playlist'
                    ? 'bg-neon-pink text-[#0a0318] glow-pink'
                    : 'bg-black/30 text-white/75 hover:bg-black/50 border border-white/[0.06]'
                }`}
              >
                <Link className={`w-5 h-5 mx-auto mb-1 ${settings.songPack === 'playlist' ? 'text-[#0a0318]' : 'text-white/70'}`} />
                <span className="text-xs font-bold block">Playlist</span>
              </button>
            </div>

            {/* Genre chips */}
            {needsGenreSelection && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                className="space-y-2"
              >
                <label className="text-xs text-white/55 font-bold uppercase tracking-wider block">
                  Select genres (pick at least one)
                </label>
                <div className="flex flex-wrap gap-2">
                  {AVAILABLE_GENRES.map(({ value, label }) => {
                    const selected = (settings.genres || []).includes(value);
                    return (
                      <button
                        key={value}
                        aria-pressed={selected}
                        onClick={() => handleToggleGenre(value)}
                        className={`px-4 py-2 rounded-full text-sm font-bold transition-all ${
                          selected
                            ? 'bg-neon-pink text-[#0a0318] glow-pink'
                            : 'bg-black/30 text-white/75 hover:bg-black/50 border border-white/[0.06]'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </motion.div>
            )}

            {/* Decade chips */}
            {needsDecadeSelection && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                className="space-y-2"
              >
                <label className="text-xs text-white/55 font-bold uppercase tracking-wider block">
                  Select decades (pick at least one)
                </label>
                <div className="flex flex-wrap gap-2">
                  {AVAILABLE_DECADES.map(({ value, label }) => {
                    const selected = (settings.decades || []).includes(value);
                    return (
                      <button
                        key={value}
                        aria-pressed={selected}
                        onClick={() => handleToggleDecade(value)}
                        className={`px-4 py-2 rounded-full text-sm font-bold transition-all ${
                          selected
                            ? 'bg-neon-pink text-[#0a0318] glow-pink'
                            : 'bg-black/30 text-white/75 hover:bg-black/50 border border-white/[0.06]'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </motion.div>
            )}

            {/* Playlist input + genre presets */}
            {settings.songPack === 'playlist' && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                className="space-y-4"
              >
                {/* Genre presets as album-art-style cards */}
                <label className="text-xs text-white/55 font-bold uppercase tracking-wider block">
                  Quick Pick a Playlist
                </label>
                <div className="grid grid-cols-2 gap-3">
                  {GENRE_PACKS.map(({ label, icon, playlistId, dec }) => {
                    const isActive = playlistInput.includes(playlistId);
                    return (
                      <button
                        key={playlistId}
                        onClick={() => handleSelectGenrePack(playlistId)}
                        className={`relative overflow-hidden rounded-2xl p-4 text-left transition-all transform hover:scale-[1.02] active:scale-95 ${dec} ${
                          isActive
                            ? 'ring-2 ring-neon-pink ring-offset-2 ring-offset-[#0a0318] glow-pink'
                            : ''
                        }`}
                      >
                        <div className="absolute inset-0 bg-gradient-to-t from-black/40 via-black/10 to-transparent" />
                        <div className="relative z-10">
                          <span className="text-2xl block mb-1">{icon}</span>
                          <span className="text-sm font-bold text-white block leading-tight drop-shadow">{label}</span>
                        </div>
                        {isActive && (
                          <div className="absolute top-2 right-2 z-10">
                            <CheckCircle className="w-5 h-5 text-white drop-shadow" />
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="space-y-2">
                  <label className="text-xs text-white/55 font-bold uppercase tracking-wider block">
                    Or paste a Spotify playlist link
                  </label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <input
                        type="search"
                        placeholder="https://open.spotify.com/playlist/..."
                        value={playlistInput}
                        onChange={(e) => handlePlaylistUrlChange(e.target.value)}
                        onBlur={handleImportPlaylist}
                        onKeyDown={(e) => { if (e.key === 'Enter') handleImportPlaylist(); }}
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="off"
                        spellCheck={false}
                        className={`w-full bg-black/30 border rounded-xl px-4 py-3 pr-10 text-base text-white placeholder-white/30 focus:outline-none transition-all ${
                          playlistInput.trim() === ''
                            ? 'border-white/10'
                            : isValidPlaylistUrl(playlistInput)
                              ? 'border-green-500/50'
                              : 'border-red-500/50'
                        }`}
                      />
                      {playlistInput.trim() !== '' && (
                        <div className="absolute right-3 top-1/2 -translate-y-1/2">
                          {isValidPlaylistUrl(playlistInput) ? (
                            <CheckCircle className="w-4 h-4 text-green-500" />
                          ) : (
                            <XCircle className="w-4 h-4 text-red-500" />
                          )}
                        </div>
                      )}
                    </div>
                    <button
                      onClick={handleImportPlaylist}
                      disabled={!isValidPlaylistUrl(playlistInput)}
                      className="btn btn-primary whitespace-nowrap"
                    >
                      <ArrowDownToLine className="w-4 h-4" />
                      Import
                    </button>
                  </div>
                  {playlistImported && isValidPlaylistUrl(playlistInput) && (
                    <motion.p
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="text-xs text-green-400 flex items-center gap-1.5"
                    >
                      <CheckCircle className="w-3.5 h-3.5" />
                      Playlist loaded — ready to start
                    </motion.p>
                  )}
                  {playlistInput.trim() !== '' && !isValidPlaylistUrl(playlistInput) && (
                    <p className="text-xs text-red-400">
                      Enter a valid Spotify playlist URL (e.g. https://open.spotify.com/playlist/...)
                    </p>
                  )}
                </div>
              </motion.div>
            )}

            {settings.songPack === 'standard' && (
              <p className="text-xs text-white/40">
                A mix of familiar songs across the decades.
              </p>
            )}

            {settings.songPack !== 'playlist' && (
            <div className="space-y-2 pt-2 border-t border-white/10">
              <label className="text-xs text-white/55 font-bold uppercase tracking-wider flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5" />
                Regional packs (optional)
              </label>
              <div className="flex flex-wrap gap-2">
                {AVAILABLE_REGIONS.map(({ value, label }) => {
                  const selected = (settings.regions || []).includes(value);
                  return (
                    <button
                      key={value}
                      aria-pressed={selected}
                      onClick={() => handleToggleRegion(value)}
                      className={`px-4 py-2 rounded-full text-sm font-bold transition-all ${
                        selected
                          ? 'bg-neon-pink text-[#0a0318] glow-pink'
                          : 'bg-black/30 text-white/75 hover:bg-black/50 border border-white/[0.06]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <p className="text-[10px] text-white/40">
                Select regions to include songs from those regions. Leave empty to include all.
              </p>
            </div>
            )}
          </details>
        )}
        {isHost && !hasSpotify && <p className="text-center text-sm text-white/75">Standard mix · 30-second previews</p>}
        {!isHost && (
          <div className="guest-guide panel">
            <h3>{mode.label} · {settings.cardsToWin} cards to win</h3>
            <p>{mode.desc}. {songPackLabel}.</p>
            <p>Listen on the host’s speaker. On your turn, tap a + to place the song in year order.</p>
            <strong role="status">Waiting for {players[hostId]?.name ?? 'the host'} to start…</strong>
          </div>
        )}
      </div>
      {isHost && (
        <div className="start-bar">
          {error && <p role="alert" className="text-red-200">{error}</p>}
          {startHint && <p role="status">{startHint}</p>}
          <button aria-label={starting ? 'STARTING…' : 'START GAME'} onClick={handleStart} disabled={starting || !!startHint} className="btn btn-primary btn-lg w-full">
            <Play className="w-5 h-5 fill-current" />{starting ? 'Starting…' : 'Start game'}
          </button>
        </div>
      )}
    </main>
  );
}
