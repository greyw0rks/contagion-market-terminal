# CONTAGION

Solana-first market research with live CoinGecko quotes and a transaction-backed Orca SOL/USDC investigation.

## Run

The [public Vercel app](https://contagionsol.vercel.app/) serves the landing page, terminal, and investigation. For local Vercel development, set a server-only COINGECKO_API_KEY and run vercel dev. Optional SOLANA_RPC_URL selects a Solana mainnet RPC provider. The default is a public mainnet endpoint. Use node build-vercel.mjs to stage static assets in public/ and node --test to run the regression suite.

## What the investigation measures

CoinGecko Pro identifies candidate swaps for a single Orca SOL/USDC pool. Solana RPC verifies finalized transaction metadata and exact token vault movements. A verified swap has one supported Orca instruction, one matching transfer per vault, opposing reserve movements, and a finalized block time inside a 15-minute observation window. Transactions are counted once by signature. The candidate ledger records discovery and verification metadata, outcomes, and zero-based outer and inner instruction indices when verified.

Graph and Risk join the pool’s vault mints to two Kamino main-market reserves onchain. The snapshot records aggregate outstanding debt, available reserve liquidity, and the Solana read slot. The borrowed share divides outstanding debt by debt plus available reserve liquidity. Causal attribution and conditional liquidation estimates require borrower positions and oracle inputs.

The auditable report lives at evidence/orca-sol-usdc-audit.json. The original December 4 archive remains available at evidence/orca-sol-usdc.json. The recent Vercel feed is GET /api/investigation and returns an unavailable response when its observation window contains no verifiable swaps. The UI then shows a labeled dated archive. The standalone Worker serves the archived investigation and market quotes. The quote endpoint reports requested and available asset counts.

- [Solana transaction RPC](https://solana.com/developers/docs/rpc/http/gettransaction)
- [Orca Whirlpool account layout](https://github.com/orca-so/whirlpools/blob/main/programs/whirlpool/src/state/whirlpool.rs)
- [Kamino lending reserve layout](https://github.com/Kamino-Finance/klend-sdk/blob/master/src/%40codegen/klend/accounts/Reserve.ts)
- [Kamino fixed-point scale](https://github.com/Kamino-Finance/klend-sdk/blob/master/src/classes/fraction.ts)

## Launch film

The landing-page film uses a dated capture of real CoinGecko quotes. Music is “Cipher” by Kevin MacLeod, trimmed and faded for the film.

- [Music source](https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100844)
- [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/)

### Capital flow to risk

- **Liquidity** attributes Orca increases and decreases to the instruction's position and position authority. The live view checks up to 12 pool signatures and uses a 15-minute finalized block-time window. The [dated LP report](evidence/orca-liquidity.json) includes audit outcomes and exact instruction transfers for additions and withdrawals. Whole-transaction vault changes can also include swaps and fees.
- **Liquidations** reprices a targeted Kamino main-market watchlist using finalized reserve exchange rates, the accrued borrow-rate index, reserve oracle prices, and the market's default risk parameters. It covers SOL-only collateral, USDC-only debt, and elevation group zero. The [captured snapshot](evidence/kamino-risk.json) preserves inputs and exclusions. The watchlist is purposive and fixed between discovery runs.
- **Cascade** iterates newly eligible obligations under a hypothetical SOL shock and sale feedback. It applies one modeled liquidation per sampled obligation, assumes the seized SOL is sold, and scales a linear impact proxy against the verified Orca USDC vault value. A threshold crossing measures estimated debt exposure. Execution, oracle transmission, tick-by-tick price impact, and multi-venue routing remain outside this model.
- **API** serves finalized data at `GET /api/capital-risk` on Vercel. When finalized reads are unavailable, the UI uses timestamped evidence archives. The standalone build includes the same reports and scenario controls.
