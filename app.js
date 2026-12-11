const modules = {
  terminal: ['Market terminal', 'Latest CoinGecko USD prices and 24-hour changes.'],
  rotation: ['Capital rotation', 'Sector classifications and deduplicated Solana swap history are required to measure net buying.'],
  flows: ['Flow explorer', 'Inspect finalized SOL and USDC swaps in a monitored Orca pool.'],
  graph: ['Dependency graph', 'Follow the SOL and USDC mints from Orca’s vaults to Kamino’s lending reserves.'],
  cohorts: ['Wallet cohorts', 'Verified addresses and historical wallet activity are required to compare cohorts.'],
  risk: ['Systemic risk', 'Compare an observed Orca reserve draw with lending debt on the shared assets.'],
  radar: ['Risk radar', 'Verified historical observations are required to flag market anomalies.'],
  lab: ['Stress lab', 'Change the SOL shock and assumed liquidity depth for the monitored Kamino sample.'],
  cascade: ['Cascade', 'Model liquidation rounds and SOL selling feedback across the monitored Kamino obligations.'],
  liquidations: ['Liquidations', 'Estimate the SOL price at which sampled SOL-backed Kamino obligations would reach their liquidation thresholds.'],
  liquidity: ['Liquidity', 'Trace verified Orca additions and withdrawals to the position and authority that executed them.'],
  stable: ['Stablecoins', 'The market feed includes the latest CoinGecko USDC price.'],
  rwa: ['Tokenized assets', 'A verified Solana asset registry and instrument-level prices are required to track tokenized assets.'],
  replay: ['Market replay', 'Review the dated Orca sample and the outcomes for each candidate transaction.'],
  research: ['Research', 'Read the archived Orca investigation and inspect the calculations and evidence.'],
  investigation: ['Orca investigation', 'A reproducible record of finalized swaps and pool reserves.'],
  alerts: ['Alerts', 'Continuous data ingestion and a delivery service are required to run threshold alerts.'],
  developer: ['Developer', 'The market quotes endpoint serves USD prices and 24-hour changes for the terminal.']
};
const symbols = ['SOL','BTC','ETH','USDC','JUP','BONK'];
const evidenceRoutes = new Set(['flows','graph','risk','research','investigation','replay']);
const state = {quotes:[], feed:'current',pending:false, failure:'', route:'', requestedAt:0};
const quotesApi = '/api/market-quotes';
const byId = id => document.getElementById(id);
const number = (value,digits) => new Intl.NumberFormat('en-US',{minimumFractionDigits:digits,maximumFractionDigits:digits}).format(value);
const price = value => '$' + number(value,value < .001 ? 8 : value < 2 ? 4 : 2);
const change = value => Number.isFinite(value) ? (value < 0 ? '−' : value > 0 ? '+' : '') + number(Math.abs(value),2) + '%' : '—';
const direction = value => value > 0 ? 'positive' : value < 0 ? 'negative' : '';
const iso = timestamp => new Date(timestamp * 1000).toISOString();
const time = timestamp => iso(timestamp).slice(0,19).replace('T',' ') + ' UTC';

function quoteStatus(expected,quotes) {
  if (!quotes.length) return state.failure || (state.pending ? 'Connecting to CoinGecko…' : 'Market quotes unavailable.');
  const missing = expected.filter(symbol => !quotes.some(quote => quote.symbol === symbol));
  const coverage = quotes.length + ' of ' + expected.length + ' assets';
  const freshness = state.feed === 'cached' ? ' · Last available quotes' : '';
  const age = time(Math.min(...quotes.map(quote => quote.updatedAt)));
  return 'CoinGecko Pro · ' + coverage + freshness + ' · Oldest quote ' + age +
    (missing.length ? ' · Unavailable: ' + missing.join(', ') : '');
}

function renderLandingQuotes() {
  byId('landing-quotes').innerHTML = state.quotes.map(quote => `<div class="strip-quote">
    <b>${quote.symbol}</b><strong>${price(quote.price)}</strong><span class="change ${direction(quote.change)}">${change(quote.change)}</span></div>`).join('');
  byId('landing-status').textContent = quoteStatus(symbols,state.quotes);
}

