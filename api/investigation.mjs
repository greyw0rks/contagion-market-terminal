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
          const cutoff = result.events.length ? Math.min(...result.events.map(event => Date.parse(event.time))) +
            result.observation.maxAgeSeconds * 1000 : Date.now() + 30000;
          expires = Math.min(Date.now() + 90000,cutoff);
        }).finally(() => { pending = undefined; });
        await pending;
      }
      if (!latest.events.length || Date.now() >= expires) return unavailable(latest);
      const ttl = Math.max(0,Math.min(60,Math.floor((expires-Date.now())/1000)));
      return Response.json(latest,{headers:{'cache-control':'public, max-age=0, s-maxage='+ttl}});
    } catch {
      return unavailable();
    }
  }
};

function unavailable(report) {
  const audit = report && {observation:report.observation,counts:report.counts,discovery:report.discovery,candidates:report.candidates};
  return Response.json({error:'Recent Solana evidence is unavailable',archive:'/evidence/orca-sol-usdc-audit.json',...audit},{
    status:503,headers:{'cache-control':'no-store','retry-after':'60'}
  });
}
