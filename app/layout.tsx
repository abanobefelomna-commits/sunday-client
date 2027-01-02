// @next-codemod-ignore Cache Components adoption: this segment temporarily allows blocking.
// Remove this opt-out after verifying the segment passes validation without it.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const instant = false;

import type { Metadata, Viewport } from "next";
import { Cairo } from "next/font/google";
import SafeAnalytics from "./components/SafeAnalytics";
import { cookies, headers } from "next/headers";
import { connection } from "next/server";
import "./globals.css";
import "./styles/section-contrast.css";
import "./components/public-site/public-site-global.css";
import "./components/public-site/public-site.css";
import BibleWidget from "./components/BibleWidget";
import PwaRegister from "./components/PwaRegister";
import OnlineStatusBar from "./components/OnlineStatusBar";
import InstallPrompt from "./components/InstallPrompt";
import { LocaleProvider } from "./components/LocaleProvider";
import { ChristmasModeProvider } from "./components/ChristmasModeProvider";
import { ChristmasArtProvider } from "./components/ChristmasArt";
import { getChristmasArtManifest } from "./lib/christmas-art-server";
import { Toaster } from "sonner";
import { readChristmasTrialState } from "./lib/christmas-trial-server";
import {
  LOCALE_COOKIE,
  LOCALE_STORAGE_KEY,
  localeDirection,
  normalizeLocale,
  type Locale,
} from "./lib/locale";
import { brandFor } from "./lib/branding";
import { detectLocaleFromAcceptLanguage } from "./lib/locale-detect";

const cairo = Cairo({
  subsets: ["arabic", "latin"],
  weight: ["300", "400", "500", "600", "700", "800"],
  variable: "--font-cairo",
  display: "swap",
});

const META: Record<"ar" | "en", { title: string; description: string }> = {
  ar: {
    title: "مدارس الأحد – Sunday for Coptic Orthodox Churches",
    description:
      "مدارس الأحد – منصة الكنائس القبطية الأرثوذكسية لمتابعة الأطفال، الفصول، الحضور، الافتقاد، والأخبار في مكان واحد.",
  },
  en: {
    title: "Sunday for Coptic Orthodox Churches",
    description:
      "Sunday for Coptic Orthodox Churches: follow up children, classes, attendance, care visits, and church news in one place.",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#1e2a5a",
};

const PWA_METADATA: Pick<Metadata, "manifest" | "icons" | "appleWebApp" | "applicationName"> = {
  manifest: "/manifest.webmanifest",
  applicationName: "Sunday for Coptic Orthodox Churches",
  icons: {
    icon: [
      { url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    title: "مدارس الأحد",
    statusBarStyle: "black-translucent",
  },
};

// Deployment identity is public build metadata, not a credential. It versions
// the worker cache namespace even when a deployment reuses the same source SHA.
const pwaBuildId =
  process.env.VERCEL_DEPLOYMENT_ID ||
  process.env.VERCEL_GIT_COMMIT_SHA ||
  "local";

async function requestLocale(): Promise<Locale> {
  const cookieStore = await cookies();
  const cookieLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  if (cookieLocale) return normalizeLocale(cookieLocale);

  // First visit on a fresh browser: honour the browser language instead of
  // forcing Arabic on an English-speaking visitor. The cookie remains the
  // explicit user choice and always wins once it exists.
  const headerStore = await headers();
  return detectLocaleFromAcceptLanguage(headerStore.get("accept-language"));
}

export async function generateMetadata(): Promise<Metadata> {
  const locale = await requestLocale();
  const copy = META[locale === "en" ? "en" : "ar"];
  const brand = brandFor(locale);
  return {
    title: copy.title,
    description: copy.description,
    applicationName: brand.englishName,
    ...PWA_METADATA,
  };
}

/**
 * Runs before hydration so visitors migrating from the localStorage-only
 * implementation never see the wrong text direction while React boots.
 */
const localeBootstrap = `(function(){try{var m=document.cookie.match(/(?:^|; )${LOCALE_COOKIE}=([^;]+)/);if(m)return;var l=window.localStorage.getItem('${LOCALE_STORAGE_KEY}');if(l==='ar'){document.documentElement.lang='ar';document.documentElement.dir='rtl'}else if(l){document.documentElement.lang=l;document.documentElement.dir='ltr'}}catch(e){}})();`;

/**
 * Resolves the theme before first paint: the saved choice wins, otherwise the
 * device preference. `dark:` utilities are keyed to this attribute (see the
 * @custom-variant in globals.css), so it must exist on every page, not only on
 * pages that render the authenticated header.
 */
const themeBootstrap = `(function(){try{var t=window.localStorage.getItem('ss_theme');if(t!=='dark'&&t!=='light'){t=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}document.documentElement.setAttribute('data-theme',t)}catch(e){}})();`;

/**
 * Paints the season before hydration, so an active season never flashes the
 * normal theme first. Public pages stay excluded.
 */
const seasonalAttributes = `(function(){try{var p=location.pathname;var x=["/","/demo","/preview","/privacy","/terms","/documentation"];for(var i=0;i<x.length;i++){if(p===x[i]||p.indexOf(x[i]+"/")===0)return}var h=document.documentElement;h.setAttribute("data-christmas","true");h.setAttribute("data-season","christmas_wonderland");h.setAttribute("data-winter-phase","christmas_wonderland")}catch(e){}})();`;

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const locale = await requestLocale();
  const christmasArtManifest = getChristmasArtManifest();
  // Same rules as the public schedule endpoint, resolved directly during SSR.
  // `readChristmasTrialState()` reads the wall clock, which Cache Components
  // rejects during prerendering; defer to request time before calling it.
  await connection();
  const seasonalSchedule = readChristmasTrialState();
  return (
    <html
      lang={locale}
      dir={localeDirection(locale)}
      className={cairo.variable}
      data-scroll-behavior="smooth"
      suppressHydrationWarning
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              localeBootstrap +
              themeBootstrap +
              (seasonalSchedule.enabled ? seasonalAttributes : ""),
          }}
        />
      </head>
      <body className="antialiased min-h-screen">
        <ChristmasModeProvider initialSchedule={seasonalSchedule}>
          <ChristmasArtProvider manifest={christmasArtManifest}>
            <LocaleProvider initialLocale={locale}>
              <OnlineStatusBar />
              {children}
              <PwaRegister
                buildId={pwaBuildId}
                productionBuild={process.env.NODE_ENV === "production"}
              />
              <InstallPrompt />
              <SafeAnalytics />
              <Toaster position="top-center" richColors closeButton duration={3500} />
              <BibleWidget />
            </LocaleProvider>
          </ChristmasArtProvider>
        </ChristmasModeProvider>
      </body>
    </html>
  );
}
