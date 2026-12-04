const assets = /* SITE_ASSETS */ null;
const coins = [
  ['solana','SOL'], ['bitcoin','BTC'], ['ethereum','ETH'],
  ['usd-coin','USDC'], ['jupiter-exchange-solana','JUP'], ['bonk','BONK']
];
const maxAge = 10 * 60;
const refreshAfter = 2 * 60 * 1000;
const query = new URLSearchParams({
  ids: coins.map(([id]) => id).join(','),
  vs_currencies: 'usd',
  include_24hr_change: 'true',
  include_last_updated_at: 'true'
});
let cachedQuotes = [];
let nextRefresh = 0;
let pendingRefresh;
let refreshFailed = false;
const decoded = new Map();

function serveAsset(request, path, asset) {
  const headers = {
    'content-type':asset.type,
    'x-content-type-options':'nosniff',
    'cache-control':'no-cache'
  };
  if (!asset.binary) return new Response(request.method === 'HEAD' ? null : asset.body,{headers});
  if (!decoded.has(path)) decoded.set(path,Uint8Array.from(atob(asset.body),character => character.charCodeAt(0)));
  const bytes = decoded.get(path);
  headers['content-length'] = String(bytes.length);
  if (asset.type !== 'video/mp4') return new Response(request.method === 'HEAD' ? null : bytes,{headers});

  headers['accept-ranges'] = 'bytes';
  const range = request.headers.get('range');
  if (!range || request.method === 'HEAD') {
    return new Response(request.method === 'HEAD' ? null : bytes,{headers});
  }
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
  const start = match?.[1] ? Number(match[1]) : Math.max(0,bytes.length - Number(match?.[2]));
  const end = match?.[1] && match[2] ? Math.min(Number(match[2]),bytes.length - 1) : bytes.length - 1;
  if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || start > end) {
    headers['content-range'] = 'bytes */' + bytes.length;
    headers['content-length'] = '0';
    return new Response(null,{status:416,headers});
  }
  headers['content-range'] = 'bytes ' + start + '-' + end + '/' + bytes.length;
  headers['content-length'] = String(end - start + 1);
  return new Response(bytes.subarray(start,end + 1),{status:206,headers});
}

async function fetchProvider(key) {
  const response = await fetch('https://pro-api.coingecko.com/api/v3/simple/price?' + query, {
    headers: {accept:'application/json','x-cg-pro-api-key':key},
    signal: AbortSignal.timeout(7500)
  });
  if (!response.ok) throw new Error('CoinGecko quotes unavailable');
  const raw = await response.json();
  const now = Date.now() / 1000;
  const quotes = coins.flatMap(([id,symbol]) => {
    const item = raw[id];
    if (!Number.isFinite(item?.usd) || item.usd <= 0 || !Number.isFinite(item.last_updated_at) ||
        item.last_updated_at < now - maxAge || item.last_updated_at > now + 60) return [];
    return [{
      symbol, price:item.usd,
      change:Number.isFinite(item.usd_24h_change) ? item.usd_24h_change : null,
      updatedAt:item.last_updated_at
    }];
  });
  if (!quotes.length) throw new Error('No fresh market quotes');
  cachedQuotes = quotes;
  refreshFailed = false;
  nextRefresh = Date.now() + refreshAfter;
}

async function marketQuotes(key) {
  if (key && Date.now() >= nextRefresh) {
    pendingRefresh ??= fetchProvider(key).catch(() => {
      refreshFailed = true;
      nextRefresh = Date.now() + 30000;
    }).finally(() => { pendingRefresh = undefined; });
    await pendingRefresh;
  }
  const now = Date.now() / 1000;
  const quotes = key && cachedQuotes.filter(quote => quote.updatedAt >= now - maxAge);
  const available = quotes?.length ?? 0;
  const coverage = {
    requested:coins.length,available,
    missing:coins.filter(([,symbol]) => !quotes || !quotes.some(quote => quote.symbol === symbol)).map(([,symbol]) => symbol)
  };
  if (!quotes?.length) {
    return Response.json({error:'Market quotes unavailable',coverage}, {
      status:503,headers:{'cache-control':'no-store','retry-after':'30'}
    });
  }
  const oldestQuote = Math.min(...quotes.map(quote => quote.updatedAt));
  return Response.json({quotes,oldestQuote,coverage,feed:refreshFailed ? 'cached' : 'current'}, {
    headers:{'cache-control':refreshFailed ? 'no-store' : 'public, max-age=0, s-maxage=45'}
  });
}

export default {
  async fetch(request, env) {
    const {pathname} = new URL(request.url);
    if (pathname === '/api/market-quotes') {
      if (request.method !== 'GET') return new Response(null,{status:405,headers:{allow:'GET'}});
      return marketQuotes(env.COINGECKO_API_KEY);
    }
    if (!['GET','HEAD'].includes(request.method)) {
      return new Response(null,{status:405,headers:{allow:'GET, HEAD'}});
    }
    const assetPath = pathname === '/' ? '/index.html' : pathname;
    const asset = assets && Object.hasOwn(assets,assetPath) && assets[assetPath];
    if (!asset) return new Response('Page not found',{status:404});
    return serveAsset(request,assetPath,asset);
  }
};
