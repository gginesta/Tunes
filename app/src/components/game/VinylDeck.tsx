import { Sprinkles } from '../PartyArt';
import { Needle } from '../Needle';
import { Play, Pause } from 'lucide-react';
import { motion } from 'motion/react';
import type { GameMode, GamePhase } from '@tunes/shared';

interface VinylDeckProps {
  phase: GamePhase;
  mode: GameMode;
  waiting: boolean;
  isCoop: boolean;
  isMyTurn: boolean;
  isPlayingMusic: boolean;
  isSpotifyHost: boolean;
  togglePlayback: () => void;
}

/** Spinning vinyl shown while the current song is hidden. */
export function VinylDeck({
  phase,
  mode,
  waiting,
  isCoop,
  isMyTurn,
  isPlayingMusic,
  isSpotifyHost,
  togglePlayback,
}: VinylDeckProps) {
  return (
    <motion.div
      key="hidden"
      initial={{ scale: 0.8, opacity: 0, y: 50 }}
      animate={{ scale: 1, opacity: 1, y: 0 }}
      exit={{ scale: 0.8, opacity: 0, y: -50 }}
      className={`deck ${phase === 'challenge' || (isMyTurn && (mode === 'expert' || mode === 'pro')) ? 'deck-small' : ''}`}
    >
      <div aria-hidden={phase !== 'playing' || !isSpotifyHost} className={`disc relative ${isCoop ? 'vinyl-cyan' : ''}`}>
        <Sprinkles />
        <div aria-hidden="true" className={`vinyl ${(isSpotifyHost ? !isPlayingMusic : waiting) && phase === 'playing' ? 'vinyl-paused' : ''}`} />
        <div className="vinyl-label">
          {isSpotifyHost && phase === 'playing' && !isPlayingMusic ? (
            <button
              onClick={togglePlayback}
              className="w-full h-full rounded-full flex items-center justify-center text-[#0a0318]"
              aria-label="Play"
            >
              <Play className="w-10 h-10" fill="currentColor" />
            </button>
          ) : isSpotifyHost && phase === 'playing' && isPlayingMusic ? (
            <button
              onClick={togglePlayback}
              className="w-full h-full rounded-full flex items-center justify-center text-[#0a0318]"
              aria-label="Pause"
            >
              <Pause className="w-10 h-10" fill="currentColor" />
            </button>
          ) : (
            <span className="font-chunky text-5xl leading-none">?</span>
          )}
        </div>
        <Needle />
      </div>

      <div className="deck-copy">
        <p><span aria-hidden="true" className="eq"><i /><i /><i /><i /><i /></span>{phase === 'challenge' ? isCoop ? 'Checking placement' : 'Card placed' : waiting ? 'Sound check' :
          isSpotifyHost && !isPlayingMusic ? 'Music paused' : 'Mystery track'}</p>
        <strong>{phase === 'challenge'
          ? isCoop ? 'Did you get it?' : isMyTurn ? 'Any challengers?' : 'Right spot?'
          : waiting ? isSpotifyHost ? 'Start the music' : 'Waiting for music'
          : isMyTurn ? 'Where does it fit?' : 'Listen along'}</strong>
        {phase === 'playing' && !waiting && <span>{isSpotifyHost ? isPlayingMusic ? 'Tap record to pause' : 'Tap record to play'
          : isMyTurn ? 'Choose a gap below' : isCoop ? 'Help your team decide' : 'Challenge after placement'}</span>}
      </div>
    </motion.div>
  );
}
