import {simulateCascade} from './cascade.mjs';

const base = '/evidence/';
const lpArchive = base+'orca-liquidity.json';
const borrowerArchive = base+'kamino-risk.json';
const address = (value,label) => '<a class="text-link" href="https://explorer.solana.com/address/'+encodeURIComponent(value)+'" target="_blank" rel="noopener noreferrer">'+label+'</a>';
const tx = signature => '<a class="text-link" href="https://explorer.solana.com/tx/'+encodeURIComponent(signature)+'" target="_blank" rel="noopener noreferrer">Verify transaction</a>';
const short = value => value.slice(0,7)+'…'+value.slice(-5);
const usdRisk = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2}).format;
const percent = value => value.toFixed(2)+'%';
const signedMove = value => value ? '−'+percent(value) : '0.00%';
let request;

function live() {
  request ??= getEvidence('/api/capital-risk').catch(()=>null).finally(()=> {request = undefined;});
  return request;
}

function lpEvidence(event) {
  const amounts = event.changes.map(change=>'<span>'+tokenQuantity(change.delta,change.decimals,true)+' '+safe(change.symbol)+'</span>').join(' · ');
  return `<details class="evidence-swap"><summary><strong>${safe(event.kind)} · ${amounts}</strong><span>${evidenceDate(event.time)}</span></summary>
    <p>Position ${address(event.position,safe(event.position))}</p>
    <p>Position authority ${address(event.authority,safe(event.authority))} · ${event.transactionSigner ? 'transaction signer' : 'instruction authority'}</p>
    <p>Finalized slot ${safe(event.slot)} · ${describeInstruction(event.instruction)}</p>
    <p>${tx(event.signature)}</p></details>`;
}

function liquidityPanel(archive,recent) {
  const events = archive.events;
  const adds = events.filter(event=>event.kind === 'Liquidity added').length;
  return `<section class="research-panel"><h2>Verified Orca LP attribution</h2>
    <p>Orca SOL / USDC · Position authority is the account passed to Orca when adding or removing liquidity. Each movement reconciles instruction-level SPL transfers against the transaction’s vault balances.</p>
    <p>Swaps and fee collections can appear in the same transaction. LP amounts count the transfers made by the verified liquidity instruction.</p>
    <p>${address(archive.pool.address,'Orca pool on Solana Explorer')} · <a class="text-link" href="#graph">View pool and lending dependencies</a></p></section>
    <section class="research-panel"><h2>Recent LP sample</h2>
    <p>${recent ? 'Checked '+safe(recent.checked)+' of '+safe(recent.returned)+' recent pool signatures. The sample uses finalized block times within 15 minutes.' : 'The live LP sample is currently unavailable.'}</p>
    ${recent?.events.length ? recent.events.map(lpEvidence).join('') : '<p>The dated evidence below includes verified LP movements.</p>'}</section>
    <section class="research-panel"><h2>Dated LP evidence</h2>
    <p>Captured ${evidenceDate(archive.capturedAt)}. ${safe(adds)} verified additions and ${safe(events.length-adds)} verified withdrawals across ${safe(archive.candidates.length)} selected signatures.</p>
    <p><a class="text-link" href="${lpArchive}" download>Download LP evidence and candidate audit</a></p>
    ${events.slice(0,3).map(lpEvidence).join('')}
    ${events.filter(event=>event.kind === 'Liquidity removed').slice(0,4).filter(event=>!events.slice(0,3).includes(event)).map(lpEvidence).join('')}
    <p><a class="text-link" href="#liquidations">See borrower exposure to the same SOL and USDC mints</a></p></section>`;
}

function borrowerContext(snapshot,archived) {
  const [sol,usdc] = snapshot.reserves;
  return `<section class="research-panel"><span class="badge">${archived ? 'Dated fallback snapshot' : 'Finalized snapshot'}</span>
    <h2>Kamino SOL collateral and USDC debt</h2>
    <p>${safe(snapshot.positions.length)} of ${safe(snapshot.requested)} selected obligations modeled · slot ${safe(snapshot.slot)} · ${evidenceDate(snapshot.capturedAt)}</p>
    <p>SOL ${usdRisk(Number(BigInt(sol.priceSf))/2**60)} and USDC ${usdRisk(Number(BigInt(usdc.priceSf))/2**60)} use Kamino’s recorded prices. Old obligation balances are repriced with reserve exchange and cumulative borrow rates.</p>
    <p>Coverage is a targeted watchlist of single-collateral, single-debt obligations in the main market’s default risk group. ${safe(snapshot.excluded.length)} accounts were excluded. USDC price and other inputs stay fixed under the shock.</p>
    <p>${address(sol.address,'SOL reserve')} · ${address(usdc.address,'USDC reserve')} · ${address(snapshot.market.address,'Kamino market')} ·
    <a class="text-link" href="${archived ? borrowerArchive : '/api/capital-risk'}" download>Download snapshot and inputs</a></p></section>`;
}

