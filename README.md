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
