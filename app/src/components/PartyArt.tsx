/** Inked details stay sharp at any size, without blocking taps on the record. */
export function Sprinkles() {
  return (
    <svg aria-hidden="true" className="sprinkles" viewBox="0 0 360 200" fill="none" stroke="#211936"
      strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
      <g fill="#ff644e">
        <path d="M67 19l4 16 15 4-15 5-4 15-5-15-15-5 15-4z" />
        <path d="M302 120l3 12 12 3-12 4-3 12-4-12-11-4 11-3z" />
      </g>
      <path fill="#ffefbf" d="M325 37l3 10 10 3-10 3-3 10-3-10-10-3 10-3zM39 142l2.5 8 8 2.5-8 2-2.5 9-2.5-9-8-2 8-2.5z" />
      <path fill="#66e4c2" d="M278 13l-22 34 15-3-9 24 35-40-18 3 12-18z" />
      <g transform="rotate(-14 45 95)" fill="#7855fa">
        <path d="M36 101V72l34-6v31a10 7 0 1 1-5-6V78l-24 4v25a10 7 0 1 1-5-6z" />
      </g>
      <path fill="#fb75b6" d="M320 89l9-23q0 9 11 15l-4 7q-5-2-8-7l-6 16a10 7 14 1 1-2-8z" />
      <path d="M11 56l12 3m-3-21 10 8M103 4l4 10m143 157 5 10m84-62 8-4m-291 66 9-7" />
      <g fill="#211936" stroke="none">
        <circle cx="89" cy="82" r="3.5"/><circle cx="14" cy="116" r="3"/><circle cx="284" cy="89" r="3"/>
        <circle cx="306" cy="20" r="3.5"/><circle cx="313" cy="173" r="3"/><circle cx="98" cy="172" r="4"/>
      </g>
    </svg>
  );
}

export function PartyRecord() {
  return (
    <svg className="party-record" viewBox="0 0 210 188" aria-hidden="true" stroke="#211936"
      strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <g transform="rotate(-9 105 97)">
        <path d="M23 100C13 -16 197 -16 187 100" strokeWidth="18" />
        <path d="M23 100C13 -16 197 -16 187 100" strokeWidth="10" stroke="#ff6651" />
        <path d="M47 28Q74 4 111 8" stroke="#ffebc0" strokeWidth="3"/>
        <circle cx="105" cy="103" r="78" fill="#252039" />
        <g stroke="#55466c" strokeWidth="1.4">
          <circle cx="105" cy="103" r="70"/><circle cx="105" cy="103" r="65"/>
          <circle cx="105" cy="103" r="60"/><circle cx="105" cy="103" r="55"/>
        </g>
        <path d="M47 72q13-22 35-30m-27 32q7-12 18-18m80 90q-7 9-17 13" stroke="#fff6dd" strokeWidth="3"/>
        <g>
          <rect x="6" y="78" width="30" height="56" rx="14" fill="#6ce7c1" />
          <rect x="19" y="71" width="22" height="70" rx="11" fill="#9782ff" />
          <rect x="174" y="78" width="30" height="56" rx="14" fill="#6ce7c1" />
          <rect x="169" y="71" width="22" height="70" rx="11" fill="#9782ff" />
          <path d="M26 82v25m150-25v25" stroke="#fff5d6" strokeWidth="3"/>
        </g>
        <circle cx="105" cy="103" r="48" fill="#ffbe3c" stroke="#ffa38d" strokeWidth="2" />
        <circle cx="106" cy="102" r="44" fill="#ffe471" stroke="none" />
        <ellipse cx="90" cy="93" rx="5.7" ry="11" fill="#211936" stroke="none"/>
        <path d="M112 97q6-13 15-4" strokeWidth="5" />
        <path d="M83 111q22 7 46-2-4 26-23 26-14 0-23-24z" fill="#211936" strokeWidth="2" />
        <path d="M96 129q10-11 23-2-11 11-23 2" fill="#ff745c" stroke="none"/>
        <path d="M74 106l6-2m51-3 6 1" stroke="#ff7855" strokeWidth="5"/>
      </g>
    </svg>
  );
}
