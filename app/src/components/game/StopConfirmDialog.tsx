import { useEffect, useRef } from 'react';
import { BUY_CARD_COST, SKIP_COST } from '@tunes/shared';

export type Decision = 'stop' | 'skip' | 'buy';
const choices = {
  stop: ['Stop Game?', 'Everyone will return to the lobby and lose this game’s progress.', 'Stop Game'],
  skip: ['Skip this song?', `Spend ${SKIP_COST} ★ and end your turn. The next player gets a new song.`, 'Skip song'],
  buy: ['Buy a card?', `Spend ${BUY_CARD_COST} ★ for a random card placed in order. You still have to place this song.`, 'Buy card'],
};

interface Props {
  decision: Decision;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmDialog({ decision, onCancel, onConfirm }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [title, copy, label] = choices[decision];
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog className="panel-raised party-confirm" ref={ref} onCancel={onCancel}
      aria-labelledby="confirm-title" aria-describedby="confirm-copy">
      <h3 id="confirm-title" className="text-lg font-bold mb-2">{title}</h3>
      <p id="confirm-copy" className="text-sm text-white/80 mb-6">{copy}</p>
      <div className="flex gap-3">
        <button onClick={onCancel} className="btn btn-ghost flex-1">Cancel</button>
        <button onClick={onConfirm} className={`btn flex-1 ${decision === 'stop' ? 'btn-danger' : 'btn-primary'}`}>{label}</button>
      </div>
    </dialog>
  );
}
