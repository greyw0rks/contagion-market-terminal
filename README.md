# CONTAGION

Solana-first market research with live CoinGecko quotes and a transaction-backed Orca SOL/USDC investigation.

## Run

The [public Vercel app](https://contagion-market-terminal.vercel.app/) serves the landing page, terminal, and investigation. For local Vercel development, set a server-only COINGECKO_API_KEY and run vercel dev. Optional SOLANA_RPC_URL selects a Solana mainnet RPC provider. The default is a public mainnet endpoint. Use node build-vercel.mjs to stage static assets in public/ and node --test to run the regression suite.

## What the investigation measures

CoinGecko Pro identifies candidate swaps for a single Orca SOL/USDC pool. Solana RPC verifies finalized transaction metadata and exact token vault movements. An event requires one supported Orca swap, one matching transfer per vault, and opposite reserve movements. It is counted once by signature. The UI displays the checked, excluded, and unavailable counts and the block times and slots. Report conclusions apply to the verified sample and this pool. Broader flow and systemic exposure, lending analysis, and replay require more sources.

The dated report lives at evidence/orca-sol-usdc.json. The recent feed is GET /api/investigation. If recent evidence is unavailable, the site links and labels the dated report. The quote endpoint reports the requested and available asset counts and preserves missing data.

- [Solana transaction RPC](https://solana.com/developers/docs/rpc/http/gettransaction)
- [Orca Whirlpool account layout](https://github.com/orca-so/whirlpools/blob/main/programs/whirlpool/src/state/whirlpool.rs)

## Launch film

The landing-page film uses a dated capture of real CoinGecko quotes. Music is “Cipher” by Kevin MacLeod, trimmed and faded for the film.

- [Music source](https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100844)
- [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/)
