import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';

test('overlapping cold requests share one healthy upstream fetch',async t => {
  const {default:worker} = await import('../worker.mjs?test=overlap');
  let release;
  const open = new Promise(resolve => {release=resolve});
  const now = Math.floor(Date.now()/1000);
  const upstream = t.mock.method(globalThis,'fetch',async () => {
    await open;
    return Response.json({solana:{usd:71.23,usd_24h_change:null,last_updated_at:now}});
  });
  const request = new Request('http://test.local/api/market-quotes');
  const env = {COINGECKO_API_KEY:'test'};
  const headersPending = [worker.fetch(request,env),worker.fetch(request,env)];
  release();
  for (const response of await Promise.all(headersPending)) {
    assert.equal(response.status,200);
    const data = await response.json();
    assert.deepEqual(data.coverage,{requested:6,available:1,missing:['BTC','ETH','USDC','JUP','BONK']});
    assert.equal(data.quotes[0].change,null);
  }
  assert.equal(upstream.mock.callCount(),1);
});

test('invalid and stale quotes preserve unavailable coverage',async t => {
  const {default:worker} = await import('../worker.mjs?test=stale');
  t.mock.method(globalThis,'fetch',async () => Response.json({
    solana:{usd:70,last_updated_at:Math.floor(Date.now()/1000)-1200},
    bitcoin:{usd:-2,last_updated_at:Math.floor(Date.now()/1000)}
  }));
  const response = await worker.fetch(new Request('http://test.local/api/market-quotes'),{COINGECKO_API_KEY:'test'});
  assert.equal(response.status,503);
  assert.equal((await response.json()).coverage.available,0);
});

test('archived events are unique and raw balances reconcile with displayed totals',async () => {
  const report = JSON.parse(await readFile(new URL('../evidence/orca-sol-usdc.json',import.meta.url),'utf8'));
  const signatures = new Set(report.events.map(event=>event.signature));
  assert.equal(signatures.size,report.events.length);
  assert.equal(signatures.size,report.counts.verified);
  assert.equal(report.counts.verified + report.counts.excluded + report.counts.unavailable,report.counts.candidates);
  for (const event of report.events) {
    const intoPool = event.changes.find(change=>change.symbol===event.from);
    const outOfPool = event.changes.find(change=>change.symbol===event.to);
    assert(BigInt(intoPool.delta)>0n && BigInt(outOfPool.delta)<0n);
    assert.equal(event.outflowShareBps,Number(-BigInt(outOfPool.delta)*10000n/BigInt(outOfPool.before)));
    assert.equal(event.explorer,'https://explorer.solana.com/tx/'+event.signature);
    for (const change of event.changes) assert.equal(BigInt(change.after)-BigInt(change.before),BigInt(change.delta));
  }
  for (const position of report.net) {
    const total = report.events.reduce((sum,event)=>sum+BigInt(event.changes.find(change=>change.symbol===position.symbol).delta),0n);
    assert.equal(total,BigInt(position.raw));
  }
});
