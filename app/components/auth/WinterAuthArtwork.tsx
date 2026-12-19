import type { SVGProps } from "react";

/**
 * Decorative seasonal SVG artwork matching the Winter Church Auth Stitch screens
 * (SignUp.html — Sunday for Coptic Orthodox Churches).
 */

export function HollyGarlandSvg(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 280 64" fill="none" aria-hidden="true" {...props}>
      <path
        d="M0 0 C50 28, 100 18, 145 8 C190 22, 235 28, 280 4 L280 0 L0 0 Z"
        fill="#15803D"
        opacity="0.22"
      />
      <path
        d="M-10 8 Q30 34 75 18 Q110 28 140 12"
        stroke="#15803D"
        strokeWidth="6"
        strokeLinecap="round"
        opacity="0.65"
      />
      <path
        d="M140 12 Q185 32 230 16 Q255 24 285 6"
        stroke="#15803D"
        strokeWidth="5"
        strokeLinecap="round"
        opacity="0.55"
      />
      <circle cx="38" cy="22" r="4.5" fill="#B91C1C" />
      <circle cx="48" cy="26" r="4" fill="#DC2626" />
      <circle cx="43" cy="16" r="3.5" fill="#991B1B" />
      <circle cx="220" cy="18" r="4" fill="#B91C1C" />
      <circle cx="229" cy="22" r="3.5" fill="#DC2626" />
    </svg>
  );
}

export function SnowmanGiftsSvg(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 180 90" fill="none" aria-hidden="true" {...props}>
      {/* Snow bank */}
      <path d="M0 72 Q45 58 95 70 Q140 78 180 65 L180 90 L0 90 Z" fill="#DBE1FF" opacity="0.7" />
      {/* Snowman */}
      <circle cx="48" cy="64" r="16" fill="#FFFFFF" stroke="#BCC7DE" strokeWidth="1.5" />
      <circle cx="48" cy="42" r="11" fill="#FFFFFF" stroke="#BCC7DE" strokeWidth="1.5" />
      <rect x="38" y="29" width="20" height="3" rx="1.5" fill="#111C2D" />
      <rect x="41" y="19" width="14" height="11" rx="2" fill="#111C2D" />
      <rect x="41" y="26" width="14" height="2.5" fill="#B91C1C" />
      <path d="M38 50 Q48 55 58 50" stroke="#B91C1C" strokeWidth="4" strokeLinecap="round" />
      <circle cx="44" cy="40" r="1.4" fill="#111C2D" />
      <circle cx="52" cy="40" r="1.4" fill="#111C2D" />
      <polygon points="48,42 55,44 48,45" fill="#D97706" />
      {/* Gift Box 1 */}
      <rect x="88" y="54" width="26" height="22" rx="3" fill="#B91C1C" />
      <rect x="98" y="54" width="6" height="22" fill="#FDE68A" />
      <rect x="88" y="62" width="26" height="5" fill="#FDE68A" />
      <circle cx="101" cy="52" r="3" fill="#FDE68A" />
      {/* Gift Box 2 */}
      <rect x="118" y="60" width="20" height="16" rx="2.5" fill="#15803D" />
      <rect x="126" y="60" width="4" height="16" fill="#FDE68A" />
      <rect x="118" y="66" width="20" height="4" fill="#FDE68A" />
      {/* Snowy Pine */}
      <polygon points="158,22 142,56 174,56" fill="#15803D" opacity="0.8" />
      <polygon points="158,14 146,38 170,38" fill="#15803D" />
      <polygon points="158,14 152,26 164,26" fill="#FFFFFF" opacity="0.85" />
    </svg>
  );
}

export function SantaSleighMoonSvg(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 180 56" fill="none" aria-hidden="true" {...props}>
      <circle cx="34" cy="26" r="16" fill="#ECF1FF" opacity="0.9" />
      <path
        d="M52 28 C85 38, 125 32, 168 18"
        stroke="#FDE68A"
        strokeWidth="1.2"
        strokeDasharray="2 3"
        opacity="0.8"
      />
      <path d="M62 24 L82 24 L86 18 L76 18 L72 14 L64 14 Z" fill="#B91C1C" />
      <path d="M60 27 L86 27" stroke="#FDE68A" strokeWidth="2" strokeLinecap="round" />
      <circle cx="104" cy="21" r="2.5" fill="#111C2D" />
      <circle cx="122" cy="18" r="2.5" fill="#111C2D" />
      <circle cx="140" cy="15" r="2.5" fill="#111C2D" />
    </svg>
  );
}

export function HollySprigSvg(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 36 28" fill="none" aria-hidden="true" {...props}>
      <path d="M18 14 C10 6, 4 10, 2 16 C8 18, 13 17, 18 14 Z" fill="#15803D" />
      <path d="M18 14 C26 6, 32 10, 34 16 C28 18, 23 17, 18 14 Z" fill="#15803D" />
      <circle cx="16" cy="14" r="3" fill="#B91C1C" />
      <circle cx="21" cy="14" r="3" fill="#DC2626" />
      <circle cx="18.5" cy="10" r="2.5" fill="#991B1B" />
    </svg>
  );
}

export function HollyCornerBannerSvg(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 96 80" fill="none" aria-hidden="true" {...props}>
      <path d="M0 0 L68 0 C45 20, 24 36, 0 56 Z" fill="#15803D" opacity="0.45" />
      <circle cx="26" cy="20" r="5" fill="#B91C1C" />
      <circle cx="34" cy="24" r="4.5" fill="#DC2626" />
      <circle cx="20" cy="27" r="4" fill="#991B1B" />
    </svg>
  );
}

export function HollyCardAccentSvg(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 48 36" fill="none" aria-hidden="true" {...props}>
      <path d="M24 18 C14 8, 6 12, 4 20 C12 22, 18 20, 24 18 Z" fill="#15803D" />
      <path d="M24 18 C34 8, 42 12, 44 20 C36 22, 30 20, 24 18 Z" fill="#15803D" />
      <circle cx="22" cy="18" r="3.5" fill="#B91C1C" />
      <circle cx="27" cy="17" r="3" fill="#DC2626" />
    </svg>
  );
}

export function HollyGiftCornerSvg({
  variant = "crimson",
  ...props
}: SVGProps<SVGSVGElement> & { variant?: "crimson" | "emerald" }) {
  const boxFill = variant === "emerald" ? "#15803D" : "#B91C1C";
  return (
    <svg viewBox="0 0 64 28" fill="none" aria-hidden="true" {...props}>
      <path d="M6 26 Q18 14 32 24" stroke="#15803D" strokeWidth="4" strokeLinecap="round" />
      <circle cx="14" cy="20" r="2.5" fill="#B91C1C" />
      <rect x="40" y="10" width="16" height="14" rx="2" fill={boxFill} />
      <rect x="46" y="10" width="4" height="14" fill="#FDE68A" />
      <rect x="40" y="15" width="16" height="3.5" fill="#FDE68A" />
    </svg>
  );
}
