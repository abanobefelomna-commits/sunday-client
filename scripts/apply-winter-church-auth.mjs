#!/usr/bin/env node
/**
 * Reproducible script to sync and verify the Winter Church Auth Pages
 * (Stitch project ID: 9170653740945233615) without touching the dashboard.
 *
 * Usage:
 *   node scripts/apply-winter-church-auth.mjs           # copy assets & verify files
 *   node scripts/apply-winter-church-auth.mjs --verify  # verify only (no writes)
 *   node scripts/apply-winter-church-auth.mjs --fetch   # re-fetch from Stitch first
 */

import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");

const args = new Set(process.argv.slice(2));
const verifyOnly = args.has("--verify");
const shouldFetch = args.has("--fetch");

const stitchRefRoot = join(repoRoot, ".stitch", "references", "winter-church-auth");
const fetchScript = join(repoRoot, "scripts", "fetch-winter-church-auth-stitch.ps1");
const publicImagesDir = join(repoRoot, "public", "images", "winter-church-auth");

// Auth images referenced by LoginHolyFamily.html, MobileLoginHolyFamily.html, and SignUp.html.
// Intentionally excludes the dashboard screenshot/HTML.
const AUTH_IMAGES = [
  "holy_family_only_manger.jpg",
  "holy_family_sheep_manger.jpg",
  "nativity_snowy_church.jpg",
  "snowy_coptic_church_night.jpg",
];

// Stitch screen files expected in the local reference cache.
const EXPECTED_STITCH_SCREENS = [
  "tailwind.config.js",
  "screens/login-holy-family/LoginHolyFamily.html",
  "screens/mobile-login-holy-family/MobileLoginHolyFamily.html",
  "screens/sign-up/SignUp.html",
];

// App files implementing the Winter Church Auth screens (dashboard is never touched).
const EXPECTED_APP_FILES = [
  "app/styles/winter-church-auth.css",
  "app/components/auth/winter-auth-fonts.ts",
  "app/components/auth/WinterAuthArtwork.tsx",
  "app/login/layout.tsx",
  "app/login/page.tsx",
  "app/login/loading.tsx",
  "app/register/layout.tsx",
  "app/register/loading.tsx",
  "app/components/auth/RegistrationExperience.tsx",
];

// Key Stitch color tokens verified from tailwind.config.js
const REQUIRED_TOKENS = [
  "#B91C1C",
  "#0F2557",
  "#D97706",
  "#FDE68A",
  "#15803D",
  "#1D4ED8",
  "#93000B",
  "#4A5D91",
  "#F0F3FF",
  "#111C2D",
  "#BCC7DE",
];

function fail(message) {
  console.error(`[winter-church-auth] ERROR: ${message}`);
  process.exit(1);
}

if (shouldFetch) {
  if (!existsSync(fetchScript)) {
    fail(`Fetch script not found: ${fetchScript}`);
  }
  console.log("[winter-church-auth] Fetching screens from Stitch project 9170653740945233615...");
  execFileSync("powershell", ["-ExecutionPolicy", "Bypass", "-File", fetchScript], {
    stdio: "inherit",
  });
}

// 1. Validate Stitch references exist
for (const relPath of EXPECTED_STITCH_SCREENS) {
  const fullPath = join(stitchRefRoot, relPath);
  if (!existsSync(fullPath)) {
    fail(
      `Missing Stitch reference: ${relPath}. Run with --fetch or execute scripts/fetch-winter-church-auth-stitch.ps1`,
    );
  }
}

// 2. Copy or verify the 4 auth images into public/images/winter-church-auth/
if (!verifyOnly) {
  mkdirSync(publicImagesDir, { recursive: true });
}

for (const filename of AUTH_IMAGES) {
  const src = join(stitchRefRoot, "images", filename);
  const dest = join(publicImagesDir, filename);

  if (!existsSync(src)) {
    fail(`Missing Stitch source image: ${src}`);
  }

  if (verifyOnly) {
    if (!existsSync(dest)) {
      fail(`Missing public image: ${dest}`);
    }
    const srcSize = statSync(src).size;
    const destSize = statSync(dest).size;
    if (srcSize !== destSize) {
      fail(`Image size mismatch for ${filename}: source=${srcSize}, public=${destSize}`);
    }
    console.log(`[winter-church-auth] OK image: public/images/winter-church-auth/${filename} (${destSize} bytes)`);
  } else {
    copyFileSync(src, dest);
    const size = statSync(dest).size;
    console.log(`[winter-church-auth] Synced image: public/images/winter-church-auth/${filename} (${size} bytes)`);
  }
}

// 3. Verify Stitch tokens appear in app/styles/winter-church-auth.css when verifying
if (verifyOnly) {
  for (const relPath of EXPECTED_APP_FILES) {
    const fullPath = join(repoRoot, relPath);
    if (!existsSync(fullPath)) {
      fail(`Missing app file: ${relPath}`);
    }
  }
  const cssContent = readFileSync(join(repoRoot, "app/styles/winter-church-auth.css"), "utf8").toUpperCase();
  for (const token of REQUIRED_TOKENS) {
    if (!cssContent.includes(token.toUpperCase())) {
      fail(`Missing Stitch design token ${token} in app/styles/winter-church-auth.css`);
    }
  }
  console.log("[winter-church-auth] All Stitch design tokens verified.");
}

console.log("[winter-church-auth] Done. Dashboard files were intentionally left untouched.");
