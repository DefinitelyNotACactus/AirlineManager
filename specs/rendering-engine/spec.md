# Spec: 3D/2D Rendering Engine & Read-Only Globe HUD

Feature Slug: `rendering-engine`
Depends On: `specs/demand-engine/` (PR #9, commit `41dbe21`)

## Goal

Deliver the foundational split 3D/2D rendering engine under `src/renderer/`, a curated static `2026-12` real-world snapshot under `src/data/`, and a read-only three-region SolidJS HUD under `src/ui/` wired directly to `resolveDemandTurn` (`@/engine`), replacing the placeholder "COMING SOON" landing screen at `/AirlineManager/`. Players can visually inspect global demand, catchments, routes, load factors, and spillover in 3D WebGL (with automatic zero-`three` Canvas2D fallback) while keeping the rendering runtime extensible for future overlays and 3D screens (Aircraft Showroom, Livery Editor).

## Non-Goals

- Player mutations (creating/editing routes, fares, fleets, alliances, or Brand Memory).
- Aircraft Studio, `.glb` loaders, or Livery Editor implementation (only the `RenderRuntime` / `SceneModule` seam).
- Cargo, Cash, Debt, Loan, or Profit/Loss simulation in `src/engine/` (those 4 non-demand KPIs display visibly tagged static preview baselines; `Pax (Last Turn)` and `Revenue` are live from `DemandSnapshot`).
- Binary `.ktx2` / Basis Universal PBR earth textures, regional zoom tile pyramids, or offline external dataset scrapers (terrain renders behind a `TerrainSource` seam using procedural stylized Earth + Natural Earth vector coastlines/borders in v1; binary PBR textures belong to a dedicated future assets milestone).
- Moving particles/bubbles along routes, `WebGPURenderer`, or Web Worker turn offloading.
- Runtime external network fetches (zero external CDNs, font APIs, tile servers, or third-party APIs).
- Save-file schema changes or migrations (`src/persistence/` remains untouched; zero new browser storage keys).

## Requirements

- **R1 (Module Boundaries, Strict Typing, Vitest Projects & Split Bundle Budgets):**
  - Keep `src/engine/` and `src/persistence/` untouched.
  - Organize all new code under existing repository boundaries (`src/renderer/`, `src/ui/`) plus static pure data under `src/data/`:
    - `src/data/`: static `2026-12` world snapshot (`worldSnapshot.ts`) and license attribution (`attribution.ts`); imports types only from `@/engine`; zero `three`, DOM, `solid-js`, or `world-atlas` imports.
    - `src/renderer/math/`: 100% pure TypeScript (`spherical.ts`, `cameraMath.ts`, `picking.ts`, `colors.ts`); zero `three`, DOM, `solid-js`, or `world-atlas` imports.
    - `src/renderer/types.ts` & `src/renderer/viewModel.ts`: 100% pure TypeScript engine-agnostic contracts and `DemandSnapshot` ViewModel adapter; zero `three`, DOM, `solid-js`, or `world-atlas` imports.
    - `src/renderer/shared/`: lazy-only, zero-`three` TopoJSON border decoder (`worldBorders.ts`) validated via runtime type guard or Zod (zero `as` assertions), shared by `src/renderer/globe/` and `src/renderer/fallback/`.
    - `src/renderer/runtime/`: lazy-loaded shared 3D runtime (`types.ts`, `resourceRegistry.ts`, `scheduler.ts`, `qualityTier.ts`, `createRenderRuntime.ts`); imports `three`; zero imports from `src/engine/`, `src/data/`, `src/ui/`, `src/persistence/`, `src/renderer/globe/`, `src/renderer/fallback/`, or `src/renderer/shared/`.
    - `src/renderer/globe/`: lazy-loaded 3D globe host and overlays (`types.ts`, `layersConfig.ts`, `overlayRegistry.ts`, `globeScene.ts`, `overlays/`); imports `three`, `src/renderer/runtime/`, `src/renderer/math/`, and `src/renderer/shared/`; zero imports from `src/ui/`, `src/persistence/`, `src/renderer/fallback/`, or `solid-js`.
    - `src/renderer/fallback/`: lazy-loaded zero-`three` Canvas2D orthographic fallback (`canvas2dGlobe.ts`) implementing `GlobeView`; imports `src/renderer/math/` and `src/renderer/shared/`.
    - `src/ui/`: SolidJS HUD; zero direct imports from `three`, `world-atlas`, `topojson-client`, `src/renderer/runtime/`, or `src/renderer/shared/` (loads globe strictly via dynamic `import('@/renderer/globe/globeScene')` or `import('@/renderer/fallback/canvas2dGlobe')` inside `GlobeViewport.tsx`).
  - Enforce all layer and sub-layer rules in `eslint.config.mjs` (updating `AGENTS.md` to document `src/data/` and `src/renderer/` sub-boundaries):
    - Every flat-config `no-restricted-imports` block must preserve `RELATIVE_IMPORT_PATTERN` and all parent layer restrictions.
    - Forbid `src/data/` imports in `src/engine/` and `src/persistence/`.
    - Override `languageOptions: { globals: {} }` and apply `no-restricted-globals` (blocking `window`, `document`, `navigator`, `self`, `process`, `globalThis`, `localStorage`, `sessionStorage`, `indexedDB`, `fetch`, `performance`, `Date`, `crypto`, `setTimeout`, `setInterval`, `requestAnimationFrame`) on `src/data/**`, `src/renderer/math/**`, `src/renderer/types.ts`, and `src/renderer/viewModel.ts`.
    - Honor `@typescript-eslint/consistent-type-assertions` (`assertionStyle: 'never'`) and zero source comments across all `src/` files.
  - Update `vitest.config.ts`:
    - Add `src/renderer/math/**/*.ts` and `src/renderer/viewModel.ts` to `coverage.include` and `coverage.thresholds` (`lines: 90, branches: 90, perFile: true`).
    - Keep `tests/renderer/math/**`, `tests/renderer/viewModel.test.ts`, and `tests/data/**` in the `node` `unit` project.
    - Add a `renderer-dom` Vitest project (`environment: 'jsdom'`) for `tests/renderer/{runtime,globe,shared,fallback}/**/*.test.ts` (excluding those globs from the `node` `unit` project).
  - Evolve `scripts/check-bundle-size.mjs` (`pnpm run check:size`) by replacing the legacy `500 KiB` uncompressed `dist/` cap with two independent gzipped code gates:
    - Parse `dist/index.html` `<script src>`, `<link rel="stylesheet" href>`, and `<link rel="modulepreload" href>` references, stripping Vite's `/AirlineManager/` base prefix to separate Entry Shell assets from Lazy Chunks.
    - **Entry Shell** (`dist/index.html` + entry JS/CSS): `<= 150 KiB` (`153_600` B) gzipped.
    - **Lazy Renderer Chunks** (all remaining JS/CSS files in `dist/`): `<= 260 KiB` (`266_240` B) gzipped combined (`0` lazy chunks is valid before dynamic imports are wired in `src/ui/`).

- **R2 (Pure Spherical, Arc, Camera, Projection & Analytic Picking Math — `src/renderer/math/`):**
  - Core types in `src/renderer/types.ts`: `LatLon { readonly lat: number; readonly lon: number }`, `Vec3 { readonly x: number; readonly y: number; readonly z: number }`, `CameraState { readonly lat: number; readonly lon: number; readonly zoom: number }`, `ProjectionMode = 'perspective' | 'orthographic'`, `PickResult { readonly type: 'airport' | 'route'; readonly id: string; readonly screenDistPx: number }`.
  - **Coordinate System (Aligned with `THREE.SphereGeometry` Equirectangular UVs):**
    - For $\text{lat} \in [-90^\circ, +90^\circ]$, $\text{lon} \in [-180^\circ, +180^\circ]$, radius $r > 0$:
      - $\theta = (\text{lon} + 180^\circ)\frac{\pi}{180}$, $\phi = (90^\circ - \text{lat})\frac{\pi}{180}$.
      - $x = -r\sin\phi\cos\theta$, $y = r\cos\phi$, $z = r\sin\phi\sin\theta$.
    - Inverse from unit vector $\mathbf{u} = (x, y, z)$:
      - $\text{lat} = \arcsin(\operatorname{clamp}(y, -1, 1))\frac{180}{\pi}$, $\theta_{\text{raw}} = \operatorname{atan2}(z, -x)$, $\theta = \theta_{\text{raw}} < 0 ? \theta_{\text{raw}} + 2\pi : \theta_{\text{raw}}$, $\text{lon} = \theta\frac{180}{\pi} - 180^\circ$.
    - Reference points: $(0^\circ, 0^\circ) \mapsto (+1, 0, 0)$; $(0^\circ, +90^\circ) \mapsto (0, 0, -1)$; $(0^\circ, -90^\circ) \mapsto (0, 0, +1)$; $(+90^\circ, 0^\circ) \mapsto (0, +1, 0)$; $(0^\circ, \pm 180^\circ) \mapsto (-1, 0, 0)$.
  - **Great-Circle Slerp Arc (Identical on CPU & GPU Vertex Shader):**
    - For unit vectors $\mathbf{a}, \mathbf{b}$ and $\omega = \arccos(\operatorname{clamp}(\mathbf{a}\cdot\mathbf{b}, -1, 1))$:
      - **Coincident** ($\sin\omega < 10^{-5}$ and $\mathbf{a}\cdot\mathbf{b} > 0$): suppress arc emission and record a warning in `vm.warnings`.
      - **Antipodal** ($\sin\omega < 10^{-5}$ and $\mathbf{a}\cdot\mathbf{b} < 0$): select deterministic orthogonal normal $\mathbf{n} = \operatorname{normalize}(\mathbf{a}\times\mathbf{r})$ with $\mathbf{r} = (0, 1, 0)$ if $|a_y| < 0.9$, else $(1, 0, 0)$; compute tangent $\mathbf{u} = \operatorname{normalize}(\mathbf{n}\times\mathbf{a})$ and evaluate $\mathbf{p}_{\text{base}}(t) = \cos(\pi t)\mathbf{a} + \sin(\pi t)\mathbf{u}$ (finite, unit length, never passes through the origin).
      - **General** ($\sin\omega \ge 10^{-5}$): $\mathbf{n} = (\mathbf{a}\times\mathbf{b}) / \|\mathbf{a}\times\mathbf{b}\|_2$ and $\mathbf{p}_{\text{base}}(t) = \frac{\sin((1-t)\omega)}{\sin\omega}\mathbf{a} + \frac{\sin(t\omega)}{\sin\omega}\mathbf{b}$.
    - For $t \in [0, 1]$, parallel lane rank $k$, $R = 1.0$, $\delta_{\text{lane}} = 0.0095$:
      - $\mathbf{p}_{\text{dir}}(t) = \operatorname{normalize}(\mathbf{p}_{\text{base}}(t) + k \cdot \delta_{\text{lane}} \cdot \sin(\pi t) \cdot \mathbf{n})$.
      - $h_{\text{arch}}(\omega) = \min(0.0835,\; 0.055 \cdot \omega)$ (total surface lift $0.0065 + h_{\text{arch}}(\omega) \le 0.0900$).
      - $r(t) = R \cdot \bigl(1.0065 + h_{\text{arch}}(\omega)\sin(\pi t)\bigr)$ and $\mathbf{p}(t) = r(t)\,\mathbf{p}_{\text{dir}}(t)$ (endpoints sit cleanly at $1.0065 R$, apex capped at $1.0900 R$).
  - **Camera Basis, Bounds, Motion & Dual Projection:**
    - Pitch clamp $\text{lat} \in [-82^\circ, +82^\circ]$; longitude wrap $\text{lon} \in [-180^\circ, +180^\circ)$; shortest delta $(((\text{target} - \text{cur}) + 540^\circ) \bmod 360^\circ) - 180^\circ$; zoom clamp $[0.72, 4.0]$.
    - Camera unit direction $\hat{\mathbf{c}} = \text{latLonToUnitVec3}(\text{lat}, \text{lon})$, surface-offset perspective distance $d = R + 2.25 / \text{zoom}$ ($d \in [1.5625, 4.125]$ for $\text{zoom} \in [0.72, 4.0]$, preserving $d = 3.25$ at $\text{zoom} = 1.0$ and keeping $z_{\text{cam}} \ge 0.4725 > 0.1$ above the $1.0900 R$ route apex ceiling), camera position $\mathbf{E} = d\,\hat{\mathbf{c}}$ looking at $(0, 0, 0)$ with world up $\mathbf{W} = (0, 1, 0)$:
      - $\mathbf{f} = -\hat{\mathbf{c}}$, $\mathbf{r} = \operatorname{normalize}(\mathbf{f} \times \mathbf{W})$, $\mathbf{u} = \mathbf{r} \times \mathbf{f}$.
      - View-space coordinates for world point $\mathbf{p}$: $v_x = \mathbf{p}\cdot\mathbf{r}$, $v_y = \mathbf{p}\cdot\mathbf{u}$, $v_z = \mathbf{p}\cdot\hat{\mathbf{c}}$.
    - **`'perspective'` projection** (shared by `GlobeScene` and `pickEntity`, vertical FOV $38^\circ$, near $0.1$, far $100$, viewport $W \times H$):
      - $z_{\text{cam}} = d - v_z$ (culled if $z_{\text{cam}} \le 0.1$); $s = \tan(19^\circ)$, $a = W / H$.
      - $x_{\text{ndc}} = v_x / (z_{\text{cam}} \cdot s \cdot a)$, $y_{\text{ndc}} = v_y / (z_{\text{cam}} \cdot s)$, $s_x = (x_{\text{ndc}} + 1) \cdot W / 2$, $s_y = (1 - y_{\text{ndc}}) \cdot H / 2$.
      - Sphere-horizon occlusion check: let $\mathbf{w} = \mathbf{p} - \mathbf{E}$, $t_{\text{closest}} = \operatorname{clamp}(-(\mathbf{E}\cdot\mathbf{w}) / (\mathbf{w}\cdot\mathbf{w}), 0, 1)$; visible iff $\|\mathbf{E} + t_{\text{closest}}\mathbf{w}\|_2 \ge R - 10^{-4}$.
    - **`'orthographic'` projection** (shared identically by `Canvas2DGlobe` and `pickEntity`):
      - Screen globe radius $\rho = \min(W, H) \cdot 0.36 \cdot \text{zoom}$; $s_x = W / 2 + v_x \cdot \rho$, $s_y = H / 2 - v_y \cdot \rho$.
      - Visible iff $v_z \ge 0$ or $\sqrt{v_x^2 + v_y^2} \ge R - 10^{-4}$.
    - Damping & fly-to:
      - Velocity units are `deg/s`, decaying via frame-rate-independent exponential law $v \leftarrow v \cdot \exp(-8 \cdot \Delta t_{\text{sec}})$; damping stops when $|\dot{\text{lat}}| < 0.015\text{ deg/s}$ and $|\dot{\text{lon}}| < 0.015\text{ deg/s}$.
      - Fly-to snaps when $|\Delta\text{lat}| < 0.05^\circ$, $|\Delta\text{lon}| < 0.05^\circ$, $|\Delta\text{zoom}| < 0.005$.
      - `reducedMotion === true` snaps `focusView` in 1 frame with zero damping.
  - **Pure CPU Analytic Picking (`pickEntity`):**
    - Accepts `projectionMode: ProjectionMode`, camera, viewport size, pointer coords, pointer type (`'mouse' | 'touch'`), and visible airports/routes.
    - Projects visible airports first (`hitRadiusPx = 12` mouse / `18` touch).
    - Projects $24$ uniform slerp stations ($t_i = i / 23$) per visible route and measures minimum 2D point-to-segment Euclidean distance across the $23$ consecutive segments whose endpoints are both visible (`hitRadiusPx = 9` mouse / `15` touch).
    - Deterministic tie-break: `airport` > `route` > smallest `screenDistPx` > `compareUtf16(idA, idB)`.

- **R3 (Shared Contracts & Pure `DemandSnapshot` ViewModel Adapter — `src/renderer/types.ts`, `src/renderer/viewModel.ts`):**
  - Keep display metadata (`AirportDisplayMeta`, `RegionDisplayMeta`, `AirlineDisplayMeta`, `PreviewKpiBaseline`) outside `DemandEngineInput` inside `WorldSnapshot`:
    - `{ asOf, startYear, startMonthIndex, playerAirlineId, demandInput, airportsMeta, regionsMeta, airlinesMeta, previewBaseline }`.
  - Concrete engine-agnostic contracts in `src/renderer/types.ts`:
    - `OverlayId = 'terrain' | 'borders' | 'catchments' | 'odDemand' | 'routes' | 'airports' | 'atmosphere'`.
    - `OverlayDescriptor { readonly id: string; readonly label: string; readonly order: number; readonly defaultVisible: boolean; readonly toggleable: boolean }`.
    - `GlobeFilters { readonly airlineId: string | 'ALL'; readonly cabinClass: CabinClass | 'ALL'; readonly spillOnly: boolean; readonly terrainPreset: 'earth' | 'slate' }`.
    - `SelectionEntity = { readonly type: 'airport'; readonly id: string } | { readonly type: 'route'; readonly id: string }`.
    - `GlobeRenderState { readonly filters: GlobeFilters; readonly selected: SelectionEntity | null; readonly hovered: SelectionEntity | null; readonly visibility: Readonly<Record<string, boolean>> }`.
    - `GlobeView`: `{ readonly engineKind: 'webgl' | 'canvas2d'; getOverlays(): readonly OverlayDescriptor[]; setViewModel(vm: GlobeViewModel): void; setRenderState(state: GlobeRenderState): void; focusView(target: CameraState, instant?: boolean): void; setOverlayVisible(overlayId: string, visible: boolean): void; onSelect(cb): () => void; onHover(cb): () => void; onRenderActivity(cb): () => void; onStatusMessage(cb): () => void; dispose(): void }` (`setRenderState` syncs all state including `state.visibility`, while `setOverlayVisible` updates a single overlay entry in place and invalidates the scheduler identically in both `GlobeScene` and `Canvas2DGlobe`).
    - Camera presets exported as constants: `CAMERA_PRESET_GLOBAL = { lat: 18, lon: -20, zoom: 1.0 }` (initial boot view), `CAMERA_PRESET_BRAZIL = { lat: -15, lon: -42, zoom: 2.6 }`, and inspector focus zoom `2.4`.
  - `buildGlobeViewModel(world, snapshot, turnNumber)` produces a deterministic `GlobeViewModel`:
    - Sort `airports` (`id`), `routes` (`id`), `bridges` (`regionId|airportId`), and `airlineIds` via `compareUtf16` from `@/engine`; sort `odChords` by `potentialDemand DESC` with `compareUtf16(regionAId|regionBId)` tie-break.
    - Derive airport `regionIds` from `world.demandInput.groundBridges` (sorted via `compareUtf16`); `isPureAirsideHub = regionIds.length === 0`; exclude `active === false` airports from rendered pins.
    - Compute airport `boardedTotal` and `spilledTotal` as bidirectional passenger throughput: sum `passengersBoarded` and `spilledDemand` across all `FlightCabinSnapshot` entries where `originAirportId === airport.id || destinationAirportId === airport.id`.
    - Group `snapshot.flightCabins` N:1 onto directed `FlightEdge`s: aggregate `'ALL'` totals (`seatsOffered`, `passengersBoarded`, `spilledDemand`, `revenue`, `loadFactor = seatsOffered > 0 ? passengersBoarded / seatsOffered : 0`), populate `cabinMask` bitmask (`economy` bit `0`, `premium_economy` bit `1`, `business` bit `2`, `first` bit `3`), and store per-cabin `CabinSliceVM` records (`route.cabins[cabin]`). When `filters.cabinClass !== 'ALL'`, route visibility, load-factor color, spillover badge, and inspector figures read from `route.cabins[filters.cabinClass]`.
    - Fan parallel directed routes by undirected endpoint pair key (`compareUtf16(origin, dest) <= 0 ? origin|dest : dest|origin`), sorted by `route.id` via `compareUtf16`, assigning `laneRank = idx - (count - 1) / 2`, `archHeight = min(0.0835, 0.055 * omega)`, and `apexRadius = 1.0065 + archHeight`.
    - Route color ramp: `spilledDemand > 0 || loadFactor >= 0.95` -> `0xf43f5e`; `loadFactor >= 0.75` -> `0xfbbf24`; else `0x38bdf8`.
    - Aggregate `snapshot.odMarkets` by undirected region pair (`regionAId < regionBId` via `compareUtf16`, summing `potentialDemand`, `boardedDemand`, `spilledDemand`, `doNotFlyDemand` across `A -> B` and `B -> A` so symmetric chords never overlap). Cap global `odChords` to top `25` ordered by `potentialDemand DESC`, tie-broken by `compareUtf16(idA, idB)`; retain full undirected lookup so up to `12` top chords touching a selected airport's `regionIds` can highlight on selection.
    - Compute live player KPIs (`playerBoardedTotal`, `playerRevenueTotal`, `playerSpilledTotal`) by summing `FlightCabinSnapshot` entries where `airlineId === world.playerAirlineId`.
    - Suppress coincident-endpoint route arcs and record a calm diagnostic warning in `vm.warnings`.

- **R4 (Shared Lazy 3D Runtime — `src/renderer/runtime/`):**
  - Expose concrete `three`-typed `RenderRuntime`, `SceneModule`, `SceneMountContext` (`renderOnce(scene: THREE.Scene, camera: THREE.Camera): void`, zero `unknown` handles), `RenderScheduler`, `ResourceRegistry`, and `QualityTier` (`'low' | 'medium' | 'high'`).
  - **Zero-error WebGL2 pre-probe:** `createRenderRuntime` acquires a WebGL2 context via `canvas.getContext('webgl2', contextAttrs)` **before** invoking `new THREE.WebGLRenderer(...)`. If `getContext('webgl2', ...)` returns `null`, it returns `{ ok: false, reason: 'webgl-unavailable' }` cleanly without calling `new THREE.WebGLRenderer()` (preventing Three.js from logging `console.error` in no-WebGL browsers or CI). When non-null, it passes `{ canvas, context }` into `new THREE.WebGLRenderer(...)` (or an optional typed `rendererFactory` option for deterministic Vitest tests).
  - Maintain at most **one** `WebGLRenderer` per runtime lifetime; re-parent `<canvas>` when attaching another `SceneModule`.
  - Cap pixel ratio at `Math.min(window.devicePixelRatio || 1, qualityTier === 'low' ? 1.5 : 2)` and use `performance.now()` (never deprecated `THREE.Clock`).
  - Demand-driven `0 fps` idle `RenderScheduler`: stops queueing `requestAnimationFrame` once camera motion/damping settles, pauses on `document.visibilitychange`, and exposes `isIdle()` and `onStateChange(active)`.
  - Idempotent LIFO `ResourceRegistry` disposes all tracked geometries, materials, textures, and listeners on scene unmount or runtime disposal.
  - Handle `webglcontextlost` (`event.preventDefault()`, cancel RAF, set `contextLost = true`, notify listeners so `GlobeViewport` mounts `Canvas2DGlobe`) and `webglcontextrestored`.

- **R5 (Shared Border Decoder, Modular 3D Globe Overlays & Scoped Canvas2D Fallback — `src/renderer/shared/`, `src/renderer/globe/`, `src/renderer/fallback/`):**
  - `src/renderer/shared/worldBorders.ts` (zero `three`, zero `as` casts): validates `world-atlas@2.0.2/countries-110m.json` via runtime type guard or Zod, extracts border line segments via `topojson-client`, and caches 3D unit-sphere segment pairs (skipping degenerate pairs; converting each TopoJSON segment directly to 3D unit vectors eliminates $\pm 180^\circ$ antimeridian streaks).
  - `src/renderer/globe/types.ts` defines concrete `GlobeOverlayContext` (`root: THREE.Group`, `scheduler: RenderScheduler`, `resources: ResourceRegistry`) and `GlobeOverlay` (`descriptor`, `mount`, `update`, `setVisible`, `dispose`). `GlobeScene` implements both `SceneModule` and `GlobeView` plus `registerOverlay(overlay: GlobeOverlay): void`.
  - Built-in overlay table (`layersConfig.ts`) with monotonic radius separation:

| Overlay ID   | Label        | `order` | `defaultVisible` | `toggleable` | Radius                  | `renderOrder` | `depthWrite`     | Draw Calls                |
| ------------ | ------------ | ------- | ---------------- | ------------ | ----------------------- | ------------- | ---------------- | ------------------------- |
| `terrain`    | `Terrain`    | `0`     | `true`           | `false`      | `1.0000 R`              | `0`           | `true`           | `1`                       |
| `borders`    | `Borders`    | `1`     | `true`           | `true`       | `1.0020 R`              | `1`           | `false`          | `1` (`LineSegments`)      |
| `catchments` | `Catchments` | `2`     | `true`           | `true`       | `1.0040 R`              | `2`           | `false`          | `1` (`LineSegments`)      |
| `odDemand`   | `OD Demand`  | `3`     | `false`          | `true`       | `1.0055 R`              | `3`           | `false`          | `1` (`LineSegments`)      |
| `routes`     | `Routes`     | `4`     | `true`           | `true`       | `1.0065 R -> 1.0900 R`  | `4`           | `false`          | `1` (`InstancedMesh`)     |
| `airports`   | `Airports`   | `5`     | `true`           | `true`       | `1.0080 R`              | `5`           | `true` / `false` | `1`–`2` (`InstancedMesh`) |
| `atmosphere` | `Atmosphere` | `6`     | `true`           | `true`       | `1.0600 R` (`BackSide`) | `6`           | `false`          | `1`                       |

- `TerrainOverlay` sits behind `TerrainSource { readonly id: string; createMaterial(preset: 'earth' | 'slate'): THREE.Material; setPreset(preset: 'earth' | 'slate'): void; dispose(): void }` rendering a stylized ocean/slate sphere with static sun terminator (no idle `uTime`).
- `RoutesOverlay`: `InstancedBufferGeometry` (`SEGMENTS = 48`, 2 side vertices per station), exact R2 slerp shader (including antipodal branch and $1.0065 R$ base lift), clip-space tangent expansion with `length(delta) < 1e-6` guard, in-place visible compaction (`instanceCount = visibleCount`, clean `0`-route handling), zero `uTime` uniform, zero moving bubbles/particles.
- Pointer ergonomics: click vs. drag threshold `< 6 px` Euclidean travel; `touch` pointers suppress sticky hover tooltips on `pointerup`; `pointercancel`, `blur`, and `visibilitychange` cancel active drag/velocity cleanly.
- Scoped `Canvas2DGlobe` (`src/renderer/fallback/canvas2dGlobe.ts`, zero `three`): implements `GlobeView` (`engineKind: 'canvas2d'`) reusing `src/renderer/math/*` (`'orthographic'` projection + `pickEntity`), `src/renderer/shared/worldBorders.ts`, and `GlobeViewModel` (ocean sphere, coastlines, airport pins, flat low-profile slerp arcs, OD chords, catchments, drag/zoom, picking, idle `0 fps` RAF stop).

- **R6 (Curated Static `2026-12` World Snapshot & Monthly Turn Advance — `src/data/`):**
  - Commit a typed, curated real-world `WorldSnapshot` (`asOf: '2026-12'`, `startYear: 2026`, `startMonthIndex: 11`, 1-based `turnNumber = 1` = `Dec 2026`) with zero runtime network calls:
    - 18–25 regions and 28–40 commercial airports with real-world coordinates, including multi-airport catchments (`JPA`/`REC`/`NAT`, `GRU`/`CGH`/`VCP`, `JFK`/`EWR`, `LHR`/`LGW`, `HND`/`NRT`) and at least 1 pure airside connecting hub (`0` `GroundBridge`s).
    - 6 fictional airlines (`Meridian Air` as player, `EuroWing`, `SolAir`, `AndesJet`, `AtlanticLink`, `PacificStar`) and 70–120 directed `FlightEdge`s covering all 4 `CabinClass` values, Asia-Pacific corridors (`SIN <-> SYD`), and genuine trans-Pacific antimeridian corridors (`LAX <-> HND`, `SYD <-> LAX`).
  - Deterministic `advanceWorldMonth(world, turnNumber)` computes each region's `seasonalityFactor` non-cumulatively from the immutable baseline `world.demandInput`:
    - `monthIndex = (world.startMonthIndex + (turnNumber - 1)) % 12` (`0 = Jan .. 11 = Dec`).
    - Hemisphere phase: Northern (`lat >= 0`) peaks in Jul (`6`), Southern (`lat < 0`) peaks in Jan (`0`); amplitude `0.08` for `|lat| < 15`, else `0.18`; `seasonalityFactor = Math.max(0.25, baseline * (1 + amplitude * cos(((monthIndex - peakMonth) / 12) * 2 * PI)))`.
    - Returns a fresh `DemandEngineInput` copy without mutating `world.demandInput`.
  - Structured attribution entries (`src/data/attribution.ts`) crediting public-domain `Natural Earth` (`world-atlas@2.0.2`) and curated open-reference aviation coordinates.

- **R7 (Three-Region Read-Only SolidJS HUD & Lazy Viewport Mount — `src/ui/`):**
  - Replaces the existing "COMING SOON" screen in `src/ui/App.tsx` at `/AirlineManager/` while preserving `ErrorBoundary` wrapping and `e2e/smoke.spec.ts` live-deployment invariants:
    - An always-visible `<h1>AirlineManager</h1>` heading in the Top Bar.
    - A visible `<footer>` rendering **exclusively** `getBuildStamp()` (`Build vX.Y.Z · <sha>`) with no sibling buttons, links, or text inside `<footer>` (preserving `e2e/smoke.spec.ts`'s anchored regex `/^Build v\d+\.\d+\.\d+ · [0-9a-f]{7}$/`).
  - **Top Bar:**
    - Left: game mark, `<h1>AirlineManager</h1>`, and player airline name (`Meridian Air`).
    - Center (horizontally scrollable on `< 640 px` without causing page overflow): 7 KPIs—live `DemandSnapshot` values (`Revenue`, `Pax (Last Turn)`, `Current Turn`) plus visibly tagged static preview baselines (`data-preview="true"` with tooltip: `Cash`, `Profit / Loss`, `Debt`, `Cargo (Last Turn)`).
    - Right: `Next Turn` button (`data-testid="btn-next-turn"`).
  - **Left Overlays Rail:** Dynamic toggle buttons for `toggleable` entries from `globeView.getOverlays()` (`aria-pressed`), `Airline` filter, `Cabin` filter (`ALL`, `economy`, `premium_economy`, `business`, `first`), `Spillover Only` toggle, `Terrain` style toggle (`earth` / `slate`), quick focus buttons (`Global`, `Brazil (JPA–GRU)`), and live engine (`data-testid="render-engine-kind"`) + idle pill (`data-testid="render-state"` showing `Idle · 0 fps` / `Active`).
  - **Bottom Dock (outside `<footer>`):** 6 read-only CEO module preview triggers (`Routes`, `Fleet`, `Service`, `Finance`, `Markets`, `Alliances`) opening a dismissible `Planned Feature · Preview` drawer with read-only figures from `DemandSnapshot` / baseline metadata, plus an `Attribution` trigger (`AttributionPopover`).
  - **Right Contextual Inspector Drawer:**
    - Airport view: `AirportNodeVM` bidirectional totals, connected `GroundBridge` regions (or `"Pure airside connecting hub (no local ground catchment)"` when `isPureAirsideHub`), `RegionAirlineSnapshot` rows for each connected region (filtered to `filters.airlineId` when not `'ALL'`, sorted by `originPassengersBoarded DESC`, `compareUtf16(airlineId)`), served routes, and catchment sibling focus buttons.
    - Route view: per-cabin `CabinSliceVM` breakdown (`seatsOffered`, `passengersBoarded`, `localPassengers` vs. `connectingPassengers`, `roundTripPassengers` vs. `oneWayPassengers`, `passengersBySegment`, `loadFactor`, `revenue`, `spilledDemand`), endpoint jump buttons, and a calm `"Hidden by current filters"` notice if active `GlobeFilters` hide the currently selected route.
  - **Lazy `GlobeViewport` & Resilience:** Dynamically loads `GlobeScene` first; falls back automatically to `Canvas2DGlobe` on WebGL unavailability (`{ ok: false, reason: 'webgl-unavailable' }`), initialization error, or `webglcontextlost`; surfaces a calm `StatusBanner` for fallback mode, lazy-chunk load retry, or `{ ok: false }` demand-engine results (preserving `turnNumber` and the last valid `DemandSnapshot`).
  - Never push per-frame animation numbers into SolidJS signals; support strict LIFO `Escape` dismissal (popover -> inspector -> preview drawer).

- **R8 (Verification & Scale Performance):**
  - Synthetic scale benchmark: `buildGlobeViewModel` + `pickEntity` on `120` regions, `250` airports, and `2,000` directed edges completes in `< 16 ms`.
  - Playwright E2E (`e2e/landing.spec.ts` updated for the live Globe HUD while keeping anchored `BUILD_STAMP_PATTERN` on `<footer>`, plus `e2e/globe.spec.ts`) verifies desktop (`1280x800`) and mobile (`375x667`) viewports, zero external requests, zero console/page/HTTP errors, zero horizontal page overflow, live KPI updates on `Next Turn`, overlay/drawer/popover/LIFO `Escape` interactions, forced no-WebGL `canvas2d` fallback with zero `console.error` and calm banner, and idle `0 fps` settlement.

## User-Facing Behavior & Copy

- Crisp US English (`en-US`) aviation-management voice; no internal error codes, stack traces, or developer jargon.
- Preview KPIs carry a subtle `Preview` badge/tooltip: `"Static preview baseline — financial simulation coming in a future update."`.
- Canvas2D fallback displays a calm, dismissible banner: `"3D WebGL is unavailable on this device. Running in 2D map mode."`.
- Demand-engine turn failure (`{ ok: false }`) preserves `turnNumber` and the last valid snapshot and displays: `"Unable to advance to the next turn. Keeping the current turn active."`.
- Pure airside hubs display `"Pure airside connecting hub (no local ground catchment)"` in the Inspector Drawer.
- All currency, passenger counts, distances, percentages, and turn dates format consistently via shared UI formatters.

## Acceptance Criteria

- [ ] **AC1 (Boundaries, Strict Types & Split Budgets):** `src/engine/` and `src/persistence/` remain untouched; ESLint enforces all `src/renderer/`, `src/data/`, and `src/ui/` import/global boundaries with zero type assertions and zero comments; `pnpm run check:size` passes both Entry Shell (`<= 150 KiB` gzipped) and Lazy Renderer Chunks (`<= 260 KiB` gzipped).
- [ ] **AC2 (Spherical, Arc, Projection & Picking Invariants):** Pure math unit/property tests verify `< 1e-6` spherical round-trip, antimeridian wrap continuity, antipodal unit-sphere finiteness (no division by zero or origin collapse), coincident-edge suppression, endpoints at `1.0065 R` and apex `<= 1.0900 R`, perspective + orthographic horizon occlusion, 23-segment route picking, and deterministic `airport > route > screenDistPx > compareUtf16` tie-breaking at `>= 90%` per-file coverage.
- [ ] **AC3 (Deterministic ViewModel & Validated Static World):** Shuffling `airports`, `flightCabins`, `odMarkets`, and `groundBridges` yields a bit-identical `GlobeViewModel` and `laneRank`s (`>= 90%` per-file coverage); `resolveDemandTurn` returns `{ ok: true }` for `worldSnapshot` across 12 consecutive monthly turns with non-cumulative seasonality; scale benchmark (`120` regions, `250` airports, `2,000` edges) runs in `< 16 ms`.
- [ ] **AC4 (Single WebGL Context, Zero-Error Pre-Probe, True `0 fps` Idle & Zero Leaks):** Runtime tests verify WebGL2 pre-probe returns `{ ok: false, reason: 'webgl-unavailable' }` without calling `WebGLRenderer` or logging errors, multiple `attachScene`/`detachCurrentScene` cycles instantiate `<= 1` renderer, idle state cancels all RAF loops, and unmount leaves `0` tracked disposables, listeners, or RAF handles.
- [ ] **AC5 (Open Overlay Registry & Low-Profile Instanced Rendering):** A custom mock `GlobeOverlay` mounts, updates, toggles, and disposes with zero edits to `GlobeScene`; shared zero-`as` border decoder produces zero antimeridian streaks; routes pack cleanly with `0` routes, cabin-filter updates, `1.0065 R -> 1.0900 R` band, and zero `uTime`/moving-bubble shaders.
- [ ] **AC6 (Canvas2D Fallback Parity):** Zero-`three` `Canvas2DGlobe` implements `GlobeView`, shares `'orthographic'` projection & `pickEntity` with `src/renderer/math/` and borders with `src/renderer/shared/worldBorders.ts`, renders coastlines/pins/arcs/catchments, settles to idle `0 fps`, and disposes cleanly.
- [ ] **AC7 (Read-Only HUD, Graceful Degradation & Smoke Compatibility):** SolidJS + Playwright tests verify the live Globe HUD replaces the "COMING SOON" placeholder, renders `<h1>AirlineManager</h1>` and exclusive `<footer>` build stamp (`e2e/smoke.spec.ts` compatible), updates live `Pax` & `Revenue` KPIs on `Next Turn`, tags preview baselines, toggles overlays, shows Airport/Route Inspector details (including pure airside hub, per-cabin slices, and hidden-by-filter notice), supports LIFO `Escape`, handles `{ ok: false }` calmly, and mounts `canvas2d` fallback with zero `console.error` when WebGL is unavailable or lost.
- [ ] **AC8 (Full Pipeline Verification & Zero External Requests):** Playwright fails on any request outside `location.origin + BASE_URL` and passes desktop + mobile checks with `0` console/page errors; full `pnpm run verify` exits `0`.

## Verification Plan

- Unit & Property Tests: Vitest `node` suites (`tests/renderer/math/`, `tests/renderer/viewModel.test.ts`, `tests/data/`) at `>= 90%` per-file lines/branches on `src/engine/**`, `src/renderer/math/**`, and `src/renderer/viewModel.ts`; Vitest `jsdom` suites (`tests/renderer/{runtime,shared,globe,fallback}/`, `tests/ui/`).
- E2E & Build Gates: `pnpm run verify` (`lint`, `format:check`, `typecheck`, `test`, `build`, `check:size`, `test:e2e`).
