# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project overview

**icceval** is a web-based ICC profile evaluation tool built on the
[iccDEV](https://github.com/InternationalColorConsortium/iccDEV) C++ reference
implementation. Sibling project to **icctools** (/home/colour/code/icctools);
that one validates and inspects profiles, this one runs evaluations against them
— round-trip ΔE, PRMG interoperability, and future gamut/consistency checks.

Evaluation runs **entirely client-side** via a WASM build of IccProfLib — no
backend. iccDEV is at `/home/colour/code/iccdev` and must **not** be modified.

## Relationship to icctools

- Same iccDEV source, same Emscripten toolchain, same CSP-safe build flags.
- Different port (5174 vs icctools' 5173) so both dev servers can run together
  and both production sites can be served side-by-side on chardata.
- Shared patterns where useful (drop zone, WASM lazy-load shape, institutional
  styling) but **not** a shared npm workspace — keep the repos independent so
  each can evolve on its own deploy cadence.

## Layout

| Path | Contents |
|------|----------|
| `frontend/` | Vite + React SPA (port 5174 in dev). Loads `public/wasm/icceval.{mjs,wasm}` and calls `roundTripProfile(bytes, …) → JSON` in the browser. |
| `eval-wasm/` | Emscripten project: `eval-wrapper.cpp` + standalone `CMakeLists.txt` compiling IccProfLib sources directly. Produces `icceval.{mjs,wasm}`. |
| `scripts/build-wasm.sh` | Rebuilds the WASM, copies artifacts into `frontend/public/wasm/`, refreshes `SHA256SUMS`. `--verify` checks committed artifacts still match source. |

Both packages use ES modules (`"type": "module"`).

## Dev commands

```bash
# frontend only — evaluation runs in the browser
cd frontend
npm install          # first time
npm run dev          # http://localhost:5174
npm run build        # production build → frontend/dist/

# rebuild the WASM module after editing eval-wrapper.cpp or pulling iccDEV changes
source ~/emsdk-install/emsdk/emsdk_env.sh
scripts/build-wasm.sh
```

## eval-wasm details

`eval-wrapper.cpp` exports one embind function:

```cpp
std::string roundTripProfile(
    emscripten::val bytes,  // Uint8Array ICC bytes
    int intent,             // 0..3 (perceptual/relative/saturation/absolute)
    int gran,               // 0 = library default (17)
    bool useMpe);           // false = legacy, true = MPE tags
```

The JS side wraps this as `roundTripProfile(bytes, params)` in
`frontend/src/lib/evaluator.js` — lazy-loads the module, fetches `.mjs` glue,
and instantiates via a blob URL (same trick as icctools — sidesteps Vite's
`/public` import restriction).

### Key IccProfLib APIs used

| API | Purpose |
|-----|---------|
| `OpenIccProfile(pMem, nSize)` | Memory-buffer profile load, no FS |
| `CIccEvalCompare::EvaluateProfile(CIccProfile*, …)` | Runs sampled device grid; callbacks with deviceLab/lab1/lab2 |
| `CIccPRMG::EvaluateProfile(CIccProfile*, …)` | PRMG interoperability counts |
| `icDeltaE(labA, labB)` | ΔE computation for Compare() |
| `CIccInfo::GetRenderingIntentName(icRenderingIntent)` | Human-readable intent label |

We subclass `CIccEvalCompare` as `MinMaxEval` inside `eval-wrapper.cpp` and
accumulate min / mean / max ΔE plus the Lab coords where each max occurred,
mirroring the upstream `Tools/CmdLine/IccRoundTrip/iccRoundTrip.cpp` CLI.

### JSON output shape

```jsonc
{
  "libraryVersion": "2.3.1.7",
  "profile":    { "sizeBytes": 60960, "profileId": "68b17ea1..." },
  "params":     { "intent": "Relative Colorimetric", "intentCode": 1, "gran": 0, "useMpe": false },
  "gamut":      "Not Specified",
  "roundTrip1": { "minDE": 0.00, "meanDE": 0.12, "maxDE": 1.84, "maxLab": [L,a,b] },
  "roundTrip2": { "minDE": 0.00, "meanDE": 0.03, "maxDE": 0.41, "maxLab": [L,a,b] },
  "prmg":       { "total": 8000, "de1": 7200, "de2": 7800, "de3": 7900, "de5": 7950, "de10": 7995 }
}
```

`prmg.total` is 0 when the profile is not a device profile that PRMG can
exercise (e.g. DeviceLink); the UI hides the PRMG table in that case.

## Frontend component hierarchy

```
App.jsx                 — preloads WASM, owns profile state, top-level error
└── DropZone.jsx        — drag-and-drop + <input type=file>
└── RoundTripCard.jsx   — intent/gran/useMpe controls + Evaluate button + results
```

Each component has a co-located `*.module.css`. Global tokens are CSS custom
properties in `src/index.css` (same palette as icctools: crimson `#BF003F`
accent, Verdana on grey).

## Deployment

To be deployed on the same Lightsail box as icctools, different port (5174).
When that's set up, build + rsync follows the same shape as icctools:

```bash
cd frontend && npm run build
rsync -avz --delete dist/ chardata:/var/www/icceval/
```

nginx server block will live under `/etc/nginx/sites-available/icceval`.