function borrowers(snapshot) {
  const rows = snapshot.positions.map(p=>`<tr><th scope="row">${address(p.address,safe(short(p.address)))}</th>
    <td>${usdRisk(p.collateralUsd)}</td><td>${usdRisk(p.debtUsd)}</td>
    <td>${p.health.toFixed(3)}×</td><td>${usdRisk(p.triggerPrice)}</td>
    <td>${p.shockPct <= 0 ? 'At threshold' : signedMove(p.shockPct)}</td></tr>`).join('');
  const grid = [5,10,15,20,25,30].map(shock => {
    const exposed = snapshot.positions.filter(p=>p.shockPct <= shock);
    const debt = exposed.reduce((sum,p)=>sum+p.debtUsd,0);
    return `<div><span>${signedMove(shock)} SOL · ${exposed.length} obligations</span><strong>${usdRisk(debt)}</strong></div>`;
  }).join('');
  return `<section class="research-panel"><h2>Debt exposed by SOL shock</h2>
    <p>Each total adds the outstanding debt of sampled obligations at or beyond the modeled price threshold. The trigger price is where risk-adjusted debt equals the collateral value multiplied by Kamino’s liquidation threshold.</p>
    <div class="evidence-metrics">${grid}</div><p><a class="text-link" href="#cascade">Simulate subsequent rounds of selling</a></p></section>
    <section class="research-panel"><h2>Borrower-level liquidation thresholds</h2><p>Health is the liquidation threshold value divided by risk-adjusted debt. A value of 1.0 marks the estimated boundary.</p>
    <div class="table-wrap"><table><thead><tr><th scope="col">Obligation</th><th scope="col">SOL collateral</th><th scope="col">USDC debt</th><th scope="col">Health</th><th scope="col">SOL trigger price</th><th scope="col">Move to threshold</th></tr></thead>
    <tbody>${rows}</tbody></table></div></section>`;
}

function cascadePanel(snapshot) {
  return `<section class="research-panel"><h2>Liquidation cascade model</h2>
    <p>A SOL price shock can push Kamino obligations past their liquidation thresholds. The model estimates one repayment and SOL sale per newly eligible obligation, then feeds the combined sale back into the next round.</p>
    <div class="scenario-controls">
      <label>Initial SOL decline <input id="initial-shock" type="range" min="0" max="60" step="0.1" value="10"><output for="initial-shock" id="shock-output">10%</output></label>
      <label>Assumed market depth <input id="depth-scale" type="range" min="25" max="200" step="5" value="100"><output for="depth-scale" id="depth-output">100%</output></label>
    </div>
    <div id="cascade-result"></div>
    <p class="evidence-muted">The observed Orca USDC vault is valued at ${usdRisk(snapshot.quoteVaultUsd)}. The depth slider scales that amount. Every 1% of this reference sold adds one percentage point to the assumed SOL decline, up to a total of 80%. The model assumes seized SOL is sold, uses the market’s repayment limits and the minimum SOL liquidation bonus, and counts each obligation once. Results describe a hypothetical feedback path with a linear price-impact proxy.</p>
    <p>${address(snapshot.quoteVault,'Verify Orca USDC vault')} · <a class="text-link" href="#liquidity">Inspect observed LP movements</a></p></section>`;
}

function connectScenario(content,snapshot) {
  const initial = content.querySelector('#initial-shock');
  const depth = content.querySelector('#depth-scale');
  const result = content.querySelector('#cascade-result');
  const draw = () => {
    content.querySelector('#shock-output').value = percent(initial.valueAsNumber);
    content.querySelector('#depth-output').value = percent(depth.valueAsNumber);
    const response = simulateCascade(snapshot,{shockPct:initial.valueAsNumber,depthPct:depth.valueAsNumber});
    const rows = response.rounds.map(r=>`<tr><th scope="row">Round ${r.round}</th><td>${signedMove(r.shockPct)}</td>
      <td>${r.positions.length}</td><td>${usdRisk(r.exposedDebtUsd)}</td><td>${usdRisk(r.repaymentUsd)}</td><td>${usdRisk(r.saleUsd)}</td><td>${signedMove(r.nextShockPct)}</td></tr>`).join('');
    result.innerHTML = `<div class="evidence-metrics" role="status"><div><span>Debt exposed by initial shock</span><strong>${usdRisk(response.firstRoundDebtUsd)}</strong></div>
      <div><span>Additional debt exposed by feedback</span><strong>${usdRisk(response.exposedDebtUsd-response.firstRoundDebtUsd)}</strong></div>
      <div><span>Modeled final SOL move${response.capped ? ' · capped' : ''}</span><strong>${signedMove(response.finalShockPct)}</strong></div></div>
      ${rows ? '<div class="table-wrap"><table><thead><tr><th scope="col">Round</th><th scope="col">SOL move</th><th scope="col">New obligations</th><th scope="col">New debt exposed</th><th scope="col">Modeled repayment</th><th scope="col">Modeled SOL sale</th><th scope="col">Next SOL move</th></tr></thead><tbody>'+rows+'</tbody></table></div>' :
      '<p>No sampled obligations cross their thresholds under this shock.</p>'}`;
  };
  initial.addEventListener('input',draw);
  depth.addEventListener('input',draw);
  draw();
}

export async function renderCapitalRisk(content,route) {
  content.innerHTML = '<section class="research-panel"><p role="status">Loading finalized Solana evidence…</p></section>';
  const loading = content.firstElementChild;
  try {
    if (route === 'liquidity') {
      const [archive,current] = await Promise.all([getEvidence(lpArchive),live()]);
      if (content.firstElementChild === loading) content.innerHTML = liquidityPanel(archive,current?.liquidity);
      return;
    }
    const liveSnapshot = (await live())?.borrowers;
    const snapshot = liveSnapshot ?? await getEvidence(borrowerArchive);
    if (content.firstElementChild !== loading) return;
    const scenario = route !== 'liquidations';
    content.innerHTML = borrowerContext(snapshot,!liveSnapshot) + (scenario ? cascadePanel(snapshot) : borrowers(snapshot));
    if (scenario) connectScenario(content,snapshot);
  } catch {
    if (content.firstElementChild === loading) content.innerHTML = '<section class="research-panel"><p role="status">Capital risk evidence is currently unavailable.</p></section>';
  }
}
