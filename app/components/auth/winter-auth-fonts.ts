import { Lato, Libre_Baskerville, Spline_Sans_Mono } from "next/font/google";

export const libreBaskerville = Libre_Baskerville({
  subsets: ["latin"],
  weight: ["700"],
  variable: "--font-wca-display",
  display: "swap",
});

export const lato = Lato({
  subsets: ["latin"],
  weight: ["400", "700"],
  variable: "--font-wca-body",
  display: "swap",
});

export const splineSansMono = Spline_Sans_Mono({
  subsets: ["latin"],
  weight: ["500"],
  variable: "--font-wca-mono",
  display: "swap",
});

export const winterAuthFontVariables = [
  libreBaskerville.variable,
  lato.variable,
  splineSansMono.variable,
].join(" ");
