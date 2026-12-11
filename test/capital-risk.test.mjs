import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {MAX_TOTAL_SHOCK,simulateCascade} from '../cascade.mjs';

const evidence = name => readFile(new URL('../evidence/'+name+'.json',import.meta.url),'utf8').then(JSON.parse);
const liquidity = await evidence('orca-liquidity');
const borrowers = await evidence('kamino-risk');

test('dated LP audit has both directions and reconciles event signatures and instruction identity',() => {
  assert(liquidity.events.some(event=>event.kind==='Liquidity added'));
  assert(liquidity.events.some(event=>event.kind==='Liquidity removed'));
  const seen = new Set();
  for (const event of liquidity.events) {
    const key = event.signature+':'+event.instruction.outerIndex+':'+event.instruction.innerIndex;
    assert(!seen.has(key));
    seen.add(key);
    const candidate = liquidity.candidates.find(item=>item.signature===event.signature);
    assert.equal(candidate.status,'verified');
    assert(candidate.instructions.some(instruction=>JSON.stringify(instruction)===JSON.stringify(event.instruction)));
    assert.notEqual(event.authority,event.position);
    const direction = event.kind === 'Liquidity added' ? 1n : -1n;
    assert(event.changes.every(change=>BigInt(change.delta)*direction>=0n));
    assert(event.changes.some(change=>BigInt(change.delta)*direction>0n));
  }
});

test('dated borrower thresholds derive from current reserve pricing inputs at capture',() => {
  const {positions,reserves,excluded,requested,capturedAt,watchlist} = borrowers;
  assert.equal(positions.length+excluded.length,requested);
  assert.equal(new Set(positions.map(p=>p.address)).size,positions.length);
  assert.equal(watchlist.addresses.length,requested);
  const solPrice = Number(BigInt(reserves[0].priceSf))/2**60;
  for (const reserve of reserves) {
    assert(Date.parse(capturedAt)/1000-reserve.priceTimestamp<=900);
  }
  for (const p of positions) {
    assert(Math.abs(p.triggerPrice-solPrice*p.adjustedDebtUsd/p.thresholdUsd)<1e-9);
    assert(Math.abs(p.shockPct-(1-p.triggerPrice/solPrice)*100)<1e-9);
  }
});

test('cascade only activates each newly crossed obligation once and stops at the cap',() => {
  const data = {positions:[
    {address:'first',shockPct:7,debtUsd:100,collateralUsd:140,adjustedDebtUsd:100},
    {address:'second',shockPct:13,debtUsd:200,collateralUsd:300,adjustedDebtUsd:200},
    {address:'late',shockPct:82,debtUsd:400,collateralUsd:500,adjustedDebtUsd:400}
  ],quoteVaultUsd:200,market:{insolvencyRiskLtvPct:95,closeFactorPct:10,fullLiquidationBelowUsd:0,maxRepayUsd:500},
  reserves:[{minBonusBps:0}]};
  assert.deepEqual(simulateCascade(data,{shockPct:0}).rounds,[]);
  const result = simulateCascade(data,{shockPct:10,depthPct:50});
  assert.deepEqual(result.rounds.map(round=>round.positions),[['first'],['second']]);
  assert.equal(result.firstRoundDebtUsd,100);
  assert.equal(result.exposedDebtUsd,300);
  assert.equal(result.modeledSaleUsd,30);
  const capped = simulateCascade(data,{shockPct:60,depthPct:25});
  assert.equal(capped.finalShockPct,MAX_TOTAL_SHOCK);
  assert(capped.capped);
  assert.throws(()=>simulateCascade(data,{shockPct:NaN}),RangeError);
});
