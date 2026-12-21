import { motion } from 'motion/react';
import { useGameStore } from '../../store';

interface RevealActionsProps {
  onContinue: () => void;
}

/** Reveal phase: challenge result feedback + Continue button. */
export function RevealActions({ onContinue }: RevealActionsProps) {
  const myId = useGameStore((s) => s.myId);
  const players = useGameStore((s) => s.players);
  const phase = useGameStore((s) => s.phase);
  const lastReveal = useGameStore((s) => s.lastReveal);
  const challengers = useGameStore((s) => s.challengers);

  const hostId = useGameStore(s => s.hostId);
  const activeId = useGameStore(s => s.currentTurnPlayerId);
  const shared = useGameStore(s => s.sharedTimeline);
  const coop = useGameStore(s => s.settings.mode === 'coop');
  if (phase !== 'reveal' || !lastReveal || !activeId) return null;
  const owner = coop ? 'Your team' : activeId === myId ? 'You' : players[activeId]?.name;
  const timeline = coop ? shared : players[activeId]?.timeline ?? [];
  const year = lastReveal.song.year;
  const earlier = timeline.filter(card => card.year < year).at(-1)?.year;
  const later = timeline.find(card => card.year > year)?.year;
  const correctSpot = timeline.some(card => card.year === year) ? `Next to ${year}`
    : earlier && later ? `Between ${earlier} and ${later}` : earlier ? `After ${earlier}` : `Before ${later}`;
  return (
    <>
      {timeline.length > 0 && !lastReveal.correct && !lastReveal.modeResult?.placementCorrect && (
        <p className="text-sm text-neon-amber mt-2">Right spot · {correctSpot}</p>
      )}
      <p role="status" className="mt-3 text-center font-bold">
        {lastReveal.correct ? `${owner} kept the card` : lastReveal.stolenBy ? 'The challenger wins the card' : 'Card discarded'}
      </p>
      {/* Challenge result feedback — based on outcome, not position validity */}
      {phase === 'reveal' && lastReveal && challengers.includes(myId) && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className={`mt-4 px-5 py-2.5 rounded-xl text-sm font-bold border ${
            lastReveal.stolenBy === myId
              ? 'bg-green-500/20 text-green-400 border-green-500/30'
              : 'bg-red-500/20 text-red-400 border-red-500/30'
          }`}
        >
          {lastReveal.stolenBy === myId
            ? 'You stole the card!'
            : lastReveal.correct
              ? 'Placement correct · Challenge lost'
              : lastReveal.stolenBy
                ? `${players[lastReveal.stolenBy]?.name || 'Another challenger'} stole the card`
                : 'No challenger picked the right spot'}
        </motion.div>
      )}

      {/* Reveal: Continue button */}
      {hostId === myId ? (
        <motion.button
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          onClick={onContinue}
          className="btn btn-primary btn-lg mt-3 w-full max-w-xs"
        >
          Continue
        </motion.button>
      ) : (
        <p className="mt-2 text-sm text-white/80">Waiting for {players[hostId]?.name ?? 'the host'} to continue…</p>
      )}
    </>
  );
}
