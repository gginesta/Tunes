import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { MAX_TOKENS } from '@tunes/shared';
import { useGameStore } from '../../store';

export function validYear(value: string) {
  return /^\d{4}$/.test(value) && Number(value) >= 1000 && Number(value) <= 3000;
}

interface NamingFormProps {
  guessTitle: string;
  guessArtist: string;
  guessYear: string;
  onTitleChange: (value: string) => void;
  onArtistChange: (value: string) => void;
  onYearChange: (value: string) => void;
  onSubmit: () => void;
}

/** Song naming inputs (playing + challenge phases) and the guess result. */
export function NamingForm({
  guessTitle,
  guessArtist,
  guessYear,
  onTitleChange,
  onArtistChange,
  onYearChange,
  onSubmit,
}: NamingFormProps) {
  const myId = useGameStore((s) => s.myId);
  const players = useGameStore((s) => s.players);
  const currentTurnPlayerId = useGameStore((s) => s.currentTurnPlayerId);
  const phase = useGameStore((s) => s.phase);
  const settings = useGameStore((s) => s.settings);
  const songNameResult = useGameStore((s) => s.songNameResult);

  const isMyTurn = currentTurnPlayerId === myId;
  const me = players[myId];
  const mode = settings.mode;

  // Whether song naming is required for the active player
  const songNamingRequired = mode === 'pro' || mode === 'expert';

  const [open, setOpen] = useState(false);
  const ready = useGameStore(s => s.readyForReveal.includes(s.myId));
  if (!me || !isMyTurn || ready || (phase !== 'playing' && phase !== 'challenge')) return null;
  if (songNameResult?.playerId === myId) {
    return (
      <p role="status" className={`text-sm font-bold ${songNameResult.correct ? 'text-green-300' : 'text-red-300'}`}>
        {songNameResult.correct
          ? `Song correct! ${me.tokens >= MAX_TOKENS ? 'Tokens full' : '+1 ★'}${mode === 'expert' ? ' · Year checked at reveal' : ''}`
          : `${!songNameResult.titleMatch ? 'Title' : 'Artist'} missed · ${songNamingRequired ? 'You can’t keep this card' : 'You can still win the card'}`}
      </p>
    );
  }
  const complete = !!guessTitle.trim() && (!songNamingRequired || !!guessArtist.trim())
    && (mode !== 'expert' || validYear(guessYear));
  return (
    <div className="guess">
      {!songNamingRequired && (
        <button className="bonus" aria-expanded={open} onClick={() => setOpen(!open)}>
          Know the title? <strong>{me.tokens >= MAX_TOKENS ? 'Tokens full' : '+1 ★'}</strong><ChevronDown size={16} />
        </button>
      )}
      {(open || songNamingRequired) && (
        <form onSubmit={e => { e.preventDefault(); if (complete) onSubmit(); }}>
          <p>{songNamingRequired ? 'To keep the card, get every field right.' : 'Optional bonus.'} One try.</p>
          <div className="flex gap-2">
            <input aria-label="Song title" name="song-title-guess" placeholder="Song title" autoComplete="off"
              maxLength={500} value={guessTitle} onChange={e => onTitleChange(e.target.value)} required />
            {songNamingRequired && (
              <input aria-label="Artist" name="song-artist-guess" placeholder="Artist" autoComplete="off"
                maxLength={500} value={guessArtist} onChange={e => onArtistChange(e.target.value)} required />
            )}
          </div>
          <div className="flex gap-2">
            {mode === 'expert' && (
              <input aria-label="Exact year" inputMode="numeric" placeholder="Year (YYYY)" autoComplete="off"
                maxLength={4} value={guessYear} onChange={e => onYearChange(e.target.value.replace(/\D/g, ''))} required />
            )}
            <button className="btn btn-secondary flex-1" disabled={!complete}>Submit guess</button>
          </div>
          {mode === 'expert' && guessYear && !validYear(guessYear) && <p role="status">Enter a four-digit year between 1000 and 3000.</p>}
        </form>
      )}
    </div>
  );
}
