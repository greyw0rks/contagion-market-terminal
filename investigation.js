const archiveUrl = '/evidence/orca-sol-usdc.json';
const evidenceDate = value => new Date(value).toISOString().slice(0,19).replace('T',' ') + ' UTC';
const safe = value => String(value).replace(/[&<>"']/g,character => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[character]));
const explorer = (type,address) => 'https://explorer.solana.com/' + type + '/' + encodeURIComponent(address);
let archiveRequest;

function tokenQuantity(value,decimals,showSign = false) {
  const raw = BigInt(value);
  const prefix = raw < 0n ? '−' : raw > 0n && showSign ? '+' : '';
  const absolute = (raw < 0n ? -raw : raw).toString().padStart(decimals+1,'0');
  const integral = new Intl.NumberFormat('en-US').format(BigInt(absolute.slice(0,-decimals)));
  const decimal = absolute.slice(-decimals).replace(/0+$/,'');
  return prefix + integral + (decimal ? '.'+decimal : '');
}

async function getEvidence(url) {
  const response = await fetch(url,{headers:{accept:'application/json'},signal:AbortSignal.timeout(16000)});
  if (!response.ok) throw new Error('Evidence unavailable');
  return response.json();
}

function evidenceCoverage(report,archived) {
  const {counts,events,reserveSnapshot,pool} = report;
  const captured = evidenceDate(report.capturedAt);
  const condition = archived ? 'Archived snapshot' : 'Recent verified sample';
  return `<section class="research-panel evidence-heading">
    <div class="panel-heading"><div><span class="badge">${condition}</span><h2>${safe(pool.name)}</h2>
    <p>${safe(counts.verified)} of ${safe(counts.candidates)} candidate transactions verified. ${safe(counts.excluded)} outside the classifier and ${safe(counts.unavailable)} unavailable.</p></div>
    <a class="button dark" href="${explorer('address',pool.address)}" target="_blank" rel="noopener noreferrer">Pool on Solana Explorer</a></div>
    <p>Captured ${captured}. Verified swaps span ${evidenceDate(events.at(-1).time)} through ${evidenceDate(events[0].time)}. Reserve snapshot slot ${safe(reserveSnapshot.slot)}.</p>
    <p class="evidence-muted">CoinGecko discovers candidate signatures. Solana RPC supplies finalized transaction and reserve records. Totals cover this pool and verified sample.</p>
  </section>`;
}

function swapEvidence(event) {
  const flow = safe(event.from) + ' → ' + safe(event.to);
  const changes = event.changes.map(change => `<tr><th scope="row">${safe(change.symbol)}</th>
    <td>${tokenQuantity(change.before,change.decimals)}</td><td>${tokenQuantity(change.after,change.decimals)}</td>
    <td>${tokenQuantity(change.delta,change.decimals,true)}</td>
    <td><a class="text-link" href="${explorer('address',change.mint)}" target="_blank" rel="noopener noreferrer">Mint</a></td></tr>`).join('');
  return `<details class="evidence-swap"><summary><strong>${flow}</strong><span>Slot ${safe(event.slot)} · ${evidenceDate(event.time)}</span></summary>
    <p class="evidence-signature">${safe(event.signature)}</p>
    <a class="text-link" href="${explorer('tx',event.signature)}" target="_blank" rel="noopener noreferrer">Verify transaction</a>
    <div class="table-wrap"><table><thead><tr><th scope="col">Vault token</th><th scope="col">Before</th><th scope="col">After</th><th scope="col">Vault change</th><th scope="col">Asset</th></tr></thead>
    <tbody>${changes}</tbody></table></div></details>`;
}

function poolSections(report) {
  const net = report.net.map(item => `<div><span>${safe(item.symbol)} net into pool</span><strong>${tokenQuantity(item.raw,item.decimals,true)}</strong></div>`).join('');
  const reserves = report.reserveSnapshot.reserves.map(asset => `<tr><th scope="row">${safe(asset.symbol)}</th>
    <td>${tokenQuantity(asset.raw,asset.decimals)}</td><td><a class="text-link" href="${explorer('address',asset.vault)}" target="_blank" rel="noopener noreferrer">Verify vault account</a></td></tr>`).join('');
  const largest = report.events.reduce((current,event) => event.outflowShareBps > current.outflowShareBps ? event : current);
  const share = largest.outflowShareBps === 0 ? 'Less than 0.01%' : (largest.outflowShareBps/100).toFixed(2)+'%';
  return {
    swaps:`<section class="research-panel"><h2>Verified directional swaps</h2><div class="evidence-metrics">${net}</div><p>Positive amounts entered the pool. Negative amounts left the pool. These are token-unit swap movements.</p>
      ${report.events.map(swapEvidence).join('')}</section>`,
    reserves:`<section class="research-panel"><h2>Verified pool dependencies</h2><p>Orca pool → SOL vault and USDC vault. Balances are onchain token units at slot ${safe(report.reserveSnapshot.slot)}.</p>
      <div class="table-wrap"><table><thead><tr><th scope="col">Reserve asset</th><th scope="col">Snapshot balance</th><th scope="col">Evidence</th></tr></thead><tbody>${reserves}</tbody></table></div></section>`,
    exposure:`<section class="research-panel"><h2>Observed reserve draw</h2><div class="evidence-metrics"><div><span>Largest verified share out of a vault</span><strong>${share}</strong></div></div>
      <p>${safe(largest.to)} left the vault in this swap. The share divides the outgoing amount by that vault’s balance immediately before the transaction, rounded down to basis points.</p><p>This scope covers one pool. System-wide stress and lending exposure require separate sources.</p>${swapEvidence(largest)}</section>`
  };
}

function evidenceMethod(report) {
  return `<section class="research-panel"><h2>Method and evidence</h2>
    <p>One finalized transaction signature is counted once. The classifier requires one supported Orca swap touching this pool and both vaults, exactly one matching token transfer per vault, and opposing vault changes confirmed by pre- and post-transaction balances.</p>
    <p>Unclassified and unavailable candidates are excluded. The recent-trade discovery window is bounded by up to eight signatures. The sample aggregates movement in token units and does not estimate sector totals, LP withdrawals, or lending losses.</p>
    <p>Methodology version <code>${safe(report.methodology)}</code>.</p>
    <a class="text-link" href="${archiveUrl}" download>Download archived report JSON</a>
  </section>`;
}

async function renderInvestigation(content,route) {
  const archiveOnly = route === 'investigation' || route === 'research';
  content.innerHTML = '<section class="research-panel"><p role="status">Loading verified Solana evidence…</p></section>';
  const loading = content.firstElementChild;
  let report;
  let archived = archiveOnly;
  try {
    if (!archiveOnly) {
      try { report = await getEvidence('/api/investigation'); }
      catch { archived = true; }
    }
    if (archived) {
      archiveRequest ??= getEvidence(archiveUrl).catch(error => {
        archiveRequest = undefined;
        throw error;
      });
      report = await archiveRequest;
    }
    if (content.firstElementChild !== loading) return;
    const sections = poolSections(report);
    const panels = {
      flows:[sections.swaps],graph:[sections.reserves],liquidity:[sections.reserves],
      risk:[sections.exposure,sections.reserves],
      research:[sections.swaps,sections.reserves,sections.exposure],
      investigation:[sections.swaps,sections.reserves,sections.exposure]
    };
    const link = archiveOnly ? '' : '<section class="research-panel"><a class="text-link" href="#investigation">Read the archived investigation</a></section>';
    const fallback = archived && !archiveOnly ? '<p class="badge" role="status">Recent evidence unavailable. Showing the dated archive.</p>' : '';
    content.innerHTML = fallback + evidenceCoverage(report,archived) + panels[route].join('') + evidenceMethod(report) + link;
  } catch {
    if (content.firstElementChild === loading) content.innerHTML = '<section class="research-panel"><p role="status">Solana evidence is currently unavailable.</p></section>';
  }
}
