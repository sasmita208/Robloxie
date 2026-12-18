export default function HolidayGiftIllustration() {
  return <svg className="gift-illustration" viewBox="0 0 480 430" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="holiday-wine" x1="0" x2="1" y1="0" y2="1"><stop stopColor="#a63b48"/><stop offset=".55" stopColor="#8c2937"/><stop offset="1" stopColor="#6d1f2c"/></linearGradient>
      <linearGradient id="holiday-green" x1="0" x2="1" y1="0" y2="1"><stop stopColor="#39644b"/><stop offset=".55" stopColor="#28533d"/><stop offset="1" stopColor="#173829"/></linearGradient>
      <linearGradient id="holiday-gold" x1="0" x2="1"><stop stopColor="#a77c37"/><stop offset=".42" stopColor="#efd58f"/><stop offset=".68" stopColor="#d2ad60"/><stop offset="1" stopColor="#9b7335"/></linearGradient>
      <filter id="holiday-gift-shadow" x="-.35" y="-.25" width="1.8" height="1.7"><feDropShadow dx="0" dy="10" stdDeviation="8" floodColor="#38251f" floodOpacity=".22"/></filter>
    </defs>
    <g className="gift-art-box gift-art-back" filter="url(#holiday-gift-shadow)">
      <path d="m258 153 38-27 124 5-37 28z" fill="#46684d"/>
      <path d="m383 159 37-28v105l-37 27z" fill="#18382a"/>
      <path d="m258 153 125 6v104l-125-7z" fill="url(#holiday-green)"/>
      <path d="m309 155 17 1v105l-17-1z" fill="url(#holiday-gold)"/>
      <path d="m248 137 45-31 137 9-52 35z" fill="#244932"/>
      <path d="m248 137 130 10v18l-130-10z" fill="#345d43"/>
      <path d="m378 147 52-32v18l-52 32z" fill="#173728"/>
      <path d="m318 121-4-17m4 17-17-14m17 14 19-16" fill="none" stroke="#9b7335" strokeWidth="7" strokeLinecap="round"/>
      <path d="M316 121c-22-24-41-22-37-9 3 11 21 15 38 11 18 7 36 1 37-10 1-13-17-15-38 8Z" fill="url(#holiday-gold)" stroke="#a77c37" strokeWidth="1.7"/>
      <path d="M313 120c-15-14-25-16-26-9m32 8c14-15 25-16 28-8" fill="none" stroke="#fff1bd" strokeWidth="2.2" strokeLinecap="round" opacity=".85"/>
      <path d="m315 122-13 24 15-7 7 11 4-29" fill="url(#holiday-gold)" stroke="#a77c37" strokeWidth="1.5"/>
      <ellipse cx="318" cy="121" rx="7" ry="5.5" fill="#e8cd81" stroke="#a77c37" strokeWidth="1.4"/>
      <path d="m267 169 29 1m-29 7 29 1" stroke="#d8e2d4" strokeOpacity=".22" strokeWidth="2"/>
      <path d="M397 163q12 8 23 12" fill="none" stroke="#d6b675" strokeWidth="1.4"/>
      <path d="m415 171 24 4 2 29-24-4z" fill="#f2e8d2" stroke="#b4934f" strokeWidth="1.5"/>
      <circle cx="421" cy="179" r="1.8" fill="#9c773b"/><path d="m423 186 13 2m-13 5 11 2" stroke="#cbb98e" strokeWidth="1.3"/>
    </g>
    <g className="gift-art-box gift-art-front" filter="url(#holiday-gift-shadow)">
      <path d="m91 242 39-29 168 9-38 29z" fill="#b34f55"/>
      <path d="m260 251 38-29v110l-38 29z" fill="#68202c"/>
      <path d="m91 242 169 9v110l-169-8z" fill="url(#holiday-wine)"/>
      <path d="m155 245 19 1v113l-19-1z" fill="url(#holiday-gold)"/>
      <path d="m80 222 48-34 180 14-48 34z" fill="#77242f"/>
      <path d="m80 222 180 14-1 20-179-14z" fill="#96333e"/>
      <path d="m260 236 48-34-1 20-48 34z" fill="#61202a"/>
      <path d="m165 195-5-22m5 22-22-16m22 16 22-17" fill="none" stroke="#9b7335" strokeWidth="8" strokeLinecap="round"/>
      <path d="M162 196c-27-29-49-25-44-11 4 13 27 17 47 13 19 9 42 3 44-10 2-15-19-19-46 8Z" fill="url(#holiday-gold)" stroke="#a77c37" strokeWidth="1.9"/>
      <path d="M158 196c-17-17-31-18-32-9m39 7c17-17 31-18 35-8" fill="none" stroke="#fff1bd" strokeWidth="2.7" strokeLinecap="round" opacity=".9"/>
      <path d="m159 198-16 30 18-8 9 15 4-36" fill="url(#holiday-gold)" stroke="#a77c37" strokeWidth="1.6"/>
      <ellipse cx="163" cy="197" rx="8" ry="6" fill="#e9d18c" stroke="#a77c37" strokeWidth="1.5"/>
      <path d="m101 261 39 3m-39 8 32 2" stroke="#f5d6c9" strokeOpacity=".3" strokeWidth="2"/>
      <path d="m272 272 15-11v24l-15 11z" fill="#f4ead6" stroke="#b4934f" strokeWidth="1.3"/>
      <circle cx="278" cy="269" r="1.6" fill="#9c773b"/>
      <path d="M194 247v105" stroke="#fff1bd" strokeOpacity=".35" strokeWidth="1.6"/>
    </g>
  </svg>
}
