import { IBM_Plex_Mono, IBM_Plex_Sans_Arabic } from "next/font/google";

export const authBodyFont = IBM_Plex_Sans_Arabic({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-auth-body",
  display: "swap",
});

export const authMonoFont = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["500"],
  variable: "--font-auth-mono",
  display: "swap",
});

export const authScreensFontVariables = [authBodyFont.variable, authMonoFont.variable].join(" ");
