import { useState, useEffect, useRef } from 'react';
import { SkipForward, AlertTriangle, ShoppingCart, Star, Play, Clock } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { SpotifyReconnect } from './SpotifyReconnect';
import { SpotifySound } from './SpotifySound';
import { getSocket, getSessionPlaybackIntent } from '../services/socket';
import { useGameStore } from '../store';
import { useSpotifyPlayer } from '../hooks/useSpotifyPlayer';
import { useGameTimers } from '../hooks/useGameTimers';
import { useGameSounds } from '../hooks/useGameSounds';
import { preUnlockAudio } from '../services/spotifyPlayer';
import { SKIP_COST, BUY_CARD_COST, TURN_TIME_MS, CHALLENGE_WINDOW_MS } from '@tunes/shared';
import { SongHistory } from './SongHistory';
import { WaitingState } from './WaitingState';
import { ConfirmDialog, type Decision } from './game/StopConfirmDialog';
import { BuzzAlert } from './game/BuzzAlert';
import { AnchorCardsOverlay } from './game/AnchorCardsOverlay';
import { GameTopBar } from './game/GameTopBar';
import { DisconnectBanners } from './game/DisconnectBanners';
import { RevealOverlay } from './game/RevealOverlay';
import { VinylDeck } from './game/VinylDeck';
import { RevealActions } from './game/RevealActions';
import { NamingForm, validYear } from './game/NamingForm';
import { ChallengeBar } from './game/ChallengeBar';
import { TimelineStrip } from './game/TimelineStrip';

