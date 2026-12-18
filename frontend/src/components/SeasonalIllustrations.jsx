import './SeasonalIllustrations.css'

const illustrations = {
  tree: <g strokeLinejoin="round">
    <path d="M50 10 54 18 63 19 57 25 59 34 50 29 41 34 43 25 37 19 46 18Z" fill="#d6b675" stroke="#a88443" strokeWidth="1.5"/>
    <path d="m50 27-14 17h8L31 57h11L27 70h46L58 57h11L56 44h8Z" fill="#254d3b" stroke="#173c2b" strokeWidth="2"/>
    <path d="m50 32-9 12h8L36 57h9L32 68h36L55 57h9L51 44h8Z" fill="#38644b"/>
    <path d="M36 51q14 10 29 1M32 63q17 8 36 0" fill="none" stroke="#d6b675" strokeWidth="2.4" strokeLinecap="round"/>
    <circle cx="43" cy="48" r="2.4" fill="#8f2635"/><circle cx="58" cy="59" r="2.7" fill="#8f2635"/><circle cx="45" cy="63" r="2" fill="#f3e5bf"/>
    <path d="M45 70h10v7H45z" fill="#875b3f" stroke="#68432e" strokeWidth="1.5"/>
  </g>,
  pine: <g fill="none" strokeLinecap="round" strokeLinejoin="round">
    <path d="M11 68Q47 49 87 13" stroke="#795b3b" strokeWidth="4"/>
    <path d="m23 60-7-13m14 9-2-16m8 12 3-17m3 13 9-16m-3 19 16-8m-23 13-7-12m17 5 1-15m8 10 6-14m-1 22 17-4m-30-9-3-16m14 12 10-12m-5 25 16 1m-28-12 1-15m13 7 11-9" stroke="#315c43" strokeWidth="2.6"/>
    <path d="M19 62q29-13 57-40" stroke="#af9460" strokeWidth="1" opacity=".8"/>
    <circle cx="67" cy="33" r="3" fill="#8f2635" stroke="#f4e7ca" strokeWidth="1"/><circle cx="35" cy="53" r="2.6" fill="#d6b675" stroke="#f4e7ca" strokeWidth="1"/>
  </g>,
  holly: <g strokeLinejoin="round">
    <path d="M17 56q11-12 17-31l8 9 10-12 2 15 15-2-7 13 13 7-16 5-4 17-11-10-12 11 1-16-16-1Z" fill="#547555" stroke="#254d3b" strokeWidth="2"/>
    <path d="M82 55Q65 55 49 43l12-3-5-13 14 7 8-12 2 15 13 3-11 8 6 13-13-4-7 12Z" fill="#78916a" stroke="#315c43" strokeWidth="2"/>
    <path d="m26 55 29 8m-12-30 2 30m29-10-18-9m4 19 12-17" fill="none" stroke="#d7dfc7" strokeWidth="1.5" opacity=".8"/>
    <circle cx="49" cy="55" r="8" fill="#9d3440" stroke="#742530" strokeWidth="2"/><circle cx="66" cy="65" r="7" fill="#a94047" stroke="#742530" strokeWidth="2"/><circle cx="74" cy="49" r="6" fill="#9d3440" stroke="#742530" strokeWidth="2"/>
    <path d="m46 52 3-2m15 12 2-2m9-14 2-2" stroke="#e9b3a5" strokeWidth="1.5" strokeLinecap="round"/>
  </g>,
  snowman: <g strokeLinejoin="round">
    <ellipse cx="50" cy="59" rx="22" ry="17" fill="#e2e8e4" opacity=".65"/>
    <circle cx="50" cy="55" r="22" fill="#fffdf7" stroke="#a7b49a" strokeWidth="2"/><circle cx="50" cy="29" r="15" fill="#fffdf7" stroke="#a7b49a" strokeWidth="2"/>
    <path d="M33 25h34l-4-6H37z" fill="#254d3b" stroke="#173c2b" strokeWidth="2"/><path d="M40 11h20v15H40z" fill="#8f2635" stroke="#742530" strokeWidth="2"/><path d="M38 22h25v4H38z" fill="#d6b675"/>
    <path d="M29 41q21 9 42 0l-2 8q-19 8-38 0z" fill="#8f2635" stroke="#742530" strokeWidth="1.5"/><path d="m60 47 7 8-8-2" fill="#8f2635" stroke="#742530" strokeWidth="1.5"/>
    <circle cx="45" cy="29" r="1.7" fill="#49352d"/><circle cx="55" cy="29" r="1.7" fill="#49352d"/><path d="m50 32 9 3-9 3z" fill="#d88c45"/>
    <circle cx="50" cy="50" r="2" fill="#875b3f"/><circle cx="50" cy="59" r="2" fill="#875b3f"/><circle cx="50" cy="68" r="2" fill="#875b3f"/>
    <path d="m28 48-10-7m54 7 10-7" fill="none" stroke="#80563c" strokeWidth="2.5" strokeLinecap="round"/>
  </g>,
  teddy: <g strokeLinejoin="round">
    <ellipse cx="50" cy="58" rx="25" ry="19" fill="#b8794e" stroke="#80563c" strokeWidth="2"/>
    <ellipse cx="50" cy="62" rx="12" ry="10" fill="#efd6b5" stroke="#c59567" strokeWidth="1.5"/>
    <circle cx="35" cy="27" r="13" fill="#aa754b" stroke="#80563c" strokeWidth="2"/><circle cx="65" cy="27" r="13" fill="#aa754b" stroke="#80563c" strokeWidth="2"/>
    <circle cx="35" cy="27" r="6" fill="#e6b98c"/><circle cx="65" cy="27" r="6" fill="#e6b98c"/>
    <circle cx="50" cy="42" r="25" fill="#b8794e" stroke="#80563c" strokeWidth="2"/><ellipse cx="50" cy="51" rx="13" ry="10" fill="#efd6b5"/>
    <circle cx="41" cy="41" r="2" fill="#49352d"/><circle cx="59" cy="41" r="2" fill="#49352d"/><ellipse cx="50" cy="48" rx="4" ry="3" fill="#49352d"/>
    <path d="m39 60q11 6 22 0l5 11q-15 9-30 0z" fill="#8f2635" stroke="#742530" strokeWidth="1.5"/><path d="m56 66 8 1-1 10-7-4z" fill="#a33b46" stroke="#742530" strokeWidth="1"/>
    <path d="M45 52q5 4 10 0" fill="none" stroke="#80563c" strokeWidth="1.5" strokeLinecap="round"/>
  </g>,
  gingerbread: <g strokeLinejoin="round">
    <path d="M50 20c-10 0-15 7-13 15l-12 8c-5 4-2 12 4 11l13-8v10L29 69c-4 6 3 12 8 8l13-12 13 12c5 4 12-2 8-8L58 56V46l13 8c6 1 9-7 4-11l-12-8c2-8-3-15-13-15Z" fill="#b9784d" stroke="#81543a" strokeWidth="2.5"/>
    <path d="M39 31q11 4 22 0M37 39q13 4 26 0M38 57l8 4m16-4-8 4m-7 6 3 3 3-3" fill="none" stroke="#fff4df" strokeWidth="2.7" strokeLinecap="round"/>
    <circle cx="44" cy="30" r="1.7" fill="#49352d"/><circle cx="56" cy="30" r="1.7" fill="#49352d"/>
    <circle cx="50" cy="46" r="2.3" fill="#d6b675"/><circle cx="50" cy="53" r="2.3" fill="#8f2635"/>
    <path d="M33 48q4 3 8 0m18 0q4 3 8 0" fill="none" stroke="#f3c6a9" strokeWidth="2"/>
  </g>,
  gift: <g strokeLinejoin="round">
    <ellipse cx="50" cy="71" rx="31" ry="5" fill="#49352d" opacity=".12"/>
    <path d="m26 39 15-11h38L64 39z" fill="#47694f" stroke="#254d3b" strokeWidth="1.8"/>
    <path d="m64 39 15-11v30L64 69z" fill="#1e3e2e" stroke="#173c2b" strokeWidth="1.8"/>
    <path d="M26 39h38v30H26z" fill="#8f2635" stroke="#742530" strokeWidth="1.8"/>
    <path d="m44 39 7 0v30h-7z" fill="#e0c47e"/><path d="m42 30 7 1v8h-7z" fill="#f0d995"/>
    <path d="M48 30c-14-14-22-5-11 2 4 2 8 2 12 0 8-12 19-9 12-2-3 3-8 3-12 2" fill="none" stroke="#d6b675" strokeWidth="4" strokeLinecap="round"/>
    <path d="m65 47 10-7v15l-10 7z" fill="#f4ead2" stroke="#b4934f" strokeWidth="1.4"/><circle cx="69" cy="48" r="1.3" fill="#a47e3d"/>
    <path d="m32 47 9 1m-9 4 9 1" stroke="#f2d2bd" strokeOpacity=".55" strokeWidth="1.3"/>
  </g>,
  'gift-tag': <g strokeLinejoin="round">
    <path d="M18 45h37v26H18z" fill="#8f2635" stroke="#742530" strokeWidth="2"/>
    <path d="M15 39h43v9H15z" fill="#a33b46" stroke="#742530" strokeWidth="2"/>
    <path d="m33 40 7 0v31h-7z" fill="#d6b675"/><path d="M36 37c-13-11-19-3-10 2 3 2 7 2 10 0 7-10 16-7 10-1-3 2-7 3-10 2" fill="none" stroke="#c29a52" strokeWidth="3.5" strokeLinecap="round"/>
    <path d="M54 19q13 7 20 17l-3 34-28-5 3-34z" fill="#f4ead2" stroke="#b4934f" strokeWidth="2"/>
    <path d="m48 33 23 4m-23 5 20 3" stroke="#d8c49b" strokeWidth="1.6"/>
    <circle cx="60" cy="28" r="2.3" fill="#d6b675"/><path d="M60 26q3-10 13-12" fill="none" stroke="#795b3b" strokeWidth="1.8"/>
    <path d="m78 14 2.3 4.5 5 .7-3.7 3.5.9 5-4.5-2.4-4.5 2.4.9-5-3.6-3.5 5-.7z" fill="#8f2635"/>
  </g>,
  ornament: <g strokeLinejoin="round">
    <path d="M50 8v8" stroke="#795b3b" strokeWidth="2"/>
    <path d="M43 18h14v9H43z" fill="#d6b675" stroke="#a88443" strokeWidth="1.5"/>
    <path d="M50 25c-17 0-26 13-23 29 3 14 12 22 23 22s20-8 23-22c3-16-6-29-23-29Z" fill="#8f2635" stroke="#742530" strokeWidth="2"/>
    <path d="M34 47q16 5 32 0m-28 15q12 4 24 0" fill="none" stroke="#d6b675" strokeWidth="2"/>
    <path d="M40 35q10-6 20 0m-10-5v31" fill="none" stroke="#f1d995" strokeWidth="1.5" opacity=".85"/>
    <circle cx="43" cy="45" r="2" fill="#f7f0e3"/><circle cx="57" cy="55" r="2.2" fill="#f7f0e3"/><circle cx="48" cy="66" r="1.8" fill="#f7f0e3"/>
    <path d="M36 39q3-5 7-7m21 19 4 3" fill="none" stroke="#efc1ae" strokeWidth="2" strokeLinecap="round"/>
  </g>,
  bell: <g strokeLinejoin="round">
    <path d="M34 58q3-7 4-21 2-18 12-18t12 18q1 14 5 21l5 5H28z" fill="#d6b675" stroke="#a88443" strokeWidth="2"/>
    <path d="M39 57q3-8 4-20 1-10 6-13" fill="none" stroke="#f3dfa2" strokeWidth="3" strokeLinecap="round"/>
    <path d="M25 62h50q-2 8-8 8H33q-6 0-8-8Z" fill="#a88443" stroke="#8e6d36" strokeWidth="1.5"/>
    <path d="M44 70q6 8 12 0" fill="#8f2635" stroke="#742530" strokeWidth="1.5"/><circle cx="50" cy="19" r="4" fill="#8f2635" stroke="#742530" strokeWidth="1.5"/>
    <path d="M25 25q9-8 16-7l-4 7 8 3-11 4m41-8q-9-8-16-7l4 7-8 3 11 4" fill="#547555" stroke="#315c43" strokeWidth="1.7"/>
    <circle cx="30" cy="32" r="3" fill="#8f2635"/><circle cx="69" cy="32" r="3" fill="#8f2635"/>
  </g>,
  'candy-cane': <g fill="none" strokeLinecap="round" strokeLinejoin="round">
    <path d="M62 69V34c0-15-9-22-20-20-10 2-14 14-7 21" stroke="#f8f2e7" strokeWidth="17"/>
    <path d="M62 69V34c0-15-9-22-20-20-10 2-14 14-7 21" stroke="#a33b46" strokeWidth="11" strokeDasharray="10 9"/>
    <path d="M61 47h2m-2 18h2" stroke="#d6b675" strokeWidth="3"/>
    <path d="M27 27q9-5 17 1m-17 5q6-1 11 3" stroke="#315c43" strokeWidth="2.4"/>
    <circle cx="27" cy="24" r="3" fill="#9d3440" stroke="#742530" strokeWidth="1"/>
  </g>,
  snowflake: <g fill="none" stroke="#668496" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M50 10v60M24 25l52 30M24 55l52-30"/>
    <path d="m50 10-5 6m5-6 5 6m-5 54-5-6m5 6 5-6M24 25l8 1m-8-1 3 8m49 22-8-1m8 1-3-8M24 55l8-1m-8 1 3-8m49-22-8 1m8-1-3 8"/>
    <circle cx="50" cy="40" r="3.5" fill="#d6b675" stroke="#a88443" strokeWidth="1"/>
  </g>,
}

export function SeasonalIllustration({ motif = 'holly', className = '' }) {
  return <svg className={`seasonal-illustration ${className}`} viewBox="0 0 100 80" aria-hidden="true" focusable="false">
    {illustrations[motif] || illustrations.holly}
  </svg>
}

export function SeasonalNote({ motif, className = '', children }) {
  return <aside className={`seasonal-note ${className}`}>
    <SeasonalIllustration motif={motif} className="seasonal-note-art"/>
    <p>{children}</p>
  </aside>
}
