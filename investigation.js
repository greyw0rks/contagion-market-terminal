const originalArchiveUrl = '/evidence/orca-sol-usdc.json';
const archiveUrl = '/evidence/orca-sol-usdc-audit.json';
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
  const condition = archived ? 'Archived snapshot' : 'Recent at capture';
  const window = report.observation ? `<p>Observation window ${evidenceDate(report.observation.start)} to ${evidenceDate(report.observation.end)}. Transactions are checked by finalized block time.</p>` : '';
  return `<section class="research-panel evidence-heading">
    <div class="panel-heading"><div><span class="badge">${condition}</span><h2>${safe(pool.name)}</h2>
    <p>${safe(counts.verified)} of ${safe(counts.candidates)} candidate transactions verified. ${safe(counts.excluded)} excluded and ${safe(counts.unavailable)} unavailable.</p></div>
    <a class="button dark" href="${explorer('address',pool.address)}" target="_blank" rel="noopener noreferrer">Pool on Solana Explorer</a></div>
    ${window}<p>Captured ${captured}. Verified swaps span ${evidenceDate(events.at(-1).time)} through ${evidenceDate(events[0].time)}. Reserve snapshot slot ${safe(reserveSnapshot.slot)}.</p>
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
    ${event.instruction ? `<p>${describeInstruction(event.instruction)}</p>` : ''}
    <a class="text-link" href="${explorer('tx',event.signature)}" target="_blank" rel="noopener noreferrer">Verify transaction</a>
    <div class="table-wrap"><table><thead><tr><th scope="col">Vault token</th><th scope="col">Before</th><th scope="col">After</th><th scope="col">Vault change</th><th scope="col">Asset</th></tr></thead>
    <tbody>${changes}</tbody></table></div></details>`;
}

function describeInstruction(instruction) {
  const index = instruction.outerIndex + (instruction.innerIndex === null ? '' : '/' + instruction.innerIndex);
  return `Orca <code>${safe(instruction.name)}</code> · instruction index ${safe(index)} (zero-based)`;
}

function candidateAudit(report) {
  if (!report.candidates) return '';
  const reasons = {
    rpc_unavailable:'Finalized transaction unavailable from RPC',
    rpc_rate_limited:'Solana RPC rate limit',
    rpc_http_error:'Solana RPC HTTP error',
    rpc_response_error:'Solana RPC returned an error',
    rpc_record_missing:'Finalized transaction record missing',
    missing_block_time:'Missing or invalid finalized block time',
    outside_observation_window:'Finalized block time outside the observation window',
    slot_mismatch:'Discovery slot and finalized slot differ',
    unverified_swap_instruction_or_balances:'Supported instruction and vault changes could not be verified',
    matched_instruction_and_vault_changes:'Matched Orca instruction and exact vault transfers'
  };
  const rows = report.candidates.map(candidate => `<tr>
    <th scope="row"><a href="${explorer('tx',candidate.signature)}" target="_blank" rel="noopener noreferrer" title="${safe(candidate.signature)}">${safe(candidate.signature.slice(0,8))}…${safe(candidate.signature.slice(-7))}</a></th>
    <td>${safe(candidate.discoverySlot ?? '—')}</td><td>${candidate.discoveryTime ? evidenceDate(candidate.discoveryTime) : '—'}</td>
    <td>${candidate.blockTime ? evidenceDate(candidate.blockTime) : '—'}</td>
    <td>${safe(candidate.status)}</td><td>${safe(reasons[candidate.reason] ?? candidate.reason)}</td>
    <td>${candidate.instruction ? describeInstruction(candidate.instruction) : '—'}</td></tr>`).join('');
  return `<section class="research-panel"><h2>Candidate audit</h2>
    <p>${safe(report.discovery.source)} returned ${safe(report.discovery.rowsReturned)} rows. The ledger records the selected signatures in discovery order, including every exclusion and unavailable RPC record.</p>
    <div class="table-wrap"><table><thead><tr><th scope="col">Signature</th><th scope="col">Discovery slot</th><th scope="col">Discovery time</th><th scope="col">Finalized block time</th><th scope="col">Outcome</th><th scope="col">Reason</th><th scope="col">Instruction</th></tr></thead>
    <tbody>${rows}</tbody></table></div></section>`;
}

