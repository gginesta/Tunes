/** The arm stays still above the spinning grooves and never intercepts Play. */
export function Needle() {
  return (
    <svg className="needle-arm" viewBox="0 0 112 100" aria-hidden="true" fill="none">
      <defs>
        <linearGradient id="brushed" x1="0" y1="1" x2="1" y2="0">
          <stop stopColor="#767483" />
          <stop offset=".25" stopColor="#f4ecdc" />
          <stop offset=".5" stopColor="#b2afad" />
          <stop offset=".85" stopColor="#ece9df" />
          <stop offset="1" stopColor="#716e80" />
        </linearGradient>
      </defs>
      <circle cx="101" cy="12" r="9" fill="#0d0c16" stroke="#494755" />
      <circle cx="101" cy="12" r="6.6" fill="url(#brushed)" />
      <path d="M101 12v22q0 5-4 7L81 52" stroke="#13121c" strokeWidth="4.8" />
      <path d="M101 12v22q0 5-4 7L81 52" stroke="url(#brushed)" strokeWidth="3" />
      <path d="M100.3 19v15q0 4.3-3.6 6.5L84 49" stroke="#fffdf4" strokeWidth=".6" />
      <circle cx="101" cy="12" r="4" fill="#302d3b" stroke="#211e24" strokeWidth=".6" />
      <path d="M99.5 12h3" stroke="#aba4a3" strokeWidth=".9" />
      <g transform="translate(84 50) rotate(-35)">
        <rect x="-10" y="-2.7" width="11" height="5.4" rx="1" fill="#211e2e" stroke="#79727b" strokeWidth=".6" />
        <path d="M-9 0h4" stroke="var(--color-neon-amber)" strokeWidth="3.5" />
        <path d="M-4 -1h2" stroke="#ddd" strokeWidth=".7" />
      </g>
    </svg>
  );
}
