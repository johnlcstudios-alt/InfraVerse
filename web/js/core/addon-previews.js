/* Vector previews for the five add-on dashboard cards — dashboard-console
   motifs (a 3D viewport with a KPI rail and control panels), fully offline. */

const frame = (accent, inner, glow = '#4fd6c3') => `
<svg class="preview-art" viewBox="0 0 640 300" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="ap-bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#0d1a26"/><stop offset="1" stop-color="#060d15"/></linearGradient>
    <linearGradient id="ap-accent" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${accent}"/><stop offset="1" stop-color="${glow}"/></linearGradient>
    <filter id="ap-glow"><feGaussianBlur stdDeviation="9" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  </defs>
  <rect width="640" height="300" fill="url(#ap-bg)"/>
  <g stroke="${accent}" stroke-width="0.6" opacity="0.16">
    <path d="M0 60h640M0 120h640M0 180h640M0 240h640M80 0v300M160 0v300M240 0v300M320 0v300M400 0v300M480 0v300M560 0v300"/>
  </g>
  ${inner}
</svg>`;

const kpis = (accent, values) => values.map((v, i) => `
    <g>
      <rect x="${14 + i * 54}" y="16" width="48" height="34" rx="5" fill="rgba(255,255,255,.05)" stroke="${accent}" stroke-opacity=".45"/>
      <rect x="${20 + i * 54}" y="38" width="${14 + (i % 3) * 9}" height="6" rx="2" fill="${accent}" opacity="${0.45 + i * 0.15}"/>
      <rect x="${20 + i * 54}" y="22" width="26" height="4" rx="2" fill="#8fa8b8" opacity=".55"/>
    </g>`).join('');

const viewport = (accent, art) => `
  <g>
    <rect x="128" y="62" width="384" height="182" rx="8" fill="#081420" stroke="${accent}" stroke-opacity=".4"/>
    ${art}
  </g>
  <g>
    <rect x="14" y="62" width="102" height="182" rx="8" fill="rgba(255,255,255,.03)" stroke="${accent}" stroke-opacity=".22"/>
    ${[0, 1, 2, 3, 4].map(i => `
      <rect x="24" y="${78 + i * 32}" width="82" height="7" rx="3" fill="#8fa8b8" opacity="${0.3 + (i % 2) * 0.18}"/>
      <rect x="24" y="${90 + i * 32}" width="${40 + (i % 3) * 14}" height="5" rx="2" fill="${accent}" opacity=".5"/>`).join('')}
  </g>
  <g>
    <rect x="524" y="62" width="102" height="182" rx="8" fill="rgba(255,255,255,.03)" stroke="${accent}" stroke-opacity=".22"/>
    ${[0, 1, 2, 3].map(i => `
      <rect x="534" y="${76 + i * 42}" width="82" height="32" rx="5" fill="rgba(255,255,255,.04)"/>
      <rect x="540" y="${83 + i * 42}" width="34" height="5" rx="2" fill="#8fa8b8" opacity=".45"/>
      <rect x="540" y="${94 + i * 42}" width="${20 + (i % 2) * 18}" height="7" rx="3" fill="${accent}" opacity=".55"/>`).join('')}
  </g>`;

const header = (accent, label) => `
  <g>
    <rect x="14" y="6" width="${label.length * 7 + 120}" height="40" rx="8" fill="rgba(255,255,255,.04)" stroke="${accent}" stroke-opacity=".3"/>
    <circle cx="36" cy="26" r="11" fill="url(#ap-accent)" opacity=".9"/>
    <text x="56" y="30" fill="#dbe7f0" font-family="Segoe UI, sans-serif" font-size="13" font-weight="700" letter-spacing="2">${label}</text>
  </g>`;

