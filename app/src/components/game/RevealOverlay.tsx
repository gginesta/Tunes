import { Check, X } from 'lucide-react';
import { motion } from 'motion/react';
import { useGameStore } from '../../store';
import type { RevealData } from '../../store';

import { getDecadeClass } from './decade';

interface RevealOverlayProps {
  reveal: RevealData;
}

/** Revealed song card with mode-specific result breakdown. */
export function RevealOverlay({ reveal }: RevealOverlayProps) {
  const mode = useGameStore(s => s.settings.mode);
  const { song, modeResult } = reveal;
  const checks = modeResult && (mode === 'pro' || mode === 'expert')
    ? [
        { label: 'Placement', ok: modeResult.placementCorrect },
        { label: 'Song', ok: modeResult.songNamed },
        ...(mode === 'expert' ? [{ label: 'Year', ok: modeResult.yearCorrect }] : []),
      ]
    : [];
  return (
    <motion.div key="reveal" initial={{ scale: .96, opacity: 0, y: 8 }}
      animate={{ scale: 1, opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="answer">
      <div className={`sleeve ${getDecadeClass(song.year)}`}>
        <div className="sleeve-shade" />
        <h2>{song.year}</h2>
      </div>
      <div className="answer-song">
        {song.albumArtUrl && <img src={song.albumArtUrl} alt="" width="54" height="54" />}
        <div>
          <p className="text-xl leading-tight font-bold">{song.title}</p>
          <p className="text-white/75 text-sm">{song.artist}</p>
        </div>
      </div>
      {!!checks.length && <div className="answer-checks">
        {checks.map(({ label, ok }) => (
          <span key={label} className={ok ? 'text-neon-cyan' : 'text-red-300'}>
            {ok ? <Check size={16} /> : <X size={16} />}
            {label}<span className="sr-only">{ok ? ' correct' : ' incorrect'}</span>
          </span>
        ))}
      </div>}
    </motion.div>
  );
}