function lendingExposure(report) {
  const snapshot = report.lending;
  if (!snapshot?.reserves.length) return '<section class="research-panel"><h2>Shared Kamino reserves</h2><p>Kamino reserve evidence is unavailable for this snapshot.</p></section>';
  const rows = report.reserveSnapshot.reserves.map(asset => {
    const reserve = snapshot.reserves.find(item=>item.mint === asset.mint);
    if (!reserve) return `<tr><th scope="row">${safe(asset.symbol)}</th><td colspan="5">Reserve evidence unavailable</td></tr>`;
    const utilization = reserve.borrowedShareBps === null ? '—' : (reserve.borrowedShareBps/100).toFixed(2)+'%';
    return `<tr><th scope="row">${safe(asset.symbol)}</th><td>${tokenQuantity(reserve.borrowedRaw,reserve.decimals)}</td>
      <td>${tokenQuantity(reserve.availableRaw,reserve.decimals)}</td><td>${utilization}</td>
      <td>${safe(reserve.updatedSlot)}</td><td><a href="${explorer('address',reserve.address)}" target="_blank" rel="noopener noreferrer">Kamino reserve</a></td></tr>`;
  }).join('');
  return `<section class="research-panel"><h2>Shared Kamino lending exposure</h2>
    <p>These Orca vault mints also back reserves in the <a href="${explorer('address',snapshot.market)}" target="_blank" rel="noopener noreferrer">Kamino main market</a>. Reserve balances were read from finalized Solana accounts at slot ${safe(snapshot.slot)}.</p>
    <p>Borrowed share is outstanding debt divided by outstanding debt plus available reserve liquidity. Debt shown in tokens is rounded down to one base unit. Follow the shared mints to <a class="text-link" href="#liquidity">verified LP activity</a>, <a class="text-link" href="#liquidations">borrower thresholds</a> and the <a class="text-link" href="#cascade">cascade model</a>.</p>
    <div class="table-wrap"><table><thead><tr><th scope="col">Shared reserve mint</th><th scope="col">Outstanding debt</th><th scope="col">Available liquidity</th><th scope="col">Borrowed share</th><th scope="col">Reserve update slot</th><th scope="col">Evidence</th></tr></thead>
    <tbody>${rows}</tbody></table></div></section>`;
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
      <p>${safe(largest.to)} left the vault in this swap. The share divides the outgoing amount by that vault’s balance immediately before the transaction, rounded down to basis points.</p>${swapEvidence(largest)}</section>`
  };
}

function evidenceMethod(report) {
  return `<section class="research-panel"><h2>Method and evidence</h2>
    <p>One finalized transaction signature is counted once. The classifier requires one supported Orca swap touching this pool and both vaults, exactly one matching token transfer per vault, and opposing vault changes confirmed by pre- and post-transaction balances.</p>
    <p>Up to eight unique signatures are selected. Verified swaps fall inside the observation window and reconcile in token units. This sample covers one pool.</p>
    <p>Methodology version <code>${safe(report.methodology)}</code>.</p>
    <a class="text-link" href="${archiveUrl}" download>Download audited report JSON</a>
    <p><a class="text-link" href="${originalArchiveUrl}">Original December 4 report</a></p>
  </section>`;
}

async function renderInvestigation(content,route) {
  const archiveOnly = ['investigation','research','replay'].includes(route);
  content.innerHTML = '<section class="research-panel"><p role="status">Loading verified Solana evidence…</p></section>';
  const loading = content.firstElementChild;
  let report;
  let archived = archiveOnly;
  try {
    if (!archiveOnly) {
      try {
        report = await getEvidence('/api/investigation');
        if (!report.observation || !report.events.length) throw new Error('Recent coverage unavailable');
      }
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
    const lending = lendingExposure(report);
    const panels = {
      flows:[sections.swaps],graph:[sections.reserves,lending],liquidity:[sections.reserves],
      risk:[sections.exposure,lending,sections.reserves],
      research:[sections.swaps,sections.reserves,sections.exposure,lending],
      investigation:[sections.swaps,sections.reserves,sections.exposure,lending],replay:[sections.swaps,sections.reserves]
    };
    const riskLink = route === 'flows' ? '<p><a class="text-link" href="#risk">See the shared lending exposure</a></p>' : '';
    const link = archiveOnly ? '' : '<section class="research-panel"><a class="text-link" href="#investigation">Read the archived investigation</a>' + riskLink + '</section>';
    const fallback = archived && !archiveOnly ? '<p class="badge" role="status">Recent evidence unavailable. Showing the dated archive.</p>' : '';
    content.innerHTML = fallback + evidenceCoverage(report,archived) + panels[route].join('') + candidateAudit(report) + evidenceMethod(report) + link;
  } catch {
    if (content.firstElementChild === loading) content.innerHTML = '<section class="research-panel"><p role="status">Solana evidence is currently unavailable.</p></section>';
  }
}
