import {investigate} from '../lib/orca-evidence.mjs';

let pending;
let latest;
let expires = 0;

export default {
  async fetch(request) {
    if (request.method !== 'GET') return new Response(null,{status:405,headers:{allow:'GET'}});
    if (!process.env.COINGECKO_API_KEY) return unavailable();
    try {
      if (Date.now() >= expires) {
        pending ??= investigate(process.env.COINGECKO_API_KEY,{endpoint:process.env.SOLANA_RPC_URL}).then(result => {
          latest = result;
          expires = Date.now() + 90000;
        }).finally(() => { pending = undefined; });
        await pending;
      }
      return Response.json(latest,{headers:{'cache-control':'public, max-age=0, s-maxage=60'}});
    } catch {
      return unavailable();
    }
  }
};

function unavailable() {
  return Response.json({error:'Recent Solana evidence is unavailable',archive:'/evidence/orca-sol-usdc.json'},{
    status:503,headers:{'cache-control':'no-store','retry-after':'60'}
  });
}
