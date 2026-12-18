import fs from "node:fs";
import path from "node:path";
import {
  CHRISTMAS_ART,
  type ChristmasArtManifest,
  type ChristmasArtName,
} from "./christmas-art";

const EXTENSIONS = [".avif", ".webp", ".svg", ".png"] as const;

let cachedManifest: ChristmasArtManifest | null = null;

/**
 * Discovers which optional files exist in `public/images/christmas/` on the server
 * so missing decorative overlays never emit 404 network requests in the client.
 */
export function getChristmasArtManifest(): ChristmasArtManifest {
  if (process.env.NODE_ENV === "production" && cachedManifest) {
    return cachedManifest;
  }

  const manifest: ChristmasArtManifest = {};
  const dir = path.join(process.cwd(), "public", "images", "christmas");

  try {
    const entries = new Set(fs.readdirSync(dir));
    for (const [key, spec] of Object.entries(CHRISTMAS_ART) as Array<
      [ChristmasArtName, (typeof CHRISTMAS_ART)[ChristmasArtName]]
    >) {
      for (const ext of EXTENSIONS) {
        const fileName = `${spec.baseName}${ext}`;
        if (entries.has(fileName)) {
          manifest[key] = `/images/christmas/${fileName}`;
          break;
        }
      }
    }
  } catch {
    // `public/images/christmas/` is optional; local fallbacks apply.
  }

  if (process.env.NODE_ENV === "production") {
    cachedManifest = manifest;
  }

  return manifest;
}
