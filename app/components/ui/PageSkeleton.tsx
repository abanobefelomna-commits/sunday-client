import type { CSSProperties } from "react";

/**
 * Shared loading skeleton for route-level `loading.tsx` files.
 *
 * Uses the global `.skel` shimmer (theme aware, reduced-motion safe) and the
 * same `.pg` page container as real pages so the layout does not jump when the
 * content arrives. Purely presentational: no client code, no data.
 */
export type PageSkeletonVariant = "list" | "cards" | "detail";

const block = (height: number, extra?: CSSProperties): CSSProperties => ({
  height,
  ...extra,
});

function Heading({ withSubtitle = true }: { withSubtitle?: boolean }) {
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className="skel" style={block(14, { width: 90 })} />
      <div className="skel" style={block(34, { width: "min(260px, 70%)" })} />
      {withSubtitle ? (
        <div className="skel" style={block(14, { width: "min(360px, 90%)" })} />
      ) : null}
    </div>
  );
}

export default function PageSkeleton({
  variant = "list",
  rows = 5,
}: {
  variant?: PageSkeletonVariant;
  rows?: number;
}) {
  return (
    <div
      className="min-h-screen pb-32"
      role="status"
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">جارٍ التحميل… Loading…</span>
      <div
        aria-hidden="true"
        style={{
          height: 64,
          borderBottom: "1px solid var(--line)",
          background: "color-mix(in srgb, var(--card) 70%, transparent)",
        }}
      />
      <div className="pg" aria-hidden="true" style={{ display: "grid", gap: 18 }}>
        <Heading />

        {variant === "list" ? (
          <>
            <div className="skel" style={block(46, { borderRadius: 999 })} />
            <div style={{ display: "grid", gap: 10 }}>
              {Array.from({ length: rows }).map((_, index) => (
                <div key={index} className="skel" style={block(76, { borderRadius: 18 })} />
              ))}
            </div>
          </>
        ) : null}

        {variant === "cards" ? (
          <>
            <div className="kpi-grid">
              {Array.from({ length: 4 }).map((_, index) => (
                <div key={index} className="skel" style={block(118, { borderRadius: 18 })} />
              ))}
            </div>
            <div className="skel" style={block(220, { borderRadius: 24 })} />
            <div className="skel" style={block(160, { borderRadius: 24 })} />
          </>
        ) : null}

        {variant === "detail" ? (
          <>
            <div className="skel" style={block(150, { borderRadius: 24 })} />
            <div className="skel" style={block(240, { borderRadius: 24 })} />
          </>
        ) : null}
      </div>
    </div>
  );
}
