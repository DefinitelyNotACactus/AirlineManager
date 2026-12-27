# AirlineManager

A standalone, single-player, turn-based airline simulation web game where you build and manage an airline competing against AI rivals—hosted statically on GitHub Pages.

## Status

Initial repository setup. Build toolchain, simulation engine skeleton, automated test suite, and GitHub Pages release pipeline are being established next.

## Architecture Principles

- **100% Client-Side Static App:** Runs entirely in the browser with no backend hosting costs.
- **Pure Simulation Engine:** Game state, turn resolution, seeded RNG, and AI logic live in a pure TypeScript module decoupled from the UI for deterministic testing and replayability.
- **Versioned Saves:** Browser persistence with schema validation and forward migrations so updates do not break player progress.
- **Automated Quality Gates:** Strict typechecking, linting, architecture boundary enforcement, unit/soak simulation tests, and Playwright E2E tests against production builds.

## Copyright & License

Copyright (c) 2026. All rights reserved.

This repository is publicly visible to support GitHub Pages hosting, but no license is granted to copy, modify, redistribute, or use this code outside of playing the hosted game.
