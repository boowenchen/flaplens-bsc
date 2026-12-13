# FlapLens build report

**Local acceptance passed on 13 December 2026 at 09:34 Taipei time.** Local Wrangler served the explorer and ran the Worker against BSC mainnet and DEX Screener. All 44 tests passed. Playwright verified the desktop and mobile workflows with zero console errors, page errors or HTTP error responses. The release was packaged with a deployment dry run targeting `flaplens.sidecoo.com`.

## Routes delivered

| Route | Verified behavior |
| --- | --- |
| `/` | Responsive token inspector, TCC/EIDOS/ONE/FTCG presets, searchable factory directory, Portal Pulse and agent API navigation |
| `/api/inspect?token=0x…` | Block-pinned contract evidence, exact supply, directional tax settings, clone and proxy checks, DEX enrichment and five scored observations |
| `/api/factories` | Two core contracts, 15 factory addresses and 11 apps with on-chain registration and sourced fee descriptions |
| `/api/recent` | Latest BSC head, actual scanned intervals, newest-first transaction logs and independent Portal/splitter coverage |
| `/api/health` | HTTP 200 with Worker liveness, version 1.0.0 and chain ID 56 |
| `/api/openapi.json`, `/openapi.json`, `/llms.txt` | Valid OpenAPI 3.1, identical schema at both paths and a current-origin agent guide |

## TCC on BSC mainnet

Desktop and mobile read the same fresh observation at block **139,018,888**, timestamped **01:34:37.596 UTC**. The inspector displayed the contract's own name, decimals, supply and configured rates. [TCC contract](https://bscscan.com/address/0x5dca35e149721d7fa598fdb6f239f5e3e4227777#code) · [Observed BSC block](https://bscscan.com/block/139018888)

| Observation | Result |
| --- | --- |
| Name and symbol | Trading Card Coin · TCC |
| Decimals and supply | 18 decimals · 1,000,000,000 tokens · raw `1000000000000000000000000000` |
| Runtime and fingerprint | 45 bytes · ERC-1167 clone · `FlapTaxTokenV3` |
| Implementation | `0x024f18294970b5c76c0691b87f138a0317156422` |
| Owner and EIP-1967 slot | `owner()` returned the zero address. The readable implementation slot was zero. The clone target came from its runtime. |
| Configured buy / sell tax | 200 / 200 bps, reported by `buyTaxRate()` and `sellTaxRate()` and corroborated by the bonding-curve Portal |
| Portal evidence | `getTokenV8Safe` returned status 4 and token version 6. The legacy `getTokenV2` read returned version 5. |
| Receiver evidence | Direct `beneficiary()` and `portal()` reverted. The Flap helper reported `0x2a3c6ce71dd3200aacdec364b1a0ded4f288dd2e` as the marketing receiver. |
| Readiness | 85/100. Suffix 5, liquidity 15, tax evidence 35, control checks 20, indexed pair 10. |

