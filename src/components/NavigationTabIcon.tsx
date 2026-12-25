import React, { useId } from 'react';

export type NavigationIconName =
  | 'dashboard' | 'analysis' | 'market' | 'radar' | 'options' | 'commodity'
  | 'assistant' | 'scalping' | 'portfolio' | 'journal' | 'codal' | 'comparison'
  | 'filters' | 'admin' | 'notifications' | 'guide' | 'profile' | 'settings';

interface NavigationTabIconProps {
  name: NavigationIconName;
  className?: string;
}

/** Compact glossy, dimensional icons for the primary Roniya navigation. */
const NavigationTabIcon: React.FC<NavigationTabIconProps> = ({ name, className = '' }) => {
  const uid = useId().replace(/:/g, '');
  const ids = {
    blue: `nav-blue-${uid}`, cyan: `nav-cyan-${uid}`,
    green: `nav-green-${uid}`, warm: `nav-warm-${uid}`,
    violet: `nav-violet-${uid}`, metal: `nav-metal-${uid}`,
    shadow: `nav-shadow-${uid}`,
  };
  const common = { stroke: '#fff', strokeOpacity: 0.62, strokeWidth: 1.15, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  const bar = (x: number, y: number, w: number, h: number, fill = `url(#${ids.blue})`) => (
    <g>
      <rect x={x + 1} y={y + 2} width={w} height={h} rx="2.4" fill="#071b49" opacity=".22" />
      <rect x={x} y={y} width={w} height={h} rx="2.4" fill={fill} stroke="#fff" strokeOpacity=".58" strokeWidth=".8" />
      <path d={`M${x + 2} ${y + 2}h${Math.max(1, w - 4)}`} stroke="#fff" strokeOpacity=".65" strokeWidth="1.1" strokeLinecap="round" />
    </g>
  );
  const orb = (cx: number, cy: number, r: number, fill = `url(#${ids.cyan})`) => (
    <g><circle cx={cx + .8} cy={cy + 1.5} r={r + .4} fill="#071b49" opacity=".24" /><circle cx={cx} cy={cy} r={r} fill={fill} stroke="#fff" strokeOpacity=".7" strokeWidth=".8" /><ellipse cx={cx - r * .28} cy={cy - r * .38} rx={r * .34} ry={r * .18} fill="#fff" opacity=".5" /></g>
  );

  let art: React.ReactNode;
  switch (name) {
    case 'dashboard':
      art = <>{bar(3, 14, 5, 10, `url(#${ids.cyan})`)}{bar(10, 9, 5, 15, `url(#${ids.green})`)}{bar(17, 4, 5, 20, `url(#${ids.warm})`)}<path d="M3 9 9 6l5 2 7-5" fill="none" stroke="#1b6cff" strokeWidth="2" strokeLinecap="round" />{orb(21, 5, 2.2, `url(#${ids.green})`)}</>;
      break;
    case 'analysis':
      art = <><path d="M4 5v17h17" fill="none" stroke="#5274a9" strokeWidth="2" strokeLinecap="round" />{bar(7, 12, 3.2, 8, `url(#${ids.green})`)}{bar(13, 7, 3.2, 13, `url(#${ids.warm})`)}{bar(19, 10, 3.2, 10, `url(#${ids.green})`)}<circle cx="13" cy="11" r="7.5" fill="none" stroke={`url(#${ids.cyan})`} strokeWidth="2.2" /><path d="m18.5 16.5 4 4" stroke="#1765ce" strokeWidth="3" strokeLinecap="round" /></>;
      break;
    case 'market':
      art = <>{bar(3, 15, 4, 8, `url(#${ids.cyan})`)}{bar(9, 11, 4, 12, `url(#${ids.cyan})`)}{bar(15, 7, 4, 16, `url(#${ids.cyan})`)}{bar(21, 3, 4, 20, `url(#${ids.cyan})`)}<path d="m3 12 7-4 5 1 8-7" fill="none" stroke="#19b95c" strokeWidth="2.3" strokeLinecap="round" /><path d="m19 2 4 0-1 4" fill="none" stroke="#19b95c" strokeWidth="2" /></>;
      break;
    case 'radar':
      art = <><circle cx="13" cy="13" r="10" fill={`url(#${ids.blue})`} stroke="#8bdcff" strokeWidth="1.2" /><circle cx="13" cy="13" r="6.8" fill="none" stroke="#7eeaff" strokeOpacity=".75" /><circle cx="13" cy="13" r="3.4" fill="none" stroke="#7eeaff" strokeOpacity=".75" /><path d="M13 13 20 5" stroke="#baff70" strokeWidth="2.4" strokeLinecap="round" /><path d="M13 13 20 5" stroke="#fff" strokeWidth=".7" strokeLinecap="round" />{orb(13, 13, 1.6, `url(#${ids.green})`)}</>;
      break;
    case 'options':
      art = <><path d="M4 4v17h19" fill="none" stroke="#627da8" strokeWidth="1.8" strokeLinecap="round" /><path d="M5 8c5 0 5 11 10 11 3 0 4-5 8-5" fill="none" stroke="#f04c58" strokeWidth="3.2" strokeLinecap="round" /><path d="M5 19c5 0 5-10 10-10 3 0 4 5 8 5" fill="none" stroke="#1dbb69" strokeWidth="3.2" strokeLinecap="round" />{orb(23, 14, 2.2, `url(#${ids.warm})`)}</>;
      break;
    case 'commodity':
      art = <><path d="m3 12 9-9 9 9-9 9Z" fill={`url(#${ids.warm})`} stroke="#fff" strokeOpacity=".75" /><path d="m3 12 9 3 9-3M12 15v6" fill="none" stroke="#a75b08" strokeOpacity=".65" /><path d="M20 5c-2 3-3 5-3 7a3 3 0 0 0 6 0c0-2-1-4-3-7Z" fill={`url(#${ids.metal})`} stroke="#fff" strokeWidth=".8" /></>;
      break;
    case 'assistant':
      art = <><circle cx="13" cy="13" r="9" fill={`url(#${ids.violet})`} stroke="#fff" strokeOpacity=".8" /><ellipse cx="10" cy="9" rx="4" ry="2" fill="#fff" opacity=".3" /><ellipse cx="13" cy="13" rx="13" ry="4.3" transform="rotate(-25 13 13)" fill="none" stroke="#59e8ff" strokeWidth="1.8" /><path d="m20 3 1-2 1 2 2 1-2 1-1 2-1-2-2-1Z" fill="#ffdb54" />{orb(5, 20, 1.3, `url(#${ids.cyan})`)}</>;
      break;
    case 'scalping':
      art = <><path d="m14 2-9 13h7l-2 8 10-14h-7Z" fill={`url(#${ids.warm})`} stroke="#fff" strokeWidth=".8" /><path d="M3 21h19" stroke="#6b82a7" strokeWidth="1.5" />{bar(17, 14, 2.5, 6, `url(#${ids.green})`)}{bar(21, 10, 2.5, 10, `url(#${ids.green})`)}</>;
      break;
    case 'portfolio':
      art = <><rect x="3" y="7" width="21" height="15" rx="3" fill={`url(#${ids.blue})`} stroke="#fff" strokeOpacity=".7" /><path d="M9 7V5.5A2.5 2.5 0 0 1 11.5 3h4A2.5 2.5 0 0 1 18 5.5V7" fill="none" stroke="#e8b34d" strokeWidth="2.2" /><path d="M7 18h4l3-4 3 2 4-6" fill="none" stroke="#ffc64b" strokeWidth="2" strokeLinecap="round" />{orb(20, 17, 1.5, `url(#${ids.green})`)}</>;
      break;
    case 'journal':
      art = <><path d="M5 3h13l3 3v16H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" fill={`url(#${ids.metal})`} stroke="#fff" strokeWidth=".8" /><path d="M18 3v4h3" fill="none" stroke="#9caec8" strokeWidth="1.2" />{bar(7, 14, 2.5, 5, `url(#${ids.green})`)}{bar(11, 11, 2.5, 8, `url(#${ids.warm})`)}{bar(15, 8, 2.5, 11, `url(#${ids.cyan})`)}<path d="M7 8h7" stroke="#7287a5" strokeWidth="1.2" /></>;
      break;
    case 'codal':
      art = <><rect x="3" y="3" width="17" height="19" rx="2.5" fill={`url(#${ids.metal})`} stroke="#fff" strokeWidth=".8" /><path d="M8 3v4h7V3M7 11h9M7 15h7" stroke="#4b75c6" strokeWidth="1.4" strokeLinecap="round" /><rect x="14" y="14" width="9" height="8" rx="2" fill={`url(#${ids.blue})`} stroke="#fff" strokeWidth=".8" />{orb(21, 15, 2, `url(#${ids.warm})`)}</>;
      break;
    case 'comparison':
      art = <><rect x="2.5" y="5" width="8" height="15" rx="2" fill={`url(#${ids.cyan})`} stroke="#fff" strokeWidth=".8" /><rect x="15.5" y="5" width="8" height="15" rx="2" fill={`url(#${ids.violet})`} stroke="#fff" strokeWidth=".8" /><path d="M5 15v-4m3 4V9m10 6v-5m3 5v-8" stroke="#fff" strokeWidth="1.2" strokeLinecap="round" /><path d="M9 12h6m-2-2 2 2-2 2" fill="none" stroke="#ffca4b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></>;
      break;
    case 'filters':
      art = <><path d="M3 4h20l-7.5 9v6l-5 2v-8Z" fill={`url(#${ids.cyan})`} stroke="#fff" strokeWidth=".9" /><path d="M6 7h14" stroke="#fff" strokeOpacity=".65" strokeWidth="1.2" /><circle cx="9" cy="17" r="1.2" fill="#fff" /><circle cx="15" cy="14" r="1.2" fill="#fff" /></>;
      break;
    case 'admin':
      art = <><rect x="3" y="4" width="20" height="17" rx="2.5" fill={`url(#${ids.blue})`} stroke="#fff" strokeWidth=".8" /><circle cx="7" cy="7.5" r="1" fill="#ff6464" /><circle cx="10" cy="7.5" r="1" fill="#ffd04d" /><circle cx="13" cy="7.5" r="1" fill="#4be28b" /><circle cx="10" cy="14" r="4" fill="none" stroke="#b8d7ff" strokeWidth="2" /><path d="M16 12h4m-4 4h4m-4 3h4" stroke="#54c8ff" strokeWidth="1.5" strokeLinecap="round" /></>;
      break;
    case 'notifications':
      art = <><path d="M6 17c1.5-2 2-3.5 2-7a5 5 0 0 1 10 0c0 3.5.5 5 2 7Z" fill={`url(#${ids.warm})`} stroke="#fff" strokeWidth=".9" /><path d="M10 19a3 3 0 0 0 6 0" fill="none" stroke="#b87917" strokeWidth="1.8" /><circle cx="20" cy="6" r="4" fill="#ef4444" stroke="#fff" strokeWidth=".8" /><path d="M20 4v2m0 1v.2" stroke="#fff" strokeWidth="1.2" strokeLinecap="round" /></>;
      break;
    case 'guide':
      art = <><path d="M3 6c4-2 7-1 10 1v15c-3-2-6-3-10-1Zm20 0c-4-2-7-1-10 1v15c3-2 6-3 10-1Z" fill={`url(#${ids.metal})`} stroke="#fff" strokeWidth=".8" /><path d="M6 10h4m-4 3h4m9-3h2m-2 3h2" stroke="#5481cf" strokeWidth="1.2" strokeLinecap="round" /><path d="M17 3v7l2-1 2 1V3Z" fill={`url(#${ids.warm})`} stroke="#fff" strokeWidth=".6" /></>;
      break;
    case 'profile':
      art = <><circle cx="13" cy="13" r="10" fill={`url(#${ids.cyan})`} stroke="#fff" strokeWidth="1" /><circle cx="13" cy="9" r="3.2" fill="#eaf7ff" /><path d="M6.5 20a6.5 6.5 0 0 1 13 0" fill="#eaf7ff" stroke="#fff" strokeWidth=".8" /></>;
      break;
    case 'settings':
      art = <><path d="m11 2 4 0 1 3 2 1 3-1 2 4-2 2v3l2 2-2 4-3-1-2 1-1 3h-4l-1-3-2-1-3 1-2-4 2-2v-3L3 9l2-4 3 1 2-1Z" fill={`url(#${ids.metal})`} stroke="#fff" strokeWidth=".8" /><circle cx="13" cy="12.5" r="4" fill="#496d9d" stroke="#d7e8ff" strokeWidth="1.4" /><circle cx="13" cy="12.5" r="1.5" fill="#d7e8ff" /></>;
      break;
    default:
      art = <>{orb(13, 13, 9)}</>;
  }

  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 26 26" className={`shrink-0 ${className}`} width="28" height="28">
      <defs>
        <linearGradient id={ids.blue} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#79c8ff"/><stop offset=".42" stopColor="#2878e8"/><stop offset="1" stopColor="#102d79"/></linearGradient>
        <linearGradient id={ids.cyan} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#8ff8ff"/><stop offset=".45" stopColor="#11b9e8"/><stop offset="1" stopColor="#0754b7"/></linearGradient>
        <linearGradient id={ids.green} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#a8ff9b"/><stop offset=".48" stopColor="#25c66d"/><stop offset="1" stopColor="#087345"/></linearGradient>
        <linearGradient id={ids.warm} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#fff18b"/><stop offset=".48" stopColor="#ffae32"/><stop offset="1" stopColor="#d65b12"/></linearGradient>
        <linearGradient id={ids.violet} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#d6b7ff"/><stop offset=".48" stopColor="#8b5cf6"/><stop offset="1" stopColor="#4c1d95"/></linearGradient>
        <linearGradient id={ids.metal} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#fff"/><stop offset=".5" stopColor="#cbd8e9"/><stop offset="1" stopColor="#7186a7"/></linearGradient>
        <filter id={ids.shadow} x="-30%" y="-30%" width="160%" height="170%"><feGaussianBlur stdDeviation="1.1"/></filter>
      </defs>
      <ellipse cx="13" cy="24" rx="8" ry="1.1" fill="#122d61" opacity=".14" filter={`url(#${ids.shadow})`} />
      {art}
    </svg>
  );
};

export default NavigationTabIcon;
