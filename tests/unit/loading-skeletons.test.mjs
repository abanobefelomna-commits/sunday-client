import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";

const appDir = resolve("app");

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (name === "loading.tsx") out.push(full);
  }
  return out;
}

test("shared PageSkeleton imports resolve from every loading.tsx", () => {
  const files = walk(appDir).filter((file) =>
    readFileSync(file, "utf8").includes("PageSkeleton"),
  );
  assert.ok(files.length >= 14, "expected the shared skeleton to be used");
  for (const file of files) {
    const match = readFileSync(file, "utf8").match(/from "([^"]*PageSkeleton)"/);
    assert.ok(match, `${file} should import PageSkeleton`);
    const target = resolve(dirname(file), `${match[1]}.tsx`);
    assert.ok(existsSync(target), `${file} imports a missing file: ${match[1]}`);
  }
});

test("PageSkeleton exposes an accessible busy status", () => {
  const source = readFileSync("app/components/ui/PageSkeleton.tsx", "utf8");
  assert.match(source, /role="status"/);
  assert.match(source, /aria-busy="true"/);
  assert.match(source, /sr-only/);
});
