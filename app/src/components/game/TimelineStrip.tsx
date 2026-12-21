import { Fragment, useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, Check, Plus, ChevronLeft, ChevronRight } from 'lucide-react';
import type { SongCard } from '@tunes/shared';
import { CHALLENGE_COST } from '@tunes/shared';
import { useGameStore } from '../../store';
import { getDecadeClass } from './decade';

function range(cards: SongCard[], index: number) {
  if (!cards.length) return 'First card';
  if (index === 0) return `Before ${cards[0].year}`;
  if (index === cards.length) return `After ${cards[index - 1].year}`;
  const from = cards[index - 1].year;
  const to = cards[index].year;
  return from === to ? `In ${from}` : `Between ${from} and ${to}`;
}

interface TimelineStripProps {
  viewingOwnTimeline: boolean;
  onToggleView: () => void;
  selectedPosition: number | null;
  onSelectPosition: (i: number) => void;
  challengePosition: number | null;
  onSelectChallengePosition: (i: number) => void;
  locked: boolean;
}

/** Timeline header + scrollable card strip with placement / challenge drop zones. */
export function TimelineStrip({
  viewingOwnTimeline,
  onToggleView,
  selectedPosition,
  onSelectPosition,
  challengePosition,
  onSelectChallengePosition,
  locked,
}: TimelineStripProps) {
  const myId = useGameStore((s) => s.myId);
  const players = useGameStore((s) => s.players);
  const currentTurnPlayerId = useGameStore((s) => s.currentTurnPlayerId);
  const phase = useGameStore((s) => s.phase);
  const challengers = useGameStore((s) => s.challengers);
  const settings = useGameStore((s) => s.settings);
  const sharedTimeline = useGameStore((s) => s.sharedTimeline);
  const pendingPlacement = useGameStore((s) => s.pendingPlacement);

  const isMyTurn = currentTurnPlayerId === myId;
  const me = players[myId];
  const activePlayer = currentTurnPlayerId ? players[currentTurnPlayerId] : null;
  const isCoop = settings.mode === 'coop';

  const [overflow, setOverflow] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const cardId = useGameStore(s => s.currentSong?.id);
  const ready = useGameStore(s => s.readyForReveal.includes(s.myId));
  const mine = viewingOwnTimeline && phase === 'playing';
  const placing = isMyTurn && phase === 'playing' && !locked;
  const challenging = !isMyTurn && phase === 'challenge' && !isCoop && !locked
    && !ready && !challengers.includes(myId) && me?.tokens >= CHALLENGE_COST;
  const selected = placing ? selectedPosition : challenging ? challengePosition : null;
  const pending = phase === 'challenge' ? pendingPlacement : null;

  const cards = (isCoop ? sharedTimeline : mine ? me?.timeline : activePlayer?.timeline) ?? [];
  useEffect(() => {
    const strip = ref.current;
    if (!strip) return;
    const measure = () => setOverflow(strip.scrollWidth > strip.clientWidth + 1);
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    measure();
    return () => observer.disconnect();
  }, [cards.length, placing, challenging, pending]);

  useEffect(() => {
    const strip = ref.current;
    if (!strip) return;
    const target = strip.querySelector<HTMLElement>('[aria-pressed="true"]')
      ?? strip.querySelector<HTMLElement>('[data-target]');
    strip.scrollTo({
      left: target ? target.offsetLeft + (target.offsetWidth - strip.clientWidth) / 2 : 0,
      behavior: selected !== null && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant',
    });
  }, [selected, pending, mine, cardId, phase, currentTurnPlayerId, challenging, cards.length]);

  if (!me || !activePlayer) return null;
  const heading = isCoop ? 'Team timeline' : isMyTurn || mine ? 'Your timeline' : `${activePlayer.name}’s timeline`;
  const choose = placing ? onSelectPosition : onSelectChallengePosition;
  const move = (dir: number) => {
    const strip = ref.current;
    if (strip) strip.scrollBy({ left: dir * strip.clientWidth * 0.75 });
  };
  const gap = (i: number) => {
    if (i === pending) return (
      <div className="drop-pending" data-target>
        <strong>?</strong>Placed
      </div>
    );
    if (!placing && !challenging) return null;
    const label = range(cards, i);
    return (
      <button type="button" onClick={() => choose(i)} aria-pressed={selected === i}
        aria-label={label} className={`drop ${challenging ? 'drop-challenge' : 'drop-cyan'} ${selected === i ? 'drop-selected' : ''}`}>
        {selected === i ? <Check /> : <Plus />}
        {(i === 0 || i === cards.length) && <span>{i === 0 ? 'Before' : 'After'}</span>}
      </button>
    );
  };

  return (
    <section aria-label={heading} className="timeline">
      <div className="strip-heading">
        <h3 className="truncate">{heading}</h3>
        {!isMyTurn && !isCoop && phase === 'playing' && (
          <button onClick={onToggleView}><ArrowLeftRight size={15} />{mine ? 'Show theirs' : 'Show mine'}</button>
        )}
        {overflow && (
          <div className="strip-nav">
            <button aria-label="Earlier years" onClick={() => move(-1)}><ChevronLeft /></button>
            <button aria-label="Later years" onClick={() => move(1)}><ChevronRight /></button>
          </div>
        )}
      </div>
      <div className="strip" ref={ref}>
        {gap(0)}
        {cards.map((card, i) => (
          <Fragment key={card.id}>
            <div className={`sleeve ${getDecadeClass(card.year)}`} data-target={phase === 'reveal' && card.id === cardId || undefined}>
              <div className="sleeve-shade" />
              <div className="sleeve-inner">
                <strong>{card.year}</strong>
                <div>
                  <p className="font-bold leading-tight line-clamp-2">{card.title}</p>
                  <p className="truncate text-white/85">{card.artist}</p>
                </div>
              </div>
            </div>
            {gap(i + 1)}
          </Fragment>
        ))}
      </div>
      {(placing || challenging || pending !== null) && (
        <p className="selection" role="status">
          {selected !== null && selected <= cards.length ? range(cards, selected)
            : challenging ? 'Pick a different gap to challenge'
            : pending !== null ? `Placed · ${range(cards, pending)}`
            : 'Tap a + to put the song in order'}
        </p>
      )}
    </section>
  );
}
