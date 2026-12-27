# Screenshot render kit

Regenerates the README screenshots in `docs/assets/tabs/` — one per settings
tab per interface locale (`<tab>-<locale>.png`, 12 tabs × 11 locales) — from
the current `client.js`. Offline: no DSH app, no host build, no real profile.
Use it whenever the settings UI changes (new card, new tab, new locale, copy
edits) and the README screenshots need to follow.

## How it works

- `render.cjs` copies the repo root `client.js` here (gitignored), then
  drives headless Chrome via `playwright-core`.
- `page.html` boots the real client bundle with a faithful environment mock:
  a `__ModuleLoader__` sink and a Host locale contract
  (`register` / `bind` / `getLocale` / `subscribe`) so `?locale=` walks the
  exact production startup path (`applyUiLocale` → `EXTRA_UI_DICTS`).
- `mock.js` is the `window.fetch` stand-in: canned `config` / `models` /
  `authorized` / `mcp` / `mcp-inventory` / `skills` replies; anything else
  answers an empty object.
- For each locale the driver reads the tab bar from the DOM (`[role="tab"]`
  buttons whose ids end in `-tab-<id>`; the count is pinned by
  `EXPECTED_TABS`), clicks every tab, waits for the tab's own Host route
  where there is one (`READY_TEXT`), and screenshots the
  `[data-dsh-switchman="settings"]` element at 1000 css px wide @1x (110 PNGs
  come to about 22 MB; the same set @2x is 52 MB, which is why 1x is the
  committed format). Each tab is captured in one shot with the viewport grown
  to the element's height, so the sticky save bar rests at the bottom instead
  of being baked mid-page; content taller than 8000 css px falls back to
  2000 css px segments stitched into one PNG.
- `RENDER_OUT=<dir>` and `RENDER_SCALE=<n>` override the output directory and
  the device scale factor for size experiments; the defaults reproduce the
  committed set.
- The root `screenshots.json` is the plugin market's curated list, and a
  listed `docs/assets/tabs/<tab>-<locale>-first-screen.png` is rendered by
  the same run as the unscrolled first screen of that tab: 1000×667 css px
  (3:2), taken with the viewport exactly that tall below the element's top
  edge, so the sticky save bar rests on the bottom edge as in a real window.
  The market draws a card thumbnail in a 132×88 box and a dialog tile in a
  220×150 one and fits the lightbox inside 85vh — a full-length tab capture
  is a thin strip in all three. The READMEs keep the full captures. The run
  fails when any listed path is missing afterwards: the market silently
  drops a screenshot that does not load.
- `tab-labels.json` (written by the run) lists the tab labels per locale in
  tab-bar order: the captions of the README gallery.

## Privacy rule for the mock

**Every value in `mock.js` is invented sample data.** Nothing may be copied
from, or mirror, a real DSH profile: no tokens or other secrets, no local
path carrying a user name, no account-bound provider id. Model names are
public product names; the two provider ids are made up; the sample MCP
servers keep `env` and `headers` empty (that is where real credentials would
sit).

The values are picked so that each README's description of its own
screenshot holds — the output languages sit on the README's language under
the global scope, Dispatch reads "4/6 pools configured · 2 ranked · mode
advice", the capability ranking anchors `glm-5.3` at S and `glm-5.3-flash`
at A. Change a value, change the prose, or the other way round.

## Usage

```sh
cd docs/render-kit
npm install        # playwright-core + react/react-dom UMD, one-time
node render.cjs
```

Prerequisite: a local Chrome. The driver first tries Playwright's
`channel: 'chrome'`; if that fails, the macOS executable path
`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`. On other
systems, adjust the fallback in `render.cjs`.

Exit code is non-zero when any capture fails; details land in
`failures.json` (gitignored).

## When you touch things

- **New UI locale** — add the tag to `LOCALES` in `render.cjs` and its
  output-language tag to `OUTPUT_LANGUAGE` in `mock.js`, and link the new
  captures from the matching README. Leave the root `screenshots.json`
  alone: it is the plugin market's curated list, and the registry drops the
  whole declaration above 8 images, so it stays a fixed set of seven English
  captures — never append a new locale's paths to it.
- **New settings tab** — bump `EXPECTED_TABS`, and give the tab a
  `READY_TEXT` entry when its panel loads from a Host route (otherwise the
  shot can catch a loading state).
- **Market shots** — the list stays at seven English entries (hero + six
  tabs). A tab far taller than the market's 3:2 tile belongs in it as its
  `-first-screen` capture: name that path in `screenshots.json`, then run the
  kit; a short tab is listed as its full capture. The READMEs never link a
  first-screen file.
- **Different demo values** (watermark numbers, pool routes, catalog) — edit
  `mock.js`; keep them plausible but generic, and invented.
- This directory never ships: the package `files` allowlist in the root
  `package.json` excludes `docs/` from the npm tarball.
