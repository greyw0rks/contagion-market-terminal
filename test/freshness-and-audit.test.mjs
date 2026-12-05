import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {EVENT_WINDOW_SECONDS,ORCA,POOL,investigate} from '../lib/orca-evidence.mjs';

const archive = JSON.parse(await readFile(new URL('../evidence/orca-sol-usdc-audit.json',import.meta.url),'utf8'));
const assets = archive.reserveSnapshot.reserves;
const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const signature = '3'.repeat(88);
const staleSignature = '4'.repeat(88);
const unavailableSignature = '5'.repeat(88);
const SPL = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const discriminator = name => createHash('sha256').update(name).digest().subarray(0,8);

function fromBase58(address) {
  let number = 0n;
  for (const char of address) number = number*58n+BigInt(alphabet.indexOf(char));
  return Buffer.from(number.toString(16).padStart(64,'0'),'hex');
}

function toBase58(bytes) {
  let number = BigInt('0x'+bytes.toString('hex'));
  let encoded = '';
  while (number > 0n) {
    encoded = alphabet[Number(number%58n)]+encoded;
    number /= 58n;
  }
  return encoded;
}

function rpcFixture(t,onlyStale = false) {
  const pool = Buffer.alloc(653);
  discriminator('account:Whirlpool').copy(pool,0);
  for (const [index,offset] of [101,181].entries()) {
    fromBase58(assets[index].mint).copy(pool,offset);
    fromBase58(assets[index].vault).copy(pool,offset+32);
  }
  const now = Math.floor(Date.now()/1000);
  const transaction = (key,blockTime) => {
    const balances = values => assets.map((asset,index) => ({
      accountIndex:index+1,mint:asset.mint,uiTokenAmount:{amount:values[index],decimals:asset.decimals}
    }));
    return {
      slot:11,blockTime,
      transaction:{signatures:[key],message:{accountKeys:[POOL,...assets.map(asset=>asset.vault)],instructions:[{programId:'router'}]}},
      meta:{err:null,preTokenBalances:balances(['100','100']),postTokenBalances:balances(['102','95']),innerInstructions:[
        {index:0,instructions:[
          {programId:ORCA,accounts:[POOL,...assets.map(asset=>asset.vault)],data:toBase58(discriminator('global:swap'))},
          {programId:SPL,parsed:{type:'transfer',info:{source:'owner-a',destination:assets[0].vault,amount:'2'}}},
          {programId:SPL,parsed:{type:'transfer',info:{source:assets[1].vault,destination:'owner-b',amount:'5'}}}
        ]}
      ]}
    };
  };
  t.mock.method(globalThis,'fetch',async (url,options) => {
    if (String(url).includes('coingecko')) return Response.json({data:(onlyStale?[staleSignature]:[signature,staleSignature,signature,unavailableSignature]).map(hash=>
      ({attributes:{tx_hash:hash,block_number:11,block_timestamp:new Date(now*1000).toISOString()}}))});
    const {method,params} = JSON.parse(options.body);
    if (method === 'getSlot') return Response.json({result:20});
    if (method === 'getAccountInfo') return Response.json({result:{value:{owner:ORCA,data:[pool.toString('base64')]}}});
    if (method === 'getMultipleAccounts') {
      const value = params[1].encoding === 'base64' ? [null,null] : assets.map(asset=>({
        owner:SPL,data:{parsed:{info:{owner:POOL,mint:asset.mint,tokenAmount:{amount:'100',decimals:asset.decimals}}}}
      }));
      return Response.json({result:{context:{slot:20},value}});
    }
    if (params[0] === unavailableSignature) return Response.json({result:null});
    return Response.json({result:transaction(params[0],now-(params[0]===staleSignature?EVENT_WINDOW_SECONDS+30:5))});
  });
}

test('finalized block time controls recency and selected inputs retain outcomes',async t => {
  rpcFixture(t);
  const report = await investigate('mock');
  assert.deepEqual(report.counts,{candidates:3,verified:1,unavailable:1,excluded:1});
  assert.equal(report.discovery.rowsReturned,4);
  assert.equal(report.events[0].signature,signature);
  assert.deepEqual(report.events[0].instruction,{outerIndex:0,innerIndex:0,name:'swap',discriminator:'f8c69e91e17587c8'});
  assert.deepEqual(report.candidates.map(candidate=>candidate.reason),[
    'matched_instruction_and_vault_changes','outside_observation_window','rpc_record_missing'
  ]);
  assert.equal(report.candidates[1].discoveryTime,report.candidates[0].discoveryTime);
  assert(Date.parse(report.candidates[1].blockTime)<Date.parse(report.observation.start));
  assert.deepEqual(report.net.map(item=>item.raw),['2','-5']);
  const staleOnly = await investigate('mock',{signatures:[staleSignature]});
  assert.deepEqual(staleOnly.events,[]);
  assert.equal(staleOnly.candidates[0].reason,'outside_observation_window');
});

test('stale-only requests return an unavailable status with a rejection audit',async t => {
  rpcFixture(t,true);
  const original = process.env.COINGECKO_API_KEY;
  process.env.COINGECKO_API_KEY = 'fixture';
  t.after(() => {
    if (original === undefined) delete process.env.COINGECKO_API_KEY;
    else process.env.COINGECKO_API_KEY = original;
  });
  const {default:handler} = await import('../api/investigation.mjs?fixture=stale-only');
  const response = await handler.fetch(new Request('https://local.test/api/investigation'));
  assert.equal(response.status,503);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const body = await response.json();
  assert.equal(body.counts.verified,0);
  assert.equal(body.candidates[0].reason,'outside_observation_window');
});

test('published audit reconciles all outcomes, instructions and Kamino calculations',() => {
  const {counts,candidates,events,lending,observation} = archive;
  assert(candidates.length>0 && events.length>0);
  assert.equal(counts.candidates,candidates.length);
  assert.equal(new Set(candidates.map(candidate=>candidate.signature)).size,candidates.length);
  assert.equal(counts.verified,events.length);
  assert.equal(counts.excluded, candidates.filter(candidate=>candidate.status==='excluded').length);
  assert.equal(counts.unavailable, candidates.filter(candidate=>candidate.status==='unavailable').length);
  for (const event of events) {
    assert(Date.parse(event.time)>=Date.parse(observation.start) && Date.parse(event.time)<=Date.parse(observation.end));
    assert.deepEqual(candidates.find(candidate=>candidate.signature===event.signature).instruction,event.instruction);
  }
  assert.equal(lending.reserves.length,2);
  const scale = 1n<<BigInt(lending.fractionBits);
  for (const reserve of lending.reserves) {
    assert(assets.some(asset=>asset.mint===reserve.mint));
    const debt=BigInt(reserve.borrowedAmountSf);
    assert.equal(BigInt(reserve.borrowedRaw),debt/scale);
    assert.equal(reserve.borrowedShareBps,Number(debt*10000n/(debt+BigInt(reserve.availableRaw)*scale)));
  }
});
