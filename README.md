# CONTAGION

Solana-first market research with a launch landing page and a live CoinGecko terminal.

## Run

Open index.html to preview the landing page and film locally. Live quotes require the same-origin Worker. Run node build.mjs to generate dist/server/index.js and configure COINGECKO_API_KEY as a server-side secret. The quote endpoint returns recent USD prices, 24-hour changes, and source timestamps for the supported assets. Unavailable quotes are omitted.

Research routes identify the verified inputs each view needs. Flow, risk, lending, and replay data require additional sources.

## Launch film

The landing-page film uses a dated capture of real CoinGecko quotes. Music is “Cipher” by Kevin MacLeod, trimmed and faded for the film.

- [Music source](https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100844)
- [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/)
