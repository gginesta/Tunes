import { ArrowLeft, Music, Target, Coins, Zap } from 'lucide-react';
import { motion } from 'motion/react';
import { SKIP_COST, CHALLENGE_COST, BUY_CARD_COST, CHALLENGE_WINDOW_MS, TURN_TIME_MS, STARTING_TOKENS, MAX_TOKENS } from '@tunes/shared';
import { useGameStore } from '../store';

type RuleColor = 'pink' | 'cyan' | 'amber' | 'violet';

const COLOR_BOX: Record<RuleColor, string> = {
  pink: 'bg-neon-pink/15 border-neon-pink/40 text-neon-pink',
  cyan: 'bg-neon-cyan/15 border-neon-cyan/40 text-neon-cyan',
  amber: 'bg-neon-amber/15 border-neon-amber/40 text-neon-amber',
  violet: 'bg-neon-violet/15 border-neon-violet/40 text-neon-violet',
};

export function Rules() {
  const setScreen = useGameStore((s) => s.setScreen);

  const sections: { icon: React.ReactNode; color: RuleColor; title: string; content?: string; items?: string[] }[] = [
    {
      icon: <Target className="w-6 h-6" />,
      color: 'pink',
      title: 'Build a timeline',
      content: 'Put songs in release order. Start with one song and race to the target number of cards. The host picks the target and plays music for the table.',
    },
    {
      icon: <Music className="w-6 h-6" />,
      color: 'cyan',
      title: 'Your first turn',
      items: [
        `When the music starts, you have ${TURN_TIME_MS / 1000} seconds. Tap a + on your timeline, then Place Card.`,
        'Already have 1984 and 1996? If the song came out in 1990, tap the gap between them. Songs from the same year can go on either side of each other.',
        `Others have ${CHALLENGE_WINDOW_MS / 1000} seconds to pick a different gap and challenge. If you miss, the first challenger with a valid placement steals the card.`,
        'Ready to reveal and Looks good let everyone finish early. The host taps Continue for the next song.',
      ],
    },
    {
      icon: <Coins className="w-6 h-6" />,
      color: 'amber',
      title: 'Spend your stars',
      items: [
        `Start with ${STARTING_TOKENS} ★. Name the song to earn one more, up to ${MAX_TOKENS} ★. You get one guess.`,
        `${SKIP_COST} ★ skips the song and ends your turn.`,
        `${CHALLENGE_COST} ★ challenges a placement, even if your challenge fails.`,
        `${BUY_CARD_COST} ★ buys a random card and puts it in order for you. Keep playing your turn.`,
      ],
    },
    {
      icon: <Zap className="w-6 h-6" />,
      color: 'violet',
      title: 'Game modes',
      items: [
        'Original · Place the song correctly to keep it. Guess the title for a bonus star.',
        'Pro · Get the title, artist and placement right.',
        'Expert · Get all three right and guess the exact year.',
        'Co-op · Build a shared timeline together. A wrong placement costs the active player a star. There are no challenges.',
      ],
    },
  ];

  return (
    <div className="extras flex flex-col min-h-screen p-6 text-white">
      <div className="extra-title flex items-center gap-4 mb-6 max-w-lg mx-auto w-full">
        <button
          onClick={() => setScreen('home')}
          className="btn-icon"
          aria-label="Back"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="font-heading text-2xl font-bold">How to Play</h1>
      </div>

      <div className="max-w-lg mx-auto w-full space-y-5 pb-8">
        {sections.map((section, i) => (
          <motion.div
            key={section.title}
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.08, type: 'spring', stiffness: 200, damping: 22 }}
            className="panel p-5"
          >
            <h3 className="text-base font-bold flex items-center gap-3 mb-3 font-heading">
              <span className={`w-10 h-10 rounded-xl border flex items-center justify-center ${COLOR_BOX[section.color]}`}>
                {section.icon}
              </span>
              {section.title}
            </h3>
            {section.content && (
              <p className="text-white/65 leading-relaxed text-sm">{section.content}</p>
            )}
            {section.items && (
              <ul className="space-y-2.5">
                {section.items.map((item, j) => (
                  <li key={j} className="text-white/65 text-sm flex gap-2.5 leading-relaxed items-start">
                    <span className="w-6 h-6 rounded-full bg-neon-pink text-[#0a0318] font-bold text-[11px] flex items-center justify-center flex-shrink-0">
                      {j + 1}
                    </span>
                    {item}
                  </li>
                ))}
              </ul>
            )}
          </motion.div>
        ))}
      </div>
    </div>
  );
}
