# Awesome-OS Game DNA Capability (`cap-game-dna`)

Clean, zero-dependency TypeScript capability and interactive Markdown notebook lab for **128 composable game mechanics** (118 standalone runtime JS modules), forked from [`lucemia/game-dna`](https://github.com/lucemia/game-dna) and rebuilt on the **Awesome-OS Interactive Notebook** architecture ([`awesome-os/cap-notebook`](https://github.com/awesome-os/cap-notebook)).

- **Live Interactive Notebook Lab:** https://awesome-os.github.io/cap-game-dna/
- **Capability ID:** `io.github.awesome-os.cap-game-dna`
- **License:** Apache 2.0 (`Copyright 2027 AwesomeOs contributors`); upstream Game DNA elements & modules retain their MIT attribution in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).

## What Changed From Upstream

- Stripped ~290 MB of Cloudflare/showcase site build artifacts, videos, and duplicate bundles.
- Extracted all **128 elements** across **12 categories** into a clean typed catalog ([`catalog/elements.json`](catalog/elements.json)) and preserved all **118 dependency-free JS runtime modules** in [`modules/`](modules/).
- Rewrote the runtime in native Node.js `.mts` (`erasableSyntaxOnly`, zero npm dependencies) with SemVer-Triplet versioning via `awesome-os/buildchain`.
- Powered the interactive gallery, Basket composer, and live Canvas2D mechanic labs with **Markdown notebooks** (`notebooks/*.md`) using `js live` / `html live` / `ts server` cells.

## Interactive Notebooks (`notebooks/`)

1. [`01-game-dna-catalog.md`](notebooks/01-game-dna-catalog.md) — Search all 128 elements, filter by category, and compose multi-element Baskets live.
2. [`02-combat-feedback-lab.md`](notebooks/02-combat-feedback-lab.md) — Live Canvas2D combat feel lab (`damage-numbers`, `hit-stop-shake`, `hit-sparks`, `draining-hp-bar`).
3. [`03-bullet-patterns-and-particles.md`](notebooks/03-bullet-patterns-and-particles.md) — Data-driven spiral, flower, and ring bullet emitters.
4. [`04-maps-and-stealth-cones.md`](notebooks/04-maps-and-stealth-cones.md) — Ray-cast stealth visibility polygons clipped by walls.
5. [`05-verlet-cloth-and-springs.md`](notebooks/05-verlet-cloth-and-springs.md) — Verlet cloth ribbon + 1D Hooke's-law spring water surface.

## Commands

```bash
npm test              # Run Node.js test suite
npm run build:pages   # Export static GitHub Pages bundle to dist/pages/
npm run build:prebuilt # Compute SemVer-Triplet & pack OCI-CAS prebuilt via awesome-os/buildchain
```

## Capability Interface

```ts
import { createGameDnaCapability } from './src/capability.mts';

const cap = createGameDnaCapability();
const combat = cap['gamedna.list']({ category: 'Effects & feel' });
const basket = cap['gamedna.composeBasket'](['damage-numbers', 'hit-stop-shake', 'hit-sparks']);
const notebook = cap['gamedna.notebook']('damage-numbers');
```
