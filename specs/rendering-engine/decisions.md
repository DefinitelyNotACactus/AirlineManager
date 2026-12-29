# Decisions: 3D/2D Rendering Engine & Read-Only Globe HUD

Companion Spec: `specs/rendering-engine/spec.md`

## D1: Raw Tree-Shaken `three` (`WebGLRenderer`) Behind `RenderRuntime` & `SceneModule`

- **Context:** The game needs a responsive 3D globe now and must later host non-map 3D screens (Aircraft Showroom, Livery Editor) without exhausting mobile Safari WebGL contexts or bloating the initial bundle.
- **Decision:** Use pinned, tree-shaken raw `three@0.188.0` (`WebGLRenderer`) behind a single-context `RenderRuntime` and scene-agnostic `SceneModule` interface under `src/renderer/runtime/`, pre-probing `canvas.getContext('webgl2')` before constructing `WebGLRenderer` so no-WebGL environments emit zero `console.error` output. Defer `WebGPURenderer` and TSL.
- **Alternatives Rejected:** `globe.gl` / `three-globe` (rigid globe-only abstractions and bundle overhead); `deck.gl` / `CesiumJS` (heavy GIS tile engines mismatched to a static game with non-map 3D screens); naive `try/catch` around `new THREE.WebGLRenderer()` (logs `console.error` before throwing, failing strict zero-error E2E and live smoke gates).
- **Trade-offs:** We own spherical, camera, and picking math in pure TypeScript (`src/renderer/math/`), gaining deterministic unit tests, tiny entry bundles, and clean future 3D scene reuse.

## D2: Align Rendering Modules Under Existing `src/renderer/` Boundary Plus `src/data/`

- **Context:** `AGENTS.md` and `eslint.config.mjs` already define `src/engine/`, `src/renderer/`, `src/persistence/`, and `src/ui/` as the four core architectural layers and enforce strict `no-restricted-imports`, `no-restricted-globals`, and `consistent-type-assertions: never` rules.
- **Decision:** Keep all 3D/2D rendering, pure math, ViewModel adaptation, shared border decoding, and Canvas2D fallback inside `src/renderer/` (`math/`, `shared/`, `runtime/`, `globe/`, `fallback/`, `types.ts`, `viewModel.ts`) with explicit ESLint sub-layer import and global-isolation rules, and place only the static `2026-12` world snapshot and attribution in `src/data/`. Keep `src/renderer/types.ts` free of `three` imports while typing `SceneMountContext` and `GlobeOverlayContext` with concrete `three` types inside `runtime/` and `globe/` to stay 100% compliant with `assertionStyle: 'never'`.
- **Alternatives Rejected:** Splitting into separate `src/render/` and `src/map/` top-level directories (diverges from `AGENTS.md` and duplicates ESLint layer config); passing `unknown` handles across `SceneMountContext` (conflicts with `consistent-type-assertions: never`); duplicating TopoJSON decoding in `globe/` and `fallback/`.
- **Trade-offs:** `src/renderer/` hosts both pure `node`-tested modules (`math/`, `types.ts`, `viewModel.ts`) and `jsdom`-tested browser modules (`runtime/`, `shared/`, `globe/`, `fallback/`), cleanly separated by Vitest projects and ESLint flat-config blocks.

## D3: Procedural Stylized Earth + Natural Earth Vector Borders Behind a `TerrainSource` Seam

- **Context:** The repository currently has no `public/` binary asset pipeline, no raw NASA raster masters, and no offline `toktx`/`ktx` encoder tooling. Checking multi-megabyte `.ktx2` textures and WASM Basis transcoders into Git during the initial rendering foundation milestone adds binary bloat, transcoder sync maintenance, and slow load/timeout failure modes.
- **Decision:** Render a clean procedural stylized Earth/Slate sphere (with bathymetry shading, static day/night terminator, Fresnel atmosphere, and 3D Natural Earth country borders decoded once in `src/renderer/shared/worldBorders.ts` from `world-atlas@2.0.2` via runtime validation without `as` casts) behind an explicit `TerrainSource` interface so progressive 2K/4K `.ktx2` PBR earth textures can drop into `TerrainOverlay` cleanly in a dedicated future assets milestone.
- **Alternatives Rejected:** Shipping uncompressed PNG/JPEG earth textures (high VRAM usage and Git bloat); bundling `.ktx2` + `public/basis/` WASM transcoders in v1 (premature asset-pipeline scope for the initial engine milestone).
- **Trade-offs:** v1 visual fidelity is stylized vector-on-sphere rather than photorealistic satellite imagery, in exchange for `0 ms` instant boot, zero binary Git bloat, and a far leaner, more reliable v1 build.

## D4: Two-Gate Split Bundle Budget in `scripts/check-bundle-size.mjs`