export function Game() {
  const myId = useGameStore((s) => s.myId);
  const hostId = useGameStore((s) => s.hostId);
  const players = useGameStore((s) => s.players);
  const currentTurnPlayerId = useGameStore((s) => s.currentTurnPlayerId);
  const phase = useGameStore((s) => s.phase);
  const lastReveal = useGameStore((s) => s.lastReveal);
  const settings = useGameStore((s) => s.settings);
  const isPlayingMusic = useGameStore((s) => s.isPlaying);
  const currentCardId = useGameStore((s) => s.currentSong?.id);
  const autoplayBlocked = useGameStore((s) => s.autoplayBlocked);
  const spotifyError = useGameStore((s) => s.spotifyError);
  const hasSpotify = useGameStore((s) => !!s.spotifyToken);
  const notice = useGameStore((s) => s.notice);
  const isHost = myId === hostId;
  const reconnecting = useGameStore((s) => s.reconnecting);
  const hostRecovery = useGameStore((s) => s.hostRecovery);
  const waitingForMusic = useGameStore((s) => s.phase === 'playing' && !!s.currentSong && !s.turnDeadline);
  const hasCurrentMusic = useGameStore((s) => !!(s.currentTrackId || s.currentPreviewUrl));

  const [decision, setDecision] = useState<Decision | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const [guessTitle, setGuessTitle] = useState('');
  const [guessArtist, setGuessArtist] = useState('');
  const [guessYear, setGuessYear] = useState('');
  const [selectedPosition, setSelectedPosition] = useState<number | null>(null);
  const deckSize = useGameStore(s => s.deckSize);
  const timelineSize = useGameStore(s => s.settings.mode === 'coop' ? s.sharedTimeline.length : s.players[s.myId]?.timeline.length);
  const songNameResult = useGameStore((s) => s.songNameResult);

  // Timeline toggle: view own vs active player's timeline
  const [viewingOwnTimeline, setViewingOwnTimeline] = useState(false);
  useEffect(() => {
    setViewingOwnTimeline(false);
    setDecision(null);
    setSelectedPosition(null);
  }, [phase, currentCardId, timelineSize, currentTurnPlayerId]);

  // Countdown timers (challenge / turn / disconnect)
  const { countdown, turnCountdown, disconnectCountdowns } = useGameTimers();

  // Sound effects + volume mute toggle
  const { volume, handleToggleMute, VolumeIcon } = useGameSounds(countdown);

  const { isHost: isSpotifyHost, togglePlayback } = useSpotifyPlayer();

  // Track whether music has actually started playing for the host.
  // Show a big play button until it does.
  const [musicStarted, setMusicStarted] = useState(false);
  useEffect(() => {
    if (isPlayingMusic) setMusicStarted(true);
  }, [isPlayingMusic]);
  // Reset when track changes (new turn)
  const prevTrackRef = useRef(currentCardId);
  useEffect(() => {
    if (currentCardId !== prevTrackRef.current) {
      prevTrackRef.current = currentCardId;
      setMusicStarted(false);
    }
  }, [currentCardId]);

  // Clear guess inputs when turn changes
  useEffect(() => {
    setGuessTitle('');
    setGuessArtist('');
    setGuessYear('');
  }, [currentTurnPlayerId, currentCardId]);

  const needsPlayButton = isHost && !reconnecting && !isPlayingMusic && hasCurrentMusic
    && ((phase === 'playing' && (!musicStarted || autoplayBlocked)) || (!!hostRecovery && (phase === 'playing' || phase === 'challenge')));

  const handlePlayTap = () => {
    if (!hasSpotify) preUnlockAudio();
    togglePlayback();
  };
  const socket = getSocket();
  const isMyTurn = currentTurnPlayerId === myId;
  const me = players[myId];
  const activePlayer = currentTurnPlayerId ? players[currentTurnPlayerId] : null;
  const mode = settings.mode;
  const isCoop = mode === 'coop';

  const [challengePosition, setChallengePosition] = useState<number | null>(null);

  // Reset challenge position when phase changes
  useEffect(() => {
    if (phase !== 'challenge') setChallengePosition(null);
  }, [phase]);

  if (!me || !activePlayer) return null;

  const locked = !!(reconnecting || hostRecovery || waitingForMusic || !currentCardId);
  const needsGuess = (mode === 'pro' || mode === 'expert') && songNameResult?.playerId !== myId;
  const seconds = phase === 'challenge' ? countdown : turnCountdown;
  const duration = phase === 'challenge' ? CHALLENGE_WINDOW_MS : TURN_TIME_MS;

  const handlePlaceCard = () => {
    if (selectedPosition === null) return;
    socket.emit('place-card', { position: selectedPosition });
    setSelectedPosition(null);
  };

  const handleChallenge = () => {
    if (challengePosition === null) return;
    socket.emit('challenge', { position: challengePosition });
  };

  const handleNameSong = () => {
    if (!guessTitle.trim()) return;
    // Pro/Expert require both title and artist; Original/Coop allow title-only
    const needsArtist = mode === 'pro' || mode === 'expert';
    if (needsArtist && !guessArtist.trim()) return;
    const guess: { title: string; artist: string; year?: number } = {
      title: guessTitle.trim(),
      artist: guessArtist.trim() || '',
    };
    if (mode === 'expert') {
      if (!validYear(guessYear)) return;
      guess.year = Number(guessYear);
    }
    socket.emit('name-song', guess);
  };

  const handleDecision = () => {
    if (decision === 'stop') socket.emit('restart-game');
    if (decision === 'buy') socket.emit('buy-card');
    if (decision === 'skip') socket.emit('skip-song');
    setDecision(null);
  };

  const revealedSong = lastReveal?.song;
  const isRevealed = phase === 'reveal' && revealedSong;

  return (
    <div className="play-room">
      {decision && (decision === 'stop' || !locked) && (
        <ConfirmDialog decision={decision} onCancel={() => setDecision(null)} onConfirm={handleDecision} />
      )}

      {/* Buzz flash overlay — shown to the active player when someone buzzes */}
      <BuzzAlert />

      {/* Anchor card dealing animation */}
      <AnchorCardsOverlay />

      {/* Top Bar — Row 1: Turn info + controls, Row 2: Player scores */}
      <GameTopBar
        volume={volume}
        VolumeIcon={VolumeIcon}
        onToggleMute={handleToggleMute}
        onShowHistory={() => setShowHistory(true)}
        onStopGame={() => setDecision('stop')}
      />

      {(reconnecting || (hostRecovery && !isHost)) && (
        <div role="status" className="bg-black/40 border-b border-neon-pink/30 px-4 py-2 text-center text-sm">
          {reconnecting ? 'Reconnecting to your game…' : 'Game paused while the host reconnects.'}
        </div>
      )}

      {!isHost && waitingForMusic && !reconnecting && !hostRecovery && (
        <div role="status" className="text-center py-2 text-sm text-neon-cyan">Waiting for the host’s music…</div>
      )}

      {/* Big play button — shown when music hasn't started yet */}
      {needsPlayButton && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="bg-black/40 border-b border-neon-pink/30 px-3 py-2"
        >
          <button
            onClick={handlePlayTap}
            className="btn btn-primary btn-lg w-full"
            aria-label={hostRecovery ? 'TAP TO RESUME MUSIC' : 'TAP TO PLAY MUSIC'}
          >
            <Play className="w-5 h-5" fill="currentColor" />
            {hostRecovery ? 'Tap to resume music' : 'Tap to play music'}
          </button>
        </motion.div>
      )}

      {isHost && hasSpotify && phase === 'playing' && !reconnecting && <SpotifySound />}

      {seconds !== null && !locked && (
        <div className={`clock-row ${seconds <= 5 ? 'urgent' : phase === 'challenge' || seconds <= 10 ? 'warning' : ''}`}>
          <Clock size={16} />
          <span role="timer">{phase === 'challenge' ? 'Challenge' : 'Turn'} · {seconds}s</span>
          <div><i style={{ width: `${Math.min(100, (seconds * 1000 / duration) * 100)}%` }} /></div>
        </div>
      )}

      {/* Spotify error banner */}
      {spotifyError && (
        <div className="bg-red-500/15 border-b border-red-500/30 px-4 py-2 text-center text-xs text-red-300 font-bold flex items-center justify-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5" />
          <div role="alert">
            {spotifyError}
            {isHost && getSessionPlaybackIntent() === 'spotify' && <SpotifyReconnect />}
          </div>
        </div>
      )}

      {/* Transient info banner (e.g. late-join briefing) */}
      {notice && (
        <div className="bg-neon-cyan/10 border-b border-neon-cyan/30 px-4 py-2 text-center text-xs text-neon-cyan font-bold">
          {notice}
        </div>
      )}

      {/* Disconnected player banner(s) */}
      <DisconnectBanners countdowns={disconnectCountdowns} />

      {/* Center Area */}
      <div className="track-stage">
        <AnimatePresence mode="wait">
          {isRevealed ? (
            <RevealOverlay key="reveal" reveal={lastReveal!} />
          ) : (
            <VinylDeck
              key="hidden"
              phase={phase}
              mode={mode}
              waiting={waitingForMusic}
              isCoop={isCoop}
              isMyTurn={isMyTurn}
              isPlayingMusic={isPlayingMusic}
              isSpotifyHost={isSpotifyHost}
              togglePlayback={togglePlayback}
            />
          )}
        </AnimatePresence>

        {/* Song named notification — visible to all players */}
        {songNameResult && songNameResult.playerId !== myId && songNameResult.correct && phase === 'playing' && (
          <motion.div
            initial={{ opacity: 0, scale: 0.9, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="mt-3 flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30"
          >
            <Star className="w-4 h-4" />
            {players[songNameResult.playerId]?.name || 'Someone'} named the song! +1 Token
          </motion.div>
        )}

        {/* Reveal: challenge result feedback + continue button */}
        <RevealActions onContinue={() => socket.emit('confirm-reveal')} />

        {/* Song naming inputs + guess result */}
        {!locked && <NamingForm
          key={currentCardId}
          guessTitle={guessTitle}
          guessArtist={guessArtist}
          guessYear={guessYear}
          onTitleChange={setGuessTitle}
          onArtistChange={setGuessArtist}
          onYearChange={setGuessYear}
          onSubmit={handleNameSong}
        />}
        {!locked && !isMyTurn && phase === 'playing' && <WaitingState key={currentCardId} />}
      </div>

      <div className="play-dock">
        <TimelineStrip
          viewingOwnTimeline={viewingOwnTimeline}
          onToggleView={() => setViewingOwnTimeline((v) => !v)}
          selectedPosition={selectedPosition}
          onSelectPosition={setSelectedPosition}
          challengePosition={challengePosition}
          onSelectChallengePosition={setChallengePosition}
          locked={locked}
        />
        {!locked && phase === 'challenge' && (
          <ChallengeBar challengePosition={challengePosition} onChallenge={handleChallenge}
            onReady={() => currentCardId && socket.emit('ready-for-reveal', { songId: currentCardId })} />
        )}
        {isMyTurn && phase === 'playing' && !locked && (
          <div className="play-actions">
            <button onClick={() => setDecision('skip')} disabled={me.tokens < SKIP_COST} className="btn btn-ghost">
              <SkipForward size={15} /> Skip · {SKIP_COST}★
            </button>
            <button aria-label={needsGuess ? 'Guess first' : 'PLACE CARD'} onClick={handlePlaceCard} disabled={selectedPosition === null || needsGuess} className="btn btn-primary">
              {needsGuess ? 'Guess first' : 'Place card'}
            </button>
            <button onClick={() => setDecision('buy')} disabled={me.tokens < BUY_CARD_COST || deckSize <= 0}
              className="btn btn-ghost">
              <ShoppingCart size={15} /> Buy · {BUY_CARD_COST}★
            </button>
          </div>
        )}
      </div>
      <SongHistory isOpen={showHistory} onClose={() => setShowHistory(false)} />
    </div>
  );
}