export const ADDON_PREVIEWS = {
  parkflow: frame('#36e2c2', header('#36e2c2', 'PARKFLOW') + kpis('#36e2c2', [0, 1, 2, 3, 4]) + viewport('#36e2c2', `
    <g stroke="#36e2c2" stroke-width="1" opacity=".5">
      <path d="M150 220 320 130 490 220 320 236Z" fill="#0c1f26"/>
      <path d="M150 220 320 236 490 220" fill="none" opacity=".5"/>
    </g>
    ${[0, 1, 2, 3, 4, 5].map(i => `<rect x="${196 + i * 42}" y="${186 - (i % 2) * 8}" width="26" height="16" rx="3" fill="#17323a" stroke="#36e2c2" stroke-opacity=".45"/>`).join('')}
    <rect x="286" y="158" width="34" height="20" rx="4" fill="#2b4a56" stroke="#7df0b4" stroke-opacity=".7"/>
    <circle cx="332" cy="168" r="5" fill="#7df0b4" filter="url(#ap-glow)"/>`)),

  aquaflow: frame('#46a9ff', header('#46a9ff', 'AQUAFLOW') + kpis('#46a9ff', [0, 1, 2, 3, 4]) + viewport('#46a9ff', `
    <g>
      <rect x="290" y="110" width="96" height="104" rx="10" fill="rgba(70,169,255,.12)" stroke="#46a9ff" stroke-opacity=".6"/>
      <rect x="296" y="168" width="84" height="40" rx="6" fill="rgba(70,169,255,.55)" opacity=".8"/>
      <path d="M296 168h84v40h-84z" fill="rgba(70,169,255,.45)"/>
      <rect x="310" y="120" width="56" height="5" rx="2" fill="#8fa8b8" opacity=".5"/>
      <rect x="310" y="132" width="40" height="5" rx="2" fill="#8fa8b8" opacity=".35"/>
    </g>
    <g stroke="#46a9ff" stroke-width="2.4" opacity=".8" fill="none">
      <path d="M290 150h-58v34h44"/><path d="M386 150h56v34h-40"/>
    </g>
    <circle cx="232" cy="184" r="10" fill="#0e2430" stroke="#7db5ff" stroke-width="2"/>
    <circle cx="232" cy="184" r="4" fill="#7db5ff" filter="url(#ap-glow)"/>
    <g stroke="#8fa8b8" stroke-width="1" opacity=".35"><path d="M150 214h380"/></g>`)),

  sortflow: frame('#ffb547', header('#ffb547', 'SORTFLOW') + kpis('#ffb547', [0, 1, 2, 3, 4]) + viewport('#ffb547', `
    <g fill="none" stroke="#ffb547" stroke-width="6" opacity=".75" stroke-linecap="round">
      <path d="M160 200h140v-52h180"/>
      <path d="M440 148v52h-90"/>
    </g>
    <g fill="none" stroke="#7db5ff" stroke-width="2" opacity=".6">
      <path d="M160 200h140v-52h180"/>
      <path d="M440 148v52h-90"/>
    </g>
    ${[0, 1, 2, 3].map(i => `<rect x="${178 + i * 34}" y="${186 - (i % 2) * 6}" width="18" height="12" rx="2" fill="#c9963f" stroke="#ffd493" stroke-opacity=".6"/>`).join('')}
    <rect x="318" y="130" width="26" height="36" rx="3" fill="#122430" stroke="#7db5ff" stroke-opacity=".6"/>
    <g stroke="#ffb547" stroke-width="3" opacity=".85"><path d="M436 176l26 22"/></g>
    <g fill="#2a2413" stroke="#a47730" stroke-opacity=".8">
      <rect x="330" y="200" width="48" height="30" rx="4"/>
      <rect x="396" y="200" width="48" height="30" rx="4"/>
    </g>`)),

  frostcore: frame('#63b6ff', header('#63b6ff', 'FROSTCORE') + kpis('#63b6ff', [0, 1, 2, 3, 4]) + viewport('#63b6ff', `
    <g>
      <rect x="150" y="96" width="340" height="128" rx="8" fill="#0a1724" stroke="#63b6ff" stroke-opacity=".45"/>
      <rect x="150" y="96" width="170" height="128" rx="8" fill="rgba(47,139,255,.16)" stroke="#63b6ff" stroke-opacity=".3"/>
      <rect x="320" y="96" width="84" height="128" fill="rgba(46,230,208,.14)" stroke="#63b6ff" stroke-opacity=".3"/>
      <rect x="404" y="96" width="86" height="128" fill="rgba(255,97,114,.12)" stroke="#63b6ff" stroke-opacity=".3"/>
      <rect x="150" y="88" width="340" height="10" rx="4" fill="#14283c"/>
    </g>
    <g fill="#8fa8b8" opacity=".5">
      <rect x="164" y="112" width="46" height="5" rx="2"/><rect x="164" y="124" width="30" height="5" rx="2"/>
      <rect x="334" y="112" width="46" height="5" rx="2"/><rect x="418" y="112" width="46" height="5" rx="2"/>
    </g>
    <g fill="#b7cddb" opacity=".35">
      ${[0, 1, 2].map(r => [0, 1, 2, 3].map(c => `<rect x="${166 + c * 40}" y="${140 + r * 26}" width="28" height="16" rx="2"/>`).join('')).join('')}
    </g>
    <g stroke="#9fe8ff" stroke-width="2" opacity=".85"><path d="M330 148h74"/></g>
    <circle cx="428" cy="148" r="5" fill="#9fe8ff" filter="url(#ap-glow)"/>`)),

  solaris: frame('#a98bff', header('#a98bff', 'SOLARIS') + kpis('#a98bff', [0, 1, 2, 3, 4]) + viewport('#a98bff', `
    <g stroke="#a98bff" stroke-width="1.2" opacity=".55">
      <path d="M160 220 240 178 320 220 240 244Z" fill="#141a2c"/>
      <path d="M200 199 280 157 360 199 280 232Z" fill="#1b2140"/>
      <path d="M200 199 280 232 360 199" fill="none" opacity=".5"/>
    </g>
    <g stroke="#ffc857" stroke-width="1" opacity=".5" fill="none">
      <path d="M360 200h44v24h60"/>
      <path d="M240 244v-18h-64v-18"/>
    </g>
    <rect x="440" y="216" width="40" height="22" rx="3" fill="#122430" stroke="#63b6ff" stroke-opacity=".6"/>
    <rect x="176" y="176" width="26" height="18" rx="3" fill="#1b2140" stroke="#a98bff" stroke-opacity=".6"/>
    <circle cx="330" cy="200" r="5" fill="#ffc857" filter="url(#ap-glow)"/>
    <g stroke="#8fa8b8" stroke-width="1" opacity=".35"><path d="M150 236h380"/></g>`)),
};
