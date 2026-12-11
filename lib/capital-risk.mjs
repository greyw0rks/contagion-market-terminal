import {decodePool,KAMINO_MARKET,kaminoReserves,encodeAddress,POOL,rpc,FRACTION_SCALE} from './orca-evidence.mjs';
import {buildBorrowerSnapshot} from './kamino-risk.mjs';
import {inspectLiquidity} from './orca-liquidity.mjs';

const SPL_TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const commitment = 'finalized';
const options = {commitment,encoding:'base64'};
const ACCOUNT_PREFIX = [KAMINO_MARKET,kaminoReserves.SOL,kaminoReserves.USDC];

export function poolQuote(asset,account,reserve) {
  const b = Buffer.from(account?.data?.[0] ?? '','base64');
  if (account?.owner !== SPL_TOKEN || b.length !== 165 || encodeAddress(b.subarray(0,32)) !== asset.mint ||
      encodeAddress(b.subarray(32,64)) !== POOL) throw new Error('USDC pool vault unavailable');
  const raw = b.readBigUInt64LE(64).toString();
  const quoteVaultUsd = Number(raw)/10**asset.decimals * Number(BigInt(reserve.priceSf))/Number(FRACTION_SCALE);
  if (!(quoteVaultUsd > 0)) throw new Error('USDC pool vault is empty');
  return {quoteVault:asset.vault,quoteVaultRaw:raw,quoteVaultUsd};
}

export async function readCapitalRisk(addresses,endpoint) {
  const pool = await rpc(endpoint,'getAccountInfo',[POOL,options]);
  const assets = decodePool(pool.value);
  const quote = assets.find(asset => asset.symbol === 'USDC');
  const accounts = await rpc(endpoint,'getMultipleAccounts',[[...ACCOUNT_PREFIX,...addresses,quote.vault],options]);
  const snapshot = buildBorrowerSnapshot(accounts,addresses);
  if (!snapshot.positions.length) throw new Error('Sample unavailable');
  return {...snapshot,...poolQuote(quote,accounts.value.at(-1),snapshot.reserves[1])};
}

export async function readRecentLiquidity(assets,endpoint) {
  const limit = 12;
  const rows = await rpc(endpoint,'getSignaturesForAddress',[POOL,{commitment,limit}]);
  const checked = await Promise.allSettled(rows.filter(row=>!row.err).map(async row => {
    const transaction = await rpc(endpoint,'getTransaction',[
      row.signature,{commitment,encoding:'jsonParsed',maxSupportedTransactionVersion:0}
    ]);
    return {signature:row.signature,slot:transaction.slot,events:inspectLiquidity(transaction,row.signature,assets)};
  }));
  const capturedAt = Date.now();
  const candidates = checked.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
  const events = candidates.flatMap(candidate=>candidate.events).filter(event => {
    const age = capturedAt-Date.parse(event.time);
    return age >= 0 && age <= 15*60*1000;
  });
  return {capturedAt:new Date(capturedAt).toISOString(),limit,returned:rows.length,checked:candidates.length,events};
}
