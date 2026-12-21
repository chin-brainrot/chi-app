"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
const Pure = require(path.join(ROOT, "app.js"));

describe("Frontend pure helpers", () => {
  it("pads seat numbers to 2 digits", () => {
    assert.equal(Pure.padSeat(1), "01");
    assert.equal(Pure.padSeat("5"), "05");
    assert.equal(Pure.padSeat("09"), "09");
    assert.equal(Pure.padSeat(17), "17");
    assert.equal(Pure.padSeat(45), "45");
    assert.equal(Pure.padSeat(0), "");
    assert.equal(Pure.padSeat(""), "");
  });

  it("validates email addresses", () => {
    assert.equal(Pure.isValidEmail("student@example.com"), true);
    assert.equal(Pure.isValidEmail("  s4d05@school.edu.hk "), true);
    assert.equal(Pure.isValidEmail("not-an-email"), false);
    assert.equal(Pure.isValidEmail("a@b"), false);
    assert.equal(Pure.isValidEmail(""), false);
  });

  it("safely parses and merges profile JSON even when corrupted", () => {
    const def = Pure.DEFAULT_PROFILE;
    assert.deepEqual(Pure.safeParseJSON(null, def), def);
    assert.deepEqual(Pure.safeParseJSON("{broken json", def), def);
    assert.deepEqual(Pure.safeParseJSON("[1,2,3]", def), def);
    assert.deepEqual(Pure.safeParseJSON('"string"', def), def);

    const merged = Pure.safeParseJSON(
      JSON.stringify({ className: "4D", studentName: "陳大文" }),
      def
    );
    assert.equal(merged.className, "4D");
    assert.equal(merged.studentName, "陳大文");
    assert.equal(merged.seatNumber, "");
    assert.equal(merged.email, "");
  });

  it("formats HKT timestamps cleanly", () => {
    // 2027-01-15T15:59:00Z == 2027-01-15 23:59 HKT
    const str = Pure.formatHKT("2027-01-15T15:59:00Z");
    assert.equal(str, "2027-01-15 23:59 (HKT)");
  });

  it("computes deadline status (open, late, locked)", () => {
    const dl = "2027-01-15T23:59:00+08:00";
    const before = new Date("2027-01-14T22:59:00+08:00").getTime();
    const after = new Date("2027-01-16T00:01:00+08:00").getTime();

    const sOpen = Pure.getDeadlineStatus(dl, true, before);
    assert.equal(sOpen.state, "open");
    assert.equal(sOpen.canSubmit, true);
    assert.match(sOpen.text, /剩餘 1 天 1 小時/);

    const sLate = Pure.getDeadlineStatus(dl, false, after);
    assert.equal(sLate.state, "late");
    assert.equal(sLate.canSubmit, true);
    assert.equal(sLate.isLate, true);

    const sLocked = Pure.getDeadlineStatus(dl, true, after);
    assert.equal(sLocked.state, "locked");
    assert.equal(sLocked.canSubmit, false);
  });

  it("matches class filters accurately", () => {
    assert.equal(Pure.matchesClass("", "4D"), true);
    assert.equal(Pure.matchesClass("4D,5A", "4D"), true);
    assert.equal(Pure.matchesClass("4D， 5A", "5a"), true);
    assert.equal(Pure.matchesClass("5A", "4D"), false);
    assert.equal(Pure.matchesClass("5A", ""), true);
  });

  it("computes descending JPEG quality step-down without duplicating or dropping below min", () => {
    assert.deepEqual(Pure.getQualitySteps(0.82, 0.55), [0.82, 0.7, 0.62, 0.55]);
    assert.deepEqual(Pure.getQualitySteps(0.78, 0.55), [0.78, 0.7, 0.62, 0.55]);
    assert.deepEqual(Pure.getQualitySteps(0.6, 0.55), [0.6, 0.55]);
    assert.deepEqual(Pure.getQualitySteps(0.55, 0.55), [0.55]);
  });

  it("checks PDF header and estimates page count", () => {
    const fakePdf = Buffer.from(
      "%PDF-1.4\n1 0 obj << /Type /Pages /Count 2 >> endobj\n2 0 obj << /Type /Page >> endobj\n3 0 obj << /Type /Page >> endobj\n"
    );
    assert.equal(Pure.hasPdfHeader(fakePdf), true);
    assert.equal(Pure.estimatePdfPages(fakePdf), 2);
    assert.equal(Pure.hasPdfHeader(Buffer.from("NOTAPDF")), false);
  });

  it("formats countdown strings", () => {
    assert.equal(Pure.formatCountdown(45 * 60 * 1000), "45:00");
    assert.equal(Pure.formatCountdown(90 * 60 * 1000), "01:30:00");
    assert.equal(Pure.formatCountdown(0), "00:00");
  });
});

describe("Project invariants & config", () => {
  it("keeps APP_VERSION in config.js and SW_VERSION in sw.js in sync", () => {
    const cfgCtx = { self: {} };
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, "config.js"), "utf8"), cfgCtx);
    const swSrc = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
    const m = swSrc.match(/const SW_VERSION\s*=\s*["']([^"']+)["']/);
    assert.ok(m, "SW_VERSION must exist in sw.js");
    assert.equal(cfgCtx.self.APP_CONFIG.APP_VERSION, "v1.0.4");
    assert.equal(cfgCtx.self.APP_CONFIG.APP_VERSION, m[1]);
    assert.equal(cfgCtx.self.APP_CONFIG.PROFILE_STORAGE_KEY, "chiapp_student_profile_v1");
    assert.equal(cfgCtx.self.APP_CONFIG.HARD_MAX_PDF_MB, 8);
    assert.deepEqual([...cfgCtx.self.APP_CONFIG.CLASS_OPTIONS], ["4D", "5A"]);
    assert.equal(cfgCtx.self.APP_CONFIG.CLASSICAL_12_URL, "https://chin-brainrot.github.io/quiz/");
    assert.ok(
      cfgCtx.self.APP_CONFIG.TIMER_PRESETS.some((p) => p.label === "卷二全卷" && p.minutes === 135),
      "TIMER_PRESETS must include 卷二全卷 (135 分鐘)"
    );
  });

  it("enforces light-only styling and class dropdown in HTML/CSS", () => {
    const css = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");
    const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    assert.equal(css.includes("prefers-color-scheme: dark"), false, "Dark mode media query should be removed");
    assert.equal(html.includes("prefers-color-scheme: dark"), false, "Dark mode theme-color should be removed");
    assert.match(html, /<select id="input-class"/);
  });

  it("never calls localStorage.clear() in app.js or sw.js", () => {
    for (const file of ["app.js", "sw.js"]) {
      const src = fs.readFileSync(path.join(ROOT, file), "utf8");
      const stripped = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      assert.equal(stripped.includes("localStorage.clear"), false, `${file} must never call localStorage.clear`);
    }
  });

  it("has valid manifest.json and at least 6 practical formats", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
    assert.equal(manifest.display, "standalone");
    assert.ok(manifest.icons.length >= 2);
    for (const icon of manifest.icons) {
      assert.ok(fs.existsSync(path.join(ROOT, icon.src)), `Missing icon ${icon.src}`);
    }

    const fmtCtx = { self: {} };
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, "data/formats.js"), "utf8"), fmtCtx);
    assert.ok(fmtCtx.self.FORMATS_DATA.length >= 6);
  });
});
