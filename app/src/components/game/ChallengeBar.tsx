import { Check, Flag } from 'lucide-react';
import { CHALLENGE_COST } from '@tunes/shared';
import { useGameStore } from '../../store';

interface ChallengeBarProps {
  challengePosition: number | null;
  onChallenge: () => void;
  onReady: () => void;
}

export function ChallengeBar({ challengePosition, onChallenge, onReady }: ChallengeBarProps) {
  const myId = useGameStore(s => s.myId);
  const players = useGameStore(s => s.players);
  const active = useGameStore(s => s.currentTurnPlayerId === s.myId);
  const challengers = useGameStore(s => s.challengers);
  const ready = useGameStore(s => s.readyForReveal);
  const mode = useGameStore(s => s.settings.mode);
  const guessed = useGameStore(s => s.songNameResult?.playerId === s.myId);
  const answered = ready.includes(myId) || challengers.includes(myId);
  const canChallenge = !active && players[myId]?.tokens >= CHALLENGE_COST;
  const needsGuess = active && !guessed && (mode === 'pro' || mode === 'expert');

  if (mode === 'coop') return null;
  return (
    <div className="challenge-actions">
      {!!challengers.length && (
        <p className="text-sm text-neon-amber mb-2" role="status">
          Challenge from {challengers.map(id => players[id]?.name ?? 'a player').join(', ')}
        </p>
      )}
      {answered ? (
        <p role="status">{challengers.includes(myId) ? 'Challenge locked in' : 'Ready'} · {ready.length + challengers.length} of {Object.keys(players).length} ready</p>
      ) : (
        <>
          {!active && !canChallenge && <p>You need {CHALLENGE_COST} ★ to challenge.</p>}
          <div className="flex gap-2">
            {canChallenge && (
              <button className="btn btn-danger flex-1" disabled={challengePosition === null} onClick={onChallenge}>
                <Flag size={16} /> Challenge · {CHALLENGE_COST}★
              </button>
            )}
            <button className="btn btn-ghost flex-1" onClick={onReady} disabled={needsGuess}>
              <Check size={18} /> {active ? 'Ready to reveal' : 'Looks good'}
            </button>
          </div>
          <p className="mt-1 text-xs text-white/75">{needsGuess ? 'Submit your guess before the timer ends.' :
            active && !guessed ? 'Ready ends your chance to guess the title.' : 'The answer appears when everyone is ready.'}</p>
        </>
      )}
    </div>
  );
}
