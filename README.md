# Concord

An AI three-way-match agent for Indian accounts payable. It reads invoices, matches them to purchase orders and
goods receipts, checks GST, and routes only the exceptions to a person. It runs on Cloudflare Workers.

Status: pre-UI backend phase (milestones M0 to M5). The spec is [docs/PRD.md](docs/PRD.md).

> **Synthetic data only. Never upload real invoices.**
> Concord's models run on the Google Gemini API **free tier**, and Google may use free-tier content to improve
> its products. The generated dataset is synthetic, and nothing else should ever be sent through this project.
> See [decision 0001](docs/decisions/0001-model-provider-free-tier.md).

Everything is designed to run on free tiers: Cloudflare Workers Free and the Gemini free tier. Limits and the
places they may bite are listed in [docs/setup-cloudflare.md](docs/setup-cloudflare.md).

> **PDF support.** The Worker reads the text layer of PDFs like the generator's (WeasyPrint: Type0 fonts with a
> ToUnicode map, upright text, no encryption) with its own small reader, and hands anything else to unpdf. Scans
> without a text layer, encrypted files and exotic fonts are not supported. See
> [decision 0028](docs/decisions/0028-t16b-custom-text-extractor.md).

## Quick start

```bash
pnpm install
uv sync
pnpm check          # Biome, tsc -b, Vitest
uv run pytest       # Python tests
```

Cloudflare resources are created by you, not by scripts: follow [docs/setup-cloudflare.md](docs/setup-cloudflare.md).

## Layout

`apps/api` Worker · `apps/web` (empty until the UI phase) · `packages/core` pure rules · `packages/contracts` shared
schemas · `datagen/` synthetic data · `evals/` eval runner · `scripts/` e2e and seed · `docs/` spec and decisions.
