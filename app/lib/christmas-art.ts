/**
 * Expected hand-off art for the Snowy Christmas Church theme.
 *
 * Real files live in `public/images/christmas/` (`.avif`, `.webp`, `.svg`, or `.png`).
 * When a file is supplied, `ChristmasArt` loads it via `next/image` only while
 * Christmas mode is active. The optimized WebP assets also serve as the local
 * fallbacks for the sky and nativity scenes;
 * standalone decorative overlay slots collapse cleanly without 404 requests or
 * dead space while preserving their sized CSS slot geometry.
 */
export interface ChristmasArtSpec {
  baseName: string;
  src: string;
  fallback?: string;
  width: number;
  height: number;
  sizes: string;
}

export const CHRISTMAS_ART = {
  "sky-snow": {
    baseName: "sky-snow",
    src: "/images/christmas/sky-snow.webp",
    fallback: "/images/christmas/sky-snow.webp",
    width: 1920,
    height: 1080,
    sizes: "(max-width: 1023px) 100vw, 78vw",
  },
  "pine-garland": {
    baseName: "pine-garland",
    src: "/images/christmas/pine-garland.webp",
    width: 580,
    height: 300,
    sizes: "290px",
  },
  "golden-cross": {
    baseName: "golden-cross",
    src: "/images/christmas/golden-cross.webp",
    width: 200,
    height: 250,
    sizes: "100px",
  },
  "santa-sleigh-moon": {
    baseName: "santa-sleigh-moon",
    src: "/images/christmas/santa-sleigh-moon.webp",
    width: 1120,
    height: 420,
    sizes: "560px",
  },
  church: {
    baseName: "church",
    src: "/images/christmas/church.webp",
    width: 880,
    height: 620,
    sizes: "440px",
  },
  nativity: {
    baseName: "nativity",
    src: "/images/christmas/nativity.webp",
    fallback: "/images/christmas/nativity.webp",
    width: 800,
    height: 640,
    sizes: "(max-width: 1023px) 72vw, 46vw",
  },
  "snowy-trees": {
    baseName: "snowy-trees",
    src: "/images/christmas/snowy-trees.webp",
    width: 544,
    height: 380,
    sizes: "272px",
  },
  "snowman-gifts": {
    baseName: "snowman-gifts",
    src: "/images/christmas/snowman-gifts.webp",
    width: 420,
    height: 400,
    sizes: "200px",
  },
  "card-snow-edge": {
    baseName: "card-snow-edge",
    src: "/images/christmas/card-snow-edge.webp",
    width: 800,
    height: 160,
    sizes: "400px",
  },
  "pine-corners": {
    baseName: "pine-corners",
    src: "/images/christmas/pine-corners.webp",
    width: 320,
    height: 180,
    sizes: "160px",
  },
  holly: {
    baseName: "holly",
    src: "/images/christmas/holly.webp",
    width: 220,
    height: 150,
    sizes: "110px",
  },
} as const satisfies Record<string, ChristmasArtSpec>;

export type ChristmasArtName = keyof typeof CHRISTMAS_ART;
export type ChristmasArtManifest = Partial<Record<ChristmasArtName, string>>;
