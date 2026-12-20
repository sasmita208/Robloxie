export function AvatarArt({ type = 'tree', photo, className = '' }) {
  if (type === 'photo' && photo) {
    return <span className={`avatar-art avatar-photo ${className}`}><img src={photo} alt="Selected profile" /></span>
  }

  return <span className={`avatar-art avatar-${type} ${className}`} aria-hidden="true">
    <svg viewBox="0 0 100 100" role="presentation">
      <circle cx="50" cy="50" r="48" fill="var(--avatar-bg)" />
      <circle cx="19" cy="24" r="2" fill="var(--avatar-spark, #d6b675)" opacity=".8" />
      <circle cx="80" cy="72" r="2.5" fill="var(--avatar-spark, #d6b675)" opacity=".75" />
      {type === 'tree' && <g>
        <path d="M50 14 42 28h5L35 44h9L31 61h38L56 44h9L53 28h5Z" fill="#2b654a" />
        <path d="M46 61h8v13h-8z" fill="#80563c" /><path d="m50 10 2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5-3.6-3.5 5-.7z" fill="#edc86e" />
        <circle cx="43" cy="43" r="2.4" fill="#e4b65c"/><circle cx="58" cy="54" r="2.5" fill="#b9444a"/><circle cx="48" cy="61" r="2" fill="#f3dd9c"/>
      </g>}
      {type === 'reindeer' && <g>
        <path d="M34 35 25 24l-1 18M66 35l9-11 1 18M38 28l-2-11 8 8m18 3 2-11-8 8" fill="none" stroke="#80563c" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M28 40q-5-13-14-8 2 15 17 16m41-8q5-13 14-8-2 15-17 16" fill="#c68a5c" />
        <ellipse cx="50" cy="52" rx="25" ry="27" fill="#b8794e"/><ellipse cx="50" cy="62" rx="14" ry="10" fill="#f2d7b3" />
        <circle cx="41" cy="49" r="2.3" fill="#392a27"/><circle cx="59" cy="49" r="2.3" fill="#392a27"/><circle cx="50" cy="59" r="4" fill="#a92d39"/><path d="M46 66q4 4 8 0" fill="none" stroke="#80563c" strokeWidth="1.8" strokeLinecap="round" />
      </g>}
      {type === 'snowman' && <g>
        <circle cx="50" cy="61" r="22" fill="#fffdf7"/><circle cx="50" cy="35" r="16" fill="#fffdf7"/>
        <path d="M32 29h36l-5-7H37Z" fill="#254d3b"/><path d="M40 13h20v16H40z" fill="#8f2635"/><path d="M39 23h22v3H39z" fill="#d6b675"/>
        <circle cx="44" cy="34" r="1.8" fill="#49352d"/><circle cx="56" cy="34" r="1.8" fill="#49352d"/><path d="m50 37 10 3-10 4z" fill="#d88c45"/>
        <circle cx="50" cy="55" r="2" fill="#d6b675"/><circle cx="50" cy="65" r="2" fill="#d6b675"/>
      </g>}
      {type === 'santa' && <g>
        <path d="M29 42q1-28 27-27 17 2 18 23l-9 12H36z" fill="#f0cba5"/><path d="M29 40q7-22 30-24l17 18-2 8q-20-13-45 4z" fill="#a9323e"/><path d="M29 39q20-8 48 1l-2 8q-25-7-46 0z" fill="#fffaf0"/><circle cx="72" cy="26" r="7" fill="#fffaf0"/>
        <path d="M28 47q2-10 12-8l-3 8q2 19 13 18 13-1 14-18l-3-8q11-2 13 8-1 31-25 34-23-3-21-34" fill="#fffaf0"/><circle cx="43" cy="44" r="2" fill="#49352d"/><circle cx="58" cy="44" r="2" fill="#49352d"/><ellipse cx="50" cy="53" rx="5" ry="4" fill="#d88c82"/>
      </g>}
      {type === 'mrs-claus' && <g>
        <path d="M27 48q0-31 23-32 24 1 24 32v20H27z" fill="#e9e1d1"/><ellipse cx="50" cy="47" rx="20" ry="23" fill="#f0cba5"/>
        <path d="M28 39q7-25 23-24 17 0 22 24l-9-8-5-9-5 8-11-3-7 10z" fill="#fffaf0"/><path d="M31 56q4 17 19 18 14-1 19-18l-5 22H36z" fill="#e9e1d1"/>
        <circle cx="43" cy="47" r="2" fill="#49352d"/><circle cx="57" cy="47" r="2" fill="#49352d"/><path d="M44 57q6 5 12 0" fill="none" stroke="#a55252" strokeWidth="2" strokeLinecap="round"/><circle cx="41" cy="51" r="5" fill="none" stroke="#8f2635" strokeWidth="1.6"/><circle cx="59" cy="51" r="5" fill="none" stroke="#8f2635" strokeWidth="1.6"/><path d="M46 51h8" stroke="#8f2635" strokeWidth="1.5"/>
      </g>}
      {type === 'teddy' && <g>
        <circle cx="34" cy="31" r="13" fill="#aa754b"/><circle cx="66" cy="31" r="13" fill="#aa754b"/><circle cx="34" cy="31" r="6" fill="#e6b98c"/><circle cx="66" cy="31" r="6" fill="#e6b98c"/>
        <ellipse cx="50" cy="53" rx="27" ry="27" fill="#aa754b"/><ellipse cx="50" cy="61" rx="15" ry="12" fill="#efd6b5"/><circle cx="41" cy="48" r="2" fill="#352722"/><circle cx="59" cy="48" r="2" fill="#352722"/><ellipse cx="50" cy="57" rx="4" ry="3" fill="#49352d"/><path d="M47 64q3 3 6 0" fill="none" stroke="#80563c" strokeWidth="1.5"/>
        <path d="m50 23 3 5 6 1-4 4 1 6-6-3-6 3 1-6-4-4 6-1z" fill="#d6b675"/>
      </g>}
      {type === 'penguin' && <g>
        <ellipse cx="50" cy="53" rx="27" ry="34" fill="#344c59"/><ellipse cx="50" cy="61" rx="17" ry="22" fill="#fffaf0"/><circle cx="41" cy="42" r="5" fill="#fffaf0"/><circle cx="59" cy="42" r="5" fill="#fffaf0"/><circle cx="42" cy="43" r="2" fill="#26343b"/><circle cx="58" cy="43" r="2" fill="#26343b"/><path d="m45 50 5 5 5-5z" fill="#df9b48"/><path d="m38 77 11-3-2 8-10 1zm24 0-11-3 2 8 10 1z" fill="#df9b48"/>
      </g>}
      {type === 'fox' && <g>
        <path d="m27 43-5-25 22 14m29 11 5-25-22 14" fill="#c85e36"/><path d="m29 34-2-9 11 8m33 1 2-9-11 8" fill="#f3c1a4"/><path d="M25 47 50 31l25 16-5 26-20 13-20-13z" fill="#c85e36"/><path d="M30 59q10-6 20 4 10-10 20-4l-5 14-15 10-15-10z" fill="#fff4e5"/><circle cx="41" cy="51" r="2.3" fill="#392a27"/><circle cx="59" cy="51" r="2.3" fill="#392a27"/><path d="m46 62 4-3 4 3-4 4z" fill="#49352d"/>
      </g>}
      {type === 'gift' && <g>
        <path d="M27 42h46v34H27z" fill="#a9323e"/><path d="M23 35h54v12H23z" fill="#c6484d"/><path d="M46 35h8v41h-8z" fill="#f1d58d"/><path d="M46 34q-20-1-14-12 7-10 18 12m3 0q20-1 14-12-7-10-18 12" fill="none" stroke="#d6b675" strokeWidth="6" strokeLinecap="round"/><path d="M27 52h46" stroke="#f17a72" strokeWidth="2" opacity=".55"/>
      </g>}
      {type === 'snowflake' && <g stroke="#4b8190" strokeWidth="4" strokeLinecap="round" fill="none">
        <path d="M50 22v56M26 36l48 28M26 64l48-28"/><path d="m50 22-6 7m6-7 6 7m-6 49-6-7m6 7 6-7M26 36l9 1m-9-1 3 8m45-8-9 1m9-1-3 8M26 64l9-1m-9 1 3-8m45 8-9-1m9 1-3-8"/>
      </g>}
    </svg>
  </span>
}
