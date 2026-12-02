/**
 * verify:apps font checks in Chromium, through checkPage: the check judges the faces the page loaded
 * on its own. Inter declared but used by no text fails (the check never forces it); IBM Plex Mono that
 * no text uses is force-loaded and passes as available, not rendered; IBM Plex Mono rendered only at 500
 * and 600 passes when those faces and the forced regular face come from the package. Byte copies of the package's
 * fonts pass only when the winning @font-face rule sits in a copy of the package's fonts.css, followed
 * through @import; text-measure's fonts.css loaded last (the sequence-renderer fixture's order) fails.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CONTEXT_OPTIONS, LAUNCH_OPTIONS } from "../scripts/lib/capture.ts";
import { loadPlaywright } from "../scripts/lib/playwright.ts";
import { DESIGN_SYSTEM_ROOT } from "../scripts/lib/registry.ts";
import { type Assertion, trackResponses } from "../scripts/lib/verify/assertions.ts";
import { fontSourceJudge } from "../scripts/lib/verify/font-source.ts";
import { checkPage } from "../scripts/lib/verify/page-checks.ts";
import { loadBuildValues } from "../scripts/lib/verify/tokens.ts";
import { browserSkip, FIXTURES, FONT_DIR, fixtureApp, MIRROR } from "./verify-support.ts";

const PORT = 46964;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const TEXT_MEASURE_CSS = join(MIRROR, "codecaine/core/canvas/packages/text-measure/fonts.css");
const DECISION_20 = "the winning @font-face rule is not in the design-system package's fonts.css (decision 20)";
const values = loadBuildValues(DESIGN_SYSTEM_ROOT);

describe.skipIf(Boolean(browserSkip))("font checks in Chromium", () => {
  let scratch: string;
  /** /copy/...: byte copies of the package's fonts.css and font files, and of text-measure's fonts.css, as a build in the run's temp dir holds them. */
  let copies: string;
  let server: ReturnType<typeof Bun.serve>;
  let browser: any;

  // TODO(port:A-CALLBACK): beforeAll callback: convertible: no await or throw in try, no runner in reach, no returned Promise
  beforeAll(async () => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), "ds-verify-fonts-browser-")));
    copies = join(scratch, "copy");
    mkdirSync(join(copies, "design-system/css"), { recursive: true });
    copyFileSync(join(DESIGN_SYSTEM_ROOT, "css/fonts.css"), join(copies, "design-system/css/fonts.css"));
    cpSync(join(DESIGN_SYSTEM_ROOT, "fonts"), join(copies, "design-system/fonts"), { recursive: true });
    // text-measure's woff2 files are byte-identical to the package's (decision 20): only the stylesheet differs.
    // The fonts are always copied, so the pages that use another package's files run without the mirror.
    cpSync(join(DESIGN_SYSTEM_ROOT, "fonts"), join(copies, "text-measure/fonts"), { recursive: true });
    if (existsSync(TEXT_MEASURE_CSS)) copyFileSync(TEXT_MEASURE_CSS, join(copies, "text-measure/fonts.css"));
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: PORT,
      fetch(request) {
        const { pathname } = new URL(request.url);
        const file = diskPath(pathname);
        return file && existsSync(file) ? new Response(Bun.file(file)) : new Response("not found", { status: 404 });
      },
    });
    browser = await loadPlaywright(MIRROR).chromium.launch(LAUNCH_OPTIONS);
  });
  // TODO(port:A-CALLBACK): afterAll callback: convertible: no await or throw in try, no runner in reach, no returned Promise
  afterAll(async () => {
    await browser?.close();
    server?.stop(true);
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  });

  /** /fonts/<file> is the package's fonts/ (FONT_DIR), /ds/<path> the package itself, /copy/<path> the copies, /fonts-*.html or .css a fixture. */
  function diskPath(pathname: string): string | null {
    if (pathname.startsWith("/fonts/")) return join(FONT_DIR!, pathname.slice("/fonts/".length));
    if (pathname.startsWith("/ds/")) return join(dirname(FONT_DIR!), pathname.slice("/ds/".length));
    if (/^\/fonts-[a-z-]+\.css$/.test(pathname)) return join(FIXTURES, pathname.slice(1));
    if (pathname.startsWith("/copy/")) return join(copies, pathname.slice("/copy/".length));
    if (/^\/fonts-[a-z-]+\.html$/.test(pathname)) return join(FIXTURES, pathname.slice(1));
    return null;
  }

  const fontSource = () =>
    fontSourceJudge({
      packageDirs: [dirname(FONT_DIR!)],
      buildFontsDir: join(DESIGN_SYSTEM_ROOT, "fonts"),
      buildFontsCss: join(DESIGN_SYSTEM_ROOT, "css/fonts.css"),
      copyDirs: [copies],
      diskPath: (url) => (url.startsWith(`${ORIGIN}/`) ? diskPath(new URL(url).pathname) : null),
    });

  // TODO(port:A-CALLBACK): fonts: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
  /** The font assertions checkPage makes on a fixture page, by id. */
  async function fonts(page: string): Promise<Record<string, Pick<Assertion, "status" | "message">>> {
    const context = await browser.newContext(CONTEXT_OPTIONS);
    try {
      const tab = await context.newPage();
      const responses = trackResponses(tab);
      await tab.goto(`${ORIGIN}/${page}.html`);
      const assertions = await checkPage(tab, { app: fixtureApp({ shell: false }), values, responses, fontSource: fontSource() });
      return Object.fromEntries(assertions.filter((a) => a.id.startsWith("font: ")).map((a) => [a.id, { status: a.status, message: a.message }]));
    } finally {
      await context.close();
    }
  }

  // TODO(port:A-CALLBACK): test callback: convertible: no await or throw in try, no runner in reach, no returned Promise
  test("declared fonts no text uses: Inter fails (never forced); IBM Plex Mono is forced and passes as available, not rendered", async () => {
    expect(await fonts("fonts-unrendered")).toEqual({
      "font: Inter": { status: "fail", message: expect.stringMatching(/^regular face of Inter: none loaded by the page before the check \(400 normal unloaded\)/) },
      "font: IBM Plex Mono": { status: "pass", message: expect.stringMatching(new RegExp(`^available, not rendered on this route: regular face loaded from ${ORIGIN}/fonts/IBMPlexMono-Regular\\.woff2`)) },
    });
  }, 30_000);

  // TODO(port:A-CALLBACK): test callback: convertible: no await or throw in try, no runner in reach, no returned Promise
  test("IBM Plex Mono rendered only at 500 and 600 from the package: the check forces the regular face and passes", async () => {
    expect(await fonts("fonts-mono-other-faces")).toEqual({
      "font: Inter": { status: "pass", message: expect.stringMatching(/^regular face loaded from /) },
      "font: IBM Plex Mono": {
        status: "pass",
        message: `renders only in faces 500 normal, 600 normal, each from the package; regular face loaded when the check forced it from ${ORIGIN}/fonts/IBMPlexMono-Regular.woff2 (the package's fonts/ (${FONT_DIR}))`,
      },
    });
  }, 30_000);

  // TODO(port:A-CALLBACK): test callback: convertible: no await or throw in try, no runner in reach, no returned Promise
  test("IBM Plex Mono rendered only at 500 and 600, the 600 face declared outside the package's fonts.css: fails naming the face", async () => {
    expect((await fonts("fonts-mono-other-faces-elsewhere"))["font: IBM Plex Mono"]).toEqual({
      status: "fail",
      message: `the 600 normal face loads from ${join(copies, "design-system/fonts/IBMPlexMono-SemiBold.woff2")}: ${DECISION_20}: it is in an inline <style> or a constructed stylesheet; IBM Plex Mono renders on this route only in faces other than the regular one (faces 500 normal loaded, 600 normal loaded)`,
    });
  }, 30_000);

  // TODO(port:A-CALLBACK): test callback: convertible: no await or throw in try, no runner in reach, no returned Promise
  test("a script FontFace at 600 over the package's 600 face, the package URL preloaded: fails, its source cannot be attributed", async () => {
    expect((await fonts("fonts-mono-script-face"))["font: IBM Plex Mono"]).toEqual({
      status: "fail",
      message: expect.stringMatching(
        /^the 600 normal face of IBM Plex Mono has 2 FontFace objects in document\.fonts but 1 active readable @font-face rule: one is a face added from script or an unreadable stylesheet, so its source cannot be attributed to the package; IBM Plex Mono renders on this route only in faces other than the regular one \(faces 600 normal loaded(, 600 normal loaded)?\)$/,
      ),
    });
  }, 30_000);

  // TODO(port:A-CALLBACK): test callback: convertible: no await or throw in try, no runner in reach, no returned Promise
  test("another package's face declared as \"ibm plex mono\" fails at 600 and at 400: family names match case-insensitively", async () => {
    const semibold = join(copies, "text-measure/fonts/IBMPlexMono-SemiBold.woff2");
    expect((await fonts("fonts-mono-lowercase-semibold"))["font: IBM Plex Mono"]).toEqual({
      status: "fail",
      message: `the 600 normal face loads from ${semibold}: ${DECISION_20}: it is in an inline <style> or a constructed stylesheet; IBM Plex Mono renders on this route only in faces other than the regular one (faces 500 normal loaded, 600 normal loaded)`,
    });
    expect((await fonts("fonts-mono-lowercase-regular"))["font: IBM Plex Mono"]).toEqual({
      status: "fail",
      message: `the regular face loads from ${join(copies, "text-measure/fonts/IBMPlexMono-Regular.woff2")}: ${DECISION_20}: it is in an inline <style> or a constructed stylesheet`,
    });
  }, 30_000);

  describe("fix round 2: inactive rules, a face leaving during the check, unicode-range", () => {
    // TODO(port:A-CALLBACK): mono: convertible: no await or throw in try, no runner in reach, no returned Promise
    const mono = async (page: string) => (await fonts(page))["font: IBM Plex Mono"];
    const UNATTRIBUTED = "one is a face added from script or an unreadable stylesheet, so its source cannot be attributed to the package";

    // TODO(port:A-CALLBACK): test callback: it uses `mono` where the rule cannot yield an Effect, and a runner must not run inside an Effect
    test("a print-only package rule does not mask a script face from another package: 600 (a1), 400 (a2), a <link media=print> sheet (a3)", async () => {
      expect(await mono("fonts-mask-print-semibold")).toEqual({ status: "fail", message: expect.stringMatching(/^the 600 normal face of IBM Plex Mono has 2 FontFace objects in document\.fonts but 1 active readable @font-face rule: /) });
      expect(await mono("fonts-mask-print-regular")).toEqual({ status: "fail", message: `the 400 normal face of IBM Plex Mono has 2 FontFace objects in document.fonts but 1 active readable @font-face rule: ${UNATTRIBUTED}` });
      expect(await mono("fonts-mask-print-link")).toEqual({ status: "fail", message: expect.stringMatching(/^the 600 normal face of IBM Plex Mono has 2 FontFace objects in document\.fonts but 1 active readable @font-face rule: /) });
    }, 60_000);

    // TODO(port:A-CALLBACK): test callback: it uses `mono` where the rule cannot yield an Effect, and a runner must not run inside an Effect
    test("conformant pages pass: a print-only rule with another URL (c9), @import of fonts.css (c6), @import … screen (c7), fonts.css linked twice (c4)", async () => {
      for (const page of ["fonts-print-other-url", "fonts-host-import", "fonts-host-import-screen", "fonts-sheet-twice"]) {
        expect({ page, ...(await mono(page)) }).toEqual({ page, status: "pass", message: expect.stringContaining("/ds/fonts/") });
      }
    }, 60_000);

    // TODO(port:A-CALLBACK): test callback: it uses `mono` where the rule cannot yield an Effect, and a runner must not run inside an Effect
    test("a loaded script face deleted between the two readings fails (a11)", async () => {
      expect(await mono("fonts-face-removed")).toEqual({
        status: "fail",
        message: "the 400 normal face of IBM Plex Mono: a judged face left document.fonts during the check (1 loaded before, 0 after), so its source cannot be attributed to the package",
      });
    }, 30_000);

    // TODO(port:A-CALLBACK): test callback: it uses `mono` where the rule cannot yield an Effect, and a runner must not run inside an Effect
    test("an unloaded CJK-range script face does not fail a conformant page (c2); a script face with the package's URL and descriptors does (c3)", async () => {
      expect(await mono("fonts-script-cjk-range")).toEqual({ status: "pass", message: expect.stringContaining("/ds/fonts/IBMPlexMono-Regular.woff2") });
      expect(await mono("fonts-script-package-url")).toEqual({ status: "fail", message: `the 400 normal face of IBM Plex Mono has 2 FontFace objects in document.fonts but 1 active readable @font-face rule: ${UNATTRIBUTED}` });
    }, 60_000);
  });

  // TODO(port:A-CALLBACK): test callback: convertible: no await or throw in try, no runner in reach, no returned Promise
  test("byte copies declared in a copy of the package's fonts.css pass, its rules read through @import", async () => {
    const found = await fonts("fonts-copied-sheet");
    for (const family of ["Inter", "IBM Plex Mono"]) {
      expect(found[`font: ${family}`]).toEqual({ status: "pass", message: expect.stringContaining("declared in the package's fonts.css") });
    }
  }, 30_000);

  // TODO(port:A-CALLBACK): test.skipIf(!existsSync(TEXT_MEASURE_CSS)) callback: convertible: no await or throw in try, no runner in reach, no returned Promise
  test.skipIf(!existsSync(TEXT_MEASURE_CSS))("the same byte copies declared last by text-measure's fonts.css fail", async () => {
    const found = await fonts("fonts-two-sheets");
    for (const family of ["Inter", "IBM Plex Mono"]) {
      expect(found[`font: ${family}`]).toEqual({ status: "fail", message: expect.stringContaining(`${DECISION_20}: it is in ${join(copies, "text-measure/fonts.css")}`) });
    }
  }, 30_000);
});
