# Christmas Upgrade Checklist (Neo-Brutalism + Festive Layer)

Christmas mode stays strictly opt-in per visit. It is never persisted and never applied to the public landing page (`/`).

## Shell and navigation
- [x] Toggle only on `/login` (`.christmas-mode-toggle--login`) and app navigation (`.christmas-mode-toggle--sidebar`).
- [x] Root attributes `data-christmas="true"` + `data-season="christmas"`; removed completely when off (zero trace).
- [x] Festive garland, marquee ticker, audio engine with shared mute, assistant FAB, welcome curtain.
- [x] Single capped snow `<canvas>` layer, paused when the tab is hidden, removed for `prefers-reduced-motion`.
- [x] Lazy Google Fonts loader (`Lalezar`, `Cairo`, `Bagel Fat One`) injected only while Christmas mode is active.
- [x] Public landing page styles remain untouched (`.ps-publicSite` excluded).

## Every authenticated page
- [x] App header (`.ab`) and top bar buttons (`.ib`, `.av`) get Neo-Brutalist borders and shadows.
- [x] Sidebar and mobile bottom nav (`.tb2 a`, `.nav-more`) get thick borders; active item gets gold fill + glow shadow.
- [x] Page headings and section titles use the display font (`--nb-disp`) with `Lalezar`/`Cairo` fallbacks.
- [x] Surfaces, cards, sheets, list rows and class cards share `3px` ink borders, rounded corners and offset shadows.
- [x] KPI cards rotate through sky/mint/gold/pink colors with hover lift and count-up numbers (`StatCard`).
- [x] Buttons (`.btn`, `.btn.ghost`), chips, tabs, badges, form controls, empty states, skeletons and toasts.
- [x] Touch targets ≥ 44px for icon buttons, nav links, chips, status buttons and primary/secondary buttons.
- [x] Reduced-motion disables stamp/lock/curtain/ticker/bob animations and snow.
- [x] No horizontal overflow at 360–390px widths.

## New surfaces
- [x] `/analytics` — “لوحة الكريسماس” tab built only from the existing permission-scoped analytics overview query (countdown, candy progress, class lights tree, Santa path, harvest tiles, 8-week line chart, locally persisted prep checklist).
- [x] `/follow-ups` — board view (جديد → تم الاتصال → زيارة/افتقاد → مكتمل) using `updateFollowUp`/`addFollowUpActivity`, drag + keyboard + mobile move buttons, permission-gated parent call/WhatsApp quick actions.
- [x] `/activities` — greeting card canvas maker with WhatsApp sharing + 5 offline-friendly games backed by one editable data file.

## Verification
- [x] `npm run lint`, `npx tsc --noEmit`.
- [x] `npm run test:unit` (WhatsApp normalization, tree colors, board split, phone permissions, Christmas mode/login/features).
- [x] `npx playwright test` (login vs reference at 0.5/2.5/3.5/5.5/7/9/10.5s in RTL 1440×900 & 390×844, mode off/on, roles, privacy).
- [x] Vercel production deployment Ready and `/api/version` SHA equals local `main`.
