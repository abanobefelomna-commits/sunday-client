"use client";

import {
  createContext,
  useContext,
  useState,
  type ReactNode,
} from "react";
import Image from "next/image";
import {
  CHRISTMAS_ART,
  type ChristmasArtManifest,
  type ChristmasArtName,
  type ChristmasArtSpec,
} from "../lib/christmas-art";
import { useChristmasModeOptional } from "./ChristmasModeProvider";

const ChristmasArtManifestContext = createContext<ChristmasArtManifest | null>(null);

export function ChristmasArtProvider({
  manifest,
  children,
}: {
  manifest: ChristmasArtManifest;
  children: ReactNode;
}) {
  return (
    <ChristmasArtManifestContext.Provider value={manifest}>
      {children}
    </ChristmasArtManifestContext.Provider>
  );
}

export function useChristmasArtAvailable(name: ChristmasArtName): boolean {
  const manifest = useContext(ChristmasArtManifestContext);
  const spec = CHRISTMAS_ART[name] as ChristmasArtSpec;
  return Boolean(manifest?.[name] ?? spec.fallback);
}

/**
 * Decorative art slot for the Snowy Christmas theme. Renders only while
 * Christmas mode is active, never intercepts pointer events, stays hidden from
 * assistive tech, and avoids broken images or 404s when an optional asset file
 * in `public/images/christmas/` has not been supplied yet.
 */
export function ChristmasArt({
  name,
  className = "",
  priority = false,
}: {
  name: ChristmasArtName;
  className?: string;
  priority?: boolean;
}) {
  const christmasMode = useChristmasModeOptional();
  const manifest = useContext(ChristmasArtManifestContext);
  const [failed, setFailed] = useState(false);

  if (christmasMode?.enabled !== true) return null;

  const spec: ChristmasArtSpec = CHRISTMAS_ART[name] as ChristmasArtSpec;
  const manifestSrc = manifest?.[name];
  const src = manifestSrc ?? spec.fallback;

  if (!src || failed) {
    // Keep a zero-cost, pointer-inert sized slot anchor for layout parity when
    // the external art asset is supplied later.
    return (
      <span
        className={`xm-art xm-art--${name} xm-art--slot ${className}`.trim()}
        data-art-slot={name}
        aria-hidden="true"
      />
    );
  }

  return (
    <span
      className={`xm-art xm-art--${name} ${className}`.trim()}
      data-art-slot={name}
      aria-hidden="true"
    >
      <Image
        src={src}
        alt=""
        width={spec.width}
        height={spec.height}
        sizes={spec.sizes}
        priority={priority}
        draggable={false}
        onError={() => setFailed(true)}
      />
    </span>
  );
}
