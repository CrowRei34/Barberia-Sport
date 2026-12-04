// Premium SVG product art: each perfume renders as an elegant flacon tinted
// with its own palette (art.glass / art.liquid / art.accent). Bundles render as
// a staggered trio. Refined silhouette — tapered shoulders, faceted stopper,
// gold collar, soft champagne highlights — kept as a tasteful placeholder.

function Flacon({ x = 0, y = 0, scale = 1, glass, liquid, accent, id }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <defs>
        <linearGradient id={`glass-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.18" />
          <stop offset="45%" stopColor={glass} />
          <stop offset="100%" stopColor={glass} />
        </linearGradient>
        <linearGradient id={`liq-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={liquid} stopOpacity="0.65" />
          <stop offset="100%" stopColor={liquid} />
        </linearGradient>
        <linearGradient id={`gold-${id}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor={accent} stopOpacity="0.75" />
          <stop offset="50%" stopColor="#f4e3bd" />
          <stop offset="100%" stopColor={accent} />
        </linearGradient>
        {/* Body silhouette: soft shoulders tapering into a rounded base. */}
        <path id={`shape-${id}`} d="M -64 30
          C -64 -8 -40 -14 -34 -34
          L 34 -34
          C 40 -14 64 -8 64 30
          C 64 92 40 122 0 122
          C -40 122 -64 92 -64 30 Z" />
        <clipPath id={`clip-${id}`}><use href={`#shape-${id}`} /></clipPath>
      </defs>

      {/* shadow */}
      <ellipse cx="0" cy="126" rx="66" ry="12" fill="#000" opacity="0.13" />

      {/* body */}
      <use href={`#shape-${id}`} fill={`url(#glass-${id})`} stroke={accent} strokeWidth="1.5" strokeOpacity="0.6" />
      <g clipPath={`url(#clip-${id})`}>
        {/* liquid fill */}
        <rect x="-64" y="46" width="128" height="80" fill={`url(#liq-${id})`} />
        <path d="M -64 46 Q -30 38 0 46 T 64 46 L 64 58 L -64 58 Z" fill={liquid} opacity="0.45" />
        {/* highlights */}
        <ellipse cx="-30" cy="40" rx="12" ry="52" fill="#ffffff" opacity="0.30" />
        <ellipse cx="34" cy="70" rx="6" ry="34" fill="#ffffff" opacity="0.13" />
        <path d="M -52 6 Q 0 -10 52 6" stroke="#ffffff" strokeOpacity="0.25" strokeWidth="3" fill="none" />
      </g>

      {/* gold collar */}
      <rect x="-26" y="-40" width="52" height="10" rx="3" fill={`url(#gold-${id})`} />
      {/* neck */}
      <rect x="-15" y="-58" width="30" height="20" fill={glass} stroke={accent} strokeWidth="1.2" strokeOpacity="0.6" />
      <rect x="-17" y="-62" width="34" height="7" rx="2.5" fill={`url(#gold-${id})`} />
      {/* faceted cap */}
      <path d="M -20 -62 L 20 -62 L 14 -92 Q 0 -100 -14 -92 Z" fill={`url(#glass-${id})`} stroke={accent} strokeWidth="1.2" strokeOpacity="0.7" />
      <path d="M 0 -62 L 0 -96" stroke={accent} strokeWidth="1" strokeOpacity="0.5" />
      <path d="M -20 -62 L -8 -90" stroke="#ffffff" strokeOpacity="0.3" strokeWidth="1.5" />
    </g>
  );
}

export default function BottleArt({ art = {}, isBundle = false, seed = 'p', className = '' }) {
  const glass = art.glass || '#241d17';
  const liquid = art.liquid || '#b98a2e';
  const accent = art.accent || '#e3ce9f';
  return (
    <svg viewBox="0 0 340 300" className={`bottle-art ${className}`} role="img" aria-hidden="true">
      <defs>
        <radialGradient id={`halo-${seed}`} cx="50%" cy="40%" r="62%">
          <stop offset="0%" stopColor={accent} stopOpacity="0.28" />
          <stop offset="70%" stopColor={accent} stopOpacity="0.05" />
          <stop offset="100%" stopColor={accent} stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="340" height="300" fill={`url(#halo-${seed})`} />
      {isBundle ? (
        <>
          <Flacon x={104} y={140} scale={0.6} glass={liquid} liquid={glass} accent={accent} id={`${seed}-a`} />
          <Flacon x={236} y={140} scale={0.6} glass={glass} liquid={liquid} accent={accent} id={`${seed}-b`} />
          <Flacon x={170} y={150} scale={0.78} glass={glass} liquid={liquid} accent={accent} id={`${seed}-c`} />
        </>
      ) : (
        <Flacon x={170} y={132} scale={0.98} glass={glass} liquid={liquid} accent={accent} id={seed} />
      )}
    </svg>
  );
}