- **Context:** The current `scripts/check-bundle-size.mjs` caps total `dist/` JS+CSS at `150 KiB` gzipped and total uncompressed `dist/` at `500 KiB`, which prevents lazy-loading `three` and `world-atlas` (whose minified uncompressed output exceeds `500 KiB`) without relaxing startup protection.
- **Decision:** Replace the legacy `500 KiB` uncompressed cap in `scripts/check-bundle-size.mjs` with two independent gzipped code gates by parsing `dist/index.html` asset references (stripping Vite's `/AirlineManager/` base prefix): **Entry Shell** (`<= 150 KiB` gzipped) and **Lazy Renderer Chunks** (`<= 260 KiB` gzipped combined, allowing `0` lazy chunks prior to UI dynamic imports).
- **Alternatives Rejected:** Raising a single flat bundle ceiling (hides accidental `three` imports in the initial SolidJS entry chunk); adding a 25 MiB static binary asset gate before any binary assets exist.
- **Trade-offs:** Build verification parses `dist/index.html` entry references to separate eager vs. lazy chunks, guaranteeing strict startup performance without blocking lazy 3D code.

## D5: GPU-Instanced Camera-Facing Slerp Ribbons, Dual-Mode Analytic Picking & `0 fps` Idle Scheduler

- **Context:** WebGL2 clamps `gl.LINE_WIDTH` to `1 px` on most drivers, per-route meshes explode draw calls, GPU color-ID picking stalls the pipeline, perspective and orthographic renderers need consistent hit testing with proper horizon occlusion, and continuous `requestAnimationFrame` loops waste battery in a turn-based game.
- **Decision:** Render all visible routes in a single `InstancedBufferGeometry` draw call expanded perpendicular to clip-space tangent using exact R2 slerp math (antipodal-safe, constant `1.0065 R` base lift capped at `1.0900 R`, zero `uTime`/moving bubbles), run 23-segment 2D hit testing analytically in pure TypeScript (`src/renderer/math/picking.ts`) supporting both `'perspective'` and `'orthographic'` projections with sphere-horizon occlusion, and stop queueing RAF as soon as frame-rate-independent camera damping settles (`RenderScheduler`).
- **Alternatives Rejected:** `gl.LINES` (1 px driver clamp); per-route `TubeGeometry` + Three.js raycasting (draw-call and rebuild overhead); naive hemisphere culling or point-only picking (allows clicking through the perspective horizon and leaves zoomed-in gaps along routes); continuous 60 fps idle animation loops (battery/fan burn).
- **Trade-offs:** CPU picking evaluates 24 stations / 23 segments per visible route; verified via a `< 16 ms` benchmark at `2,000` routes (GPU color-ID picking can be revisited only if visible routes grow far larger).

## D6: Scoped Zero-`three` Canvas2D Fallback (`Canvas2DGlobe`)

- **Context:** Headless CI environments, older laptops, or sudden `webglcontextlost` events can leave a WebGL-only globe unusable.
- **Decision:** Ship a lightweight, zero-`three` orthographic `Canvas2DGlobe` (`src/renderer/fallback/canvas2dGlobe.ts`) implementing the exact `GlobeView` contract and reusing `src/renderer/math/*`, `src/renderer/shared/worldBorders.ts`, and `GlobeViewModel`, activated automatically on WebGL failure or context loss.
- **Alternatives Rejected:** Blocking the app with a "WebGL required" error screen (poor resilience and brittle CI); building visual shader parity in 2D (high duplicate maintenance).
- **Trade-offs:** 2D fallback renders crisp coastlines, pins, flat arcs, and catchments without 3D lighting/atmosphere, ensuring playable UX everywhere at minimal code cost.

## D7: Curated Static `2026-12` World Snapshot, Honest KPI Tagging & Smoke-Test Continuity

- **Context:** The demand engine (`PR #9`) computes live passenger boarding, spillover, and flight revenue, while Cash, Debt, Profit/Loss, and Cargo do not exist in `src/engine/` yet; additionally, `e2e/smoke.spec.ts` checks live GitHub Pages deployments for an `<h1>AirlineManager</h1>` heading and an exclusive `<footer>` build stamp matching `/^Build v\d+\.\d+\.\d+ · [0-9a-f]{7}$/`.
- **Decision:** Commit a curated static TypeScript `WorldSnapshot` (`src/data/worldSnapshot.ts`, zero runtime fetches, non-cumulative hemisphere seasonality across 12 monthly turns), wire `Revenue` and `Pax (Last Turn)` live from `DemandSnapshot`, tag the 4 non-demand KPIs with `data-preview="true"`, replace the "COMING SOON" landing page with the Globe HUD, keep `<h1>AirlineManager</h1>` in the Top Bar, and render _exclusively_ `getBuildStamp()` inside `<footer>` (keeping Bottom Dock and Attribution controls outside `<footer>`).
- **Alternatives Rejected:** Fabricating fake Cash/Cargo calculations in UI code (violates architecture boundaries and misleads players); adding an external CSV scraper script in v1 (unneeded build-time network complexity); placing dock controls inside `<footer>` (breaks live deployment `e2e/smoke.spec.ts`).
- **Trade-offs:** Non-demand KPIs remain static preview baselines until future economy/cargo milestones wire them into `src/engine/`.
