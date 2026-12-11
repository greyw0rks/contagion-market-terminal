import {readFile} from 'node:fs/promises';
import {readCapitalRisk,readRecentLiquidity} from '../lib/capital-risk.mjs';

const watchlist = JSON.parse(await readFile(new URL('../evidence/kamino-watchlist.json',import.meta.url),'utf8'));
const {assets} = JSON.parse(await readFile(new URL('../evidence/orca-liquidity.json',import.meta.url),'utf8'));
const defaultEndpoint = 'https://solana-rpc.publicnode.com';
const alternateEndpoint = 'https://api.mainnet-beta.solana.com';
let pending;
let result;
let expires = 0;

async function refresh() {
  const endpoint = process.env.SOLANA_RPC_URL || defaultEndpoint;
  const [borrowers,liquidity] = await Promise.all([
    readCapitalRisk(watchlist.addresses,endpoint).catch(() => readCapitalRisk(watchlist.addresses,alternateEndpoint)).catch(() => null),
    readRecentLiquidity(assets,endpoint).catch(() => null)
  ]);
  result = {borrowers:borrowers && {...borrowers,watchlist},liquidity};
  const priceExpiry = borrowers ? Math.min(...borrowers.reserves.map(reserve=>reserve.priceTimestamp))*1000+900000 : Infinity;
  const eventExpiry = liquidity?.events.length ? Math.min(...liquidity.events.map(event=>Date.parse(event.time)))+900000 : Infinity;
  expires = Math.min(Date.now()+(borrowers ? 60000 : 15000),priceExpiry,eventExpiry);
}

export default {
  async fetch(request) {
    if (request.method !== 'GET') return new Response(null,{status:405,headers:{allow:'GET'}});
    if (Date.now() >= expires) {
      pending ??= refresh().finally(() => { pending = undefined; });
      await pending;
    }
    const now = Date.now();
    const borrowers = result.borrowers?.reserves.every(reserve => now-reserve.priceTimestamp*1000 < 900000) ? result.borrowers : null;
    const liquidity = result.liquidity && {...result.liquidity,
      events:result.liquidity.events.filter(event => now-Date.parse(event.time) < 900000)};
    if (!borrowers && !liquidity) {
      return Response.json({error:'Finalized capital-risk data unavailable'},{status:503,headers:{'cache-control':'no-store'}});
    }
    const ttl = Math.max(0,Math.min(30,Math.floor((expires-now)/1000)));
    return Response.json({borrowers,liquidity},{headers:{'cache-control':borrowers ? 'public, max-age=0, s-maxage='+ttl : 'no-store'}});
  }
};