function renderTerminal(navigation = true) {
  if (!state.route) return;
  const [title,summary] = modules[state.route];
  byId('terminal-title').textContent = title;
  byId('terminal-summary').textContent = summary;
  if (navigation) byId('research-nav').innerHTML = Object.entries(modules).map(([key,[label]]) =>
    `<a href="#${key}" ${state.route === key ? 'aria-current="page"' : ''}>${label}</a>`).join('');
  const content = byId('terminal-content');
  if (['terminal','stable'].includes(state.route)) {
    const stableOnly = state.route === 'stable';
    const quotes = stableOnly ? state.quotes.filter(quote => quote.symbol === 'USDC') : state.quotes;
    const expected = stableOnly ? ['USDC'] : symbols;
    content.innerHTML = `<section class="research-panel"><div class="panel-heading"><div><h2>${stableOnly ? 'USDC market price' : 'Market quotes'}</h2>
      <p role="status">${quoteStatus(expected,quotes)}</p></div>
      <button type="button" class="button dark" id="refresh" aria-disabled="${state.pending}">Refresh</button></div>
      ${quotes.length ? `<div class="table-wrap"><table><thead><tr><th scope="col">Asset</th><th scope="col">USD price</th><th scope="col">24h change</th><th scope="col">Provider update</th></tr></thead>
      <tbody>${expected.map(symbol => {
        const quote = quotes.find(item => item.symbol === symbol);
        return quote
          ? `<tr><th scope="row">${symbol}</th><td>${price(quote.price)}</td><td class="${direction(quote.change)}">${change(quote.change)}</td><td><time datetime="${iso(quote.updatedAt)}">${time(quote.updatedAt)}</time></td></tr>`
          : `<tr><th scope="row">${symbol}</th><td colspan="3">Unavailable</td></tr>`;
      }).join('')}</tbody></table></div>` : ''}
      </section>`;
    byId('refresh').addEventListener('click',() => {
      if (!state.pending) refreshQuotes(true);
    });
    return;
  }
  if (['liquidity','liquidations','cascade','lab'].includes(state.route)) {
    const route = state.route;
    import('./capital-risk.js').then(({renderCapitalRisk}) => {
      if (state.route === route) renderCapitalRisk(content,route);
    }).catch(() => {
      if (state.route === route) content.textContent = 'Capital risk evidence is currently unavailable.';
    });
    return;
  }
  if (evidenceRoutes.has(state.route)) {
    renderInvestigation(content,state.route);
    return;
  }
  content.innerHTML = state.route === 'developer'
    ? '<section class="research-panel"><h2>Market quotes endpoint</h2><p><code>GET /api/market-quotes</code></p><p>Each quote includes its asset symbol, USD price, 24-hour change, and provider timestamp in Unix seconds.</p></section>'
    : `<section class="research-panel"><span class="badge">SOURCE PENDING</span><h2>${title} coverage</h2><p>${summary}</p></section>`;
}

function refreshViews() {
  const hadFocus = document.activeElement?.id === 'refresh';
  renderLandingQuotes();
  if (['terminal','stable'].includes(state.route)) renderTerminal(false);
  if (hadFocus) byId('refresh')?.focus();
}

async function refreshQuotes(force = false) {
  if (state.pending || (!force && (document.hidden || Date.now() - state.requestedAt < 120000))) return;
  if (location.protocol === 'file:') {
    state.failure = 'Live prices are available on the hosted terminal.';
    refreshViews();
    return;
  }
  state.pending = true;
  state.requestedAt = Date.now();
  state.failure = '';
  refreshViews();
  try {
    const response = await fetch(quotesApi,{headers:{accept:'application/json'},signal:AbortSignal.timeout(10000)});
    if (!response.ok) throw new Error('Market feed unavailable');
    const body = await response.json();
    state.feed = body.feed === 'cached' ? 'cached' : 'current';
    const now = Date.now() / 1000;
    const bySymbol = new Map(body.quotes.filter(quote =>
      symbols.includes(quote.symbol) && Number.isFinite(quote.price) && quote.price > 0 &&
      Number.isFinite(quote.updatedAt) && quote.updatedAt >= now - 600 && quote.updatedAt <= now + 60
    ).map(quote => [quote.symbol,quote]));
    state.quotes = symbols.flatMap(symbol => bySymbol.has(symbol) ? [bySymbol.get(symbol)] : []);
    if (!state.quotes.length) throw new Error('No recent market quotes');
  } catch {
    state.quotes = [];
    state.failure = 'CoinGecko prices are currently unavailable.';
  } finally {
    state.pending = false;
    refreshViews();
  }
}

function route(focus = false) {
  const key = location.hash.slice(1);
  if (key === 'main' && state.route) return;
  const nextRoute = Object.hasOwn(modules,key) ? key : '';
  const changed = state.route !== nextRoute;
  if (nextRoute) byId('launch-film').pause();
  state.route = nextRoute;
  byId('landing').hidden = Boolean(nextRoute);
  byId('terminal').hidden = !nextRoute;
  document.title = nextRoute ? modules[nextRoute][0] + ' | CONTAGION' : 'CONTAGION — Solana market intelligence';
  if (nextRoute) {
    renderTerminal();
    if (focus) byId('terminal-title').focus({preventScroll:true});
    window.scrollTo(0,0);
  } else if (['film','coverage'].includes(key)) {
    requestAnimationFrame(() => byId(key).scrollIntoView());
  } else if (changed && !key) {
    window.scrollTo(0,0);
    byId('hero-title').setAttribute('tabindex','-1');
    byId('hero-title').focus({preventScroll:true});
  }
}

document.querySelector('.skip').addEventListener('click',event => {
  event.preventDefault();
  const target = byId(state.route ? 'terminal-title' : 'main');
  target.focus({preventScroll:true});
  target.scrollIntoView({block:'start'});
});
window.addEventListener('hashchange',() => route(true));
document.addEventListener('visibilitychange',() => refreshQuotes());
route();
refreshQuotes();
setInterval(refreshQuotes,120000);
