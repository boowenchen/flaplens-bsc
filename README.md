# FlapLens

A public, read-only developer tool for the Flap.sh ecosystem on BNB Smart Chain. Inspect a token, see how its tax settings were verified, check which launch factories the registry currently enables, or consume the same observations as JSON. Prepared for the Co-Build with Flap Development Track.

![FlapLens desktop explorer](screenshots/01-hero-desktop.png)

## Run locally

Use Node.js 24 LTS. From this directory on Windows, run the following commands. On macOS and Linux use `npm` in place of `npm.cmd`.

```powershell
npm.cmd install
npm.cmd run dev
```

Open [the local explorer](http://127.0.0.1:8787/). Select **TCC**, **EIDOS**, **ONE** or **FTCG**, or paste a BSC token address. The drawer exposes the market, configured tax, source reads, scoring criteria, raw JSON and a copyable cURL request. The factory directory accepts names and addresses in its filter.

## Implementation contract

The browser and agents consume the same GET endpoints. On-chain observations carry a BSC block number. Market quotes use a separate observation time. A missing getter, an unavailable provider and a successful empty result have different meanings.

| Route | Output |
| --- | --- |
| `/api/inspect?token=0x…` | ERC-20 metadata, tax and Portal evidence, bytecode and ownership checks, primary BSC DEX pair, readiness breakdown |
| `/api/factories` | Two core contracts and 15 factory deployments across 11 apps, including code size, spec version, registry flag, floor multiplier and fee sources |
| `/api/recent` | Latest BSC block, actual scanned intervals, decoded events, transaction links and per-source coverage |
| `/api/health` | Worker liveness, version and chain ID |
| `/api/openapi.json`, `/openapi.json` | The same OpenAPI 3.1 document |
| `/llms.txt` | Agent guide with links for the current origin |

```powershell
curl.exe -sS "http://127.0.0.1:8787/api/inspect?token=0x5dca35e149721d7fa598fdb6f239f5e3e4227777"
```

The API supports cross-origin GET and HEAD requests. Invalid or duplicate addresses return `400`, an address with empty bytecode returns `404`, and a token inspection that cannot establish a block or read code returns `503` with `Retry-After`. Integer supplies and raw payout amounts are decimal strings, preserving all 256 bits.

### Token and market evidence

The Worker uses native `fetch` with the three public RPC endpoints in [src/constants.ts](src/constants.ts). Each batch checks chain ID 56, correlates response IDs and retries failed reads against another node. Every code, storage and contract read for an inspection uses the same block height. Per-getter results distinguish success, revert, empty data, decoding failure and transport unavailability.

The inspector checks the ERC-1167 clone target and the EIP-1967 implementation slot. It compares the bonding-curve Portal's `getTokenV8Safe` and legacy `getTokenV2` reads, and checks the separate Pool Launch Portal. Configured buy and sell rates use basis points, where 100 means 1%. The direct beneficiary getter and the helper-reported marketing receiver are separate fields. [Flap contract directory](https://docs.flap.sh/en/flap/v2/developers/deployed-contract-addresses) · [Bonding-curve indexing guide](https://docs.flap.sh/en/flap/v2/developers/bonding-curve/build-an-indexer) · [Pool Launch indexing guide](https://docs.flap.sh/en/flap/v2/developers/pool-launch/build-an-indexer)

DEX Screener enrichment selects the matching BSC pair with the most reported USD liquidity. Volume breaks ties, followed by the WBNB counterpart and pair ID. For a token on the quote side, its USD price is derived from the base token's USD price and the pair ratio. The selected venue, price, pair age, liquidity and 24h volume all refer to that one pool. [DEX Screener API](https://docs.dexscreener.com/api/reference)

### Readiness score

| Check | Available points | Rule |
| --- | ---: | --- |
| Vanity suffix | 5 | Address ends in `7777` |
| Liquidity depth | 30 | At least $100,000 earns 30, $10,000 to under $100,000 earns 15, and lower depth earns 0 |
| Tax evidence | 35 | An official Portal confirms a supported tax implementation with a readable rate, or a recognized standard token version |
| Owner and implementation slot | 20 | Both `owner()` and the EIP-1967 slot returned zero |
| DEX pair | 10 | DEX Screener returned a matching BSC pool |

An unknown check leaves `score` null. `observedPoints`, the individual statuses and their explanations remain available. Contract permissions outside these five checks and the outcome of a future transfer require separate evidence.

### Directory and event coverage

Factory bytecode, `factorySpecVersion()` and the registry's `launcherFactoryMultiplier(address)` are checked independently. A disabled factory stays in the directory with its observed flag. The multiplier applies to a liquidity floor. Optional salt reservation charges come from each Portal's `SALT_LOCK_FEE()`. Each app's fee explanation links to its source. [Pool Launch registry interface](https://docs.flap.sh/en/flap/v2/developers/pool-launch/build-an-indexer) · [Protocol economics](https://docs.flap.sh/en/flap/v2/developers/protocol-economics)

Pulse scans up to 128 blocks ending four blocks behind the observed head. A rejected filter gets a second attempt over the newest 32 blocks. `TokenCreated` and `LaunchedToDEX` are scoped to the bonding-curve Portal. V1 `TaxSentToBeneficiary` is emitted by individual splitters. Pulse checks two historical V1 tokens and up to six candidates seen in the recent trigger feed, verifies their Portal record and `taxSplitter()`, and queries the resulting emitter addresses. Read `coverage.tax.splitters` for the exact sample. The event list is newest-first, deduplicated and capped at 60 rows, with `matchedEvents` and `truncated` for the total. [Portal event definitions](https://docs.flap.sh/en/flap/v2/developers/bonding-curve/build-an-indexer) · [Example splitter transaction](https://bscscan.com/tx/0x584dee032ec7fba78644478c34473d10ccb38aa24dbbfed3c31c51e2ca478625#eventlog)

### Freshness

| Endpoint | Fresh for | Maximum age on upstream failure |
| --- | ---: | ---: |
| Inspect | 30 seconds | 3 minutes |
| Factories | 5 minutes | 1 hour |
| Recent | 12 seconds | 5 minutes |

Edge cache entries are keyed by route and normalized token address. A retained observation carries `stale: true`, its original block and timestamp, and `X-FlapLens-Cache: STALE`. Partial directory or pulse responses refresh within eight seconds. During a full outage without usable cached evidence, the directory and pulse still respond with `status: unavailable` and explicit coverage. [BNB Chain public RPC limits](https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/)

## Verify

With Wrangler running locally, use a second terminal for the UI check.

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run verify:ui
```

`npm test` includes deterministic ABI, market, scoring, directory, event, cache and route tests. It also starts an ephemeral workerd instance, reads live TCC and compares supply and bytecode size at the same block through a second RPC read. `npm run test:unit` runs the offline suite. The Playwright script uses installed Chromium or Chrome and writes the four PNGs to `screenshots/`. For a fresh browser installation, run `npx playwright install chromium`.

## Cloudflare release

[wrangler.jsonc](wrangler.jsonc) targets the custom domain `flaplens.sidecoo.com` with `src/worker.ts` and the `public/` assets binding. The Worker runs first for `/api/*` and `/llms.txt`. The runtime uses Web APIs throughout. Static assets include the fonts and illustration.

`npm run build` bundles a local dry run. To publish a release, the zone operator authenticates Wrangler for the Cloudflare account managing `sidecoo.com` and runs `npm run deploy`. The custom-domain route asks Cloudflare to bind the hostname to the Worker. Keep Cloudflare credentials in the operator's local credential store or CI secret store. [Cloudflare static assets](https://developers.cloudflare.com/workers/static-assets/binding/) · [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)

The application is MIT licensed. Geist, Instrument Serif and IBM Plex Mono ship under their respective SIL Open Font Licenses in [public/assets](public/assets). The dated live observations, screenshots and build results are in [BUILD_REPORT.md](BUILD_REPORT.md).

