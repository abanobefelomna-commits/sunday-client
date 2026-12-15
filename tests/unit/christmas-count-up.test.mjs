import test from "node:test";
import assert from "node:assert/strict";
import {
  formatCountUpText,
  formatCountUpToken,
  hasCountUpNumbers,
} from "../../app/lib/christmas-count-up.ts";

test("value labels are detected as count-up candidates", () => {
  assert.equal(hasCountUpNumbers("42"), true);
  assert.equal(hasCountUpNumbers("1,234"), true);
  assert.equal(hasCountUpNumbers("٨٥٪"), true);
  assert.equal(hasCountUpNumbers("89.8%"), true);
  assert.equal(hasCountUpNumbers("—"), false);
  assert.equal(hasCountUpNumbers("ABC"), false);
  assert.equal(hasCountUpNumbers(""), false);
});

test("Latin integers count up and settle on the original label", () => {
  assert.equal(formatCountUpToken("100", 0), "0");
  assert.equal(formatCountUpToken("100", 0.5), "50");
  assert.equal(formatCountUpToken("100", 1), "100");
  assert.equal(formatCountUpText("1,250", 1), "1,250");
  assert.equal(formatCountUpText("1,250", 0.8), "1,000");
});

test("decimals and fraction labels keep their punctuation and separators", () => {
  assert.equal(formatCountUpToken("12.4", 0.5), "6.2");
  assert.equal(formatCountUpText("40 / 4", 0.5), "20 / 2");
  assert.equal(formatCountUpText("89.8%", 0.5), "44.9%");
});

test("Arabic-Indic and Persian numerals stay localized while counting", () => {
  assert.equal(formatCountUpText("٨٥٪", 0.5), "٤٣٪");
  assert.equal(formatCountUpText("٨٥٪", 1), "٨٥٪");
  assert.equal(formatCountUpText("١٬٢٥٠", 0.8), "١٬٠٠٠");
  assert.equal(formatCountUpText("٨٩٫٨", 0.5), "٤٤٫٩");
  assert.equal(formatCountUpText("۱۲۳", 0.5), "۶۲");
});

test("progress is clamped and non-numeric text is left untouched", () => {
  assert.equal(formatCountUpToken("20", -2), "0");
  assert.equal(formatCountUpToken("20", 4), "20");
  assert.equal(formatCountUpText("—", 0.5), "—");
  assert.equal(formatCountUpText("A / B", 0.5), "A / B");
});