DEX Screener returned two matching BSC pairs at **01:34:37.577 UTC**. The selected TCC/WBNB PancakeSwap V2 pool reported a price of **$0.00008411**, **$25,554.88** liquidity and **$33,846.66** 24h volume. Its age was **298.52 hours**. [Observed pair](https://dexscreener.com/bsc/0x84d0a51b5aced91014c1e09e488c0bf908ef420c)

The live Vitest smoke test also captured block **139,018,778** in workerd. The Worker used `bsc-dataseed.binance.org`. A separate raw JSON-RPC read from `bsc-dataseed1.defibit.io` at that same block matched the 45-byte runtime and the full supply integer. [Reference block](https://bscscan.com/block/139018778)

| Other preset opened in the desktop browser | On-chain name | Block | Configured tax rate |
| --- | --- | ---: | ---: |
| EIDOS | Eidos Foundation | 139,018,889 | 200 bps |
| ONE | one | 139,018,890 | 150 bps |
| FTCG | Flap TCG | 139,018,891 | 100 bps |

## Factory verification

At block **139,018,762**, all 15 factories had runtime bytecode and 12 were enabled. A subsequent direct check through Defibit at block **139,019,035** matched all 15 code sizes, registration flags and liquidity-floor multipliers. The multiplier column uses basis points with 10,000 equal to 1×. [Registry interface](https://docs.flap.sh/en/flap/v2/developers/pool-launch/build-an-indexer) · [Pool Launch registry](https://bscscan.com/address/0x000042108465206185a077edc3f3fd2b49060000#code)

| Core contract | Runtime bytes | Reported version | Salt reservation |
| --- | ---: | --- | ---: |
| Flap Portal | 2,882 | v5.28.2 | 0.01 BNB |
| Pool Launch Registry | 2,787 | v1.3.1 | 0.005 BNB |

| App | Runtime bytes | Registry | Floor multiplier (bps) | BscScan |
| --- | ---: | --- | ---: | --- |
| Corla | 170 | Enabled | 8,000 | [0xfba753…3ea517](https://bscscan.com/address/0xfba753f8b890eb35caa000c427f99ed5903ea517#code) |
| ONE LaunchPad | 318 | Enabled | 8,000 | [0x3c1fe8…9d2263](https://bscscan.com/address/0x3c1fe887b92814ada10a524beda883c7cb9d2263#code) |
| ONE LaunchPad | 318 | Enabled | 8,000 | [0xafd733…13175e](https://bscscan.com/address/0xafd73309a81c1ca2c325fc36f299d87d8013175e#code) |
| AgentRaise | 18,409 | Enabled | 10,000 | [0xce18f9…0b3ba3](https://bscscan.com/address/0xce18f9de452c63d806a9c273efa09ed1f80b3ba3#code) |
| AgentRaise | 18,589 | Disabled | 10,000 | [0xcfe874…9dabdc](https://bscscan.com/address/0xcfe8742d47aa4d81bd45217ab415b6c6509dabdc#code) |
| BAgent | 796 | Enabled | 1 | [0x084c69…d984f4](https://bscscan.com/address/0x084c6940ca5aa3ad45764d0ed986d01de2d984f4#code) |
| TapeX | 129 | Enabled | 8,000 | [0x05d661…439033](https://bscscan.com/address/0x05d6615b77adc0e09af470bf58bf168a43439033#code) |
| Fombopad | 15,701 | Enabled | 8,000 | [0x46f79a…ffda86](https://bscscan.com/address/0x46f79a580c051520afe9b8f218eea8eeb1ffda86#code) |
| Fxsale | 806 | Enabled | 10,000 | [0x1f7da5…b40d79](https://bscscan.com/address/0x1f7da5a7aaed893f6baa9f31cc8690d047b40d79#code) |
| AISPARK | 24,238 | Enabled | 10,000 | [0x4cbac9…ff223f](https://bscscan.com/address/0x4cbac9db7234581c902d67b1c2229ad53eff223f#code) |
| MINT.AI | 294 | Enabled | 10,000 | [0x2312de…204be9](https://bscscan.com/address/0x2312de6a1f6281c723f530b7e009f18c3c204be9#code) |
| MINT.AI | 294 | Disabled | 10,000 | [0xb1ec46…141bfe](https://bscscan.com/address/0xb1ec46526c607c95a6c7d5072f3ac22408141bfe#code) |
| MEMESwap | 170 | Enabled | 4,000 | [0x4347d5…cb89cf](https://bscscan.com/address/0x4347d5d53f462deafff7b254c5b50e0c49cb89cf#code) |
| RocketPad | 134 | Enabled | 8,000 | [0xb96160…e6d306](https://bscscan.com/address/0xb961609abe93e058287bba7d77d44df0e7e6d306#code) |
| RocketPad | 134 | Disabled | 10,000 | [0x6e927d…2e7594](https://bscscan.com/address/0x6e927dd129899448b390f823cf563cb2ef2e7594#code) |

## Portal Pulse

The observed head was **139,018,886**. Pulse scanned **139,018,755–139,018,882** inclusive and returned two events. Both the Portal scan and the two verified V1 splitter scans completed. The newest Portal `TokenCreated` was at block **139,018,881**, log index **575**. Head and state reads used Binance's seed and the log queries used PublicNode. [Observed transaction](https://bscscan.com/tx/0xbffafd7d94b89b96695e288eb681d7909bf67bcfca687ac45204d9fd62d294d5#eventlog)

The Portal scan covers creations and migrations. Tax payout coverage applies only to the splitters listed in the response. An independent check of a historical receipt at block **104,830,644** found two `TaxSentToBeneficiary` logs at indices **504** and **509**, emitted by different splitters. Binance and Defibit both returned that receipt. [Historical tax transaction](https://bscscan.com/tx/0x584dee032ec7fba78644478c34473d10ccb38aa24dbbfed3c31c51e2ca478625#eventlog)

## Tests and packaging

| Check | Result |
| --- | --- |
| `npm.cmd install` | Passed, lockfile produced. npm reported 0 known vulnerabilities during installation. |
| `npm.cmd test` | **44/44 passed**, six files. ABI and risk 12, inspector and market 9, directory and pulse 10, transport 4, routes and caching 8, live workerd smoke 1. |
| `npm.cmd run typecheck` | Passed with strict TypeScript. |
| OpenAPI validation | The specification passed OpenAPI validation. Live health, inspection, directory and pulse responses passed JSON Schema validation against it. |
| `npm.cmd run build` | Wrangler 4.173.1 dry run passed with the `ASSETS` binding. Worker bundle 86.54 KiB, 19.70 KiB gzipped. |
| `npm.cmd run verify:ui` | Passed with Playwright 1.66.0 and Chrome 158.0.8127.108 against local Wrangler at `127.0.0.1:8787`. |

The tests exercise wrong-chain responses, missing batch IDs, rate limits, transport failures, contract reverts, stale expiry, partial scans and successful empty windows. Browser acceptance used real network data. It covered clipboard round trips for cURL and JSON, all four presets, typed TCC input on mobile, invalid-address feedback, directory filtering, Escape dismissal, mobile navigation and both agent documents.

## Screenshots

| File | Viewport | Captured state |
| --- | --- | --- |
| [01-hero-desktop.png](screenshots/01-hero-desktop.png) | 1440 × 900 | Inspector entry, live chain head, Portal summary and presets |
| [02-inspector-live.png](screenshots/02-inspector-live.png) | 1440 × 900 | TCC identity, configured taxes, live market and readiness |
| [03-factories.png](screenshots/03-factories.png) | 1440 × 900 | Verified core contracts and app-level registrations |
| [04-mobile.png](screenshots/04-mobile.png) | 390 × 844 | Mobile address entry, presets and live chain head |

All four PNGs were opened and their dimensions checked. The mobile run also submitted the full TCC address, checked the live drawer and opened the directory. Both viewport checks passed with zero horizontal page overflow.
