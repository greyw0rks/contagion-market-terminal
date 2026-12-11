import {createHash} from 'node:crypto';

export const POOL = 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE';
export const ORCA = 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc';
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export const MINTS = [
  {symbol:'SOL',mint:'So11111111111111111111111111111111111111112',decimals:9},
  {symbol:'USDC',mint:'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',decimals:6}
];
const SPL_TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const KAMINO = 'KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD';
export const KAMINO_MARKET = '7u3HeHxYDLhnCoErrtycNokbQYbWGzLs6JSDqGAv5PfF';
export const kaminoReserves = {
  SOL:'d4A2prbA2whesmvHaL88BH6Ewn5N4bTSU2Ze8P6Bc4Q',
  USDC:'D6q6wuQSrifJKZYpR1M8R4YawnLDtDsMmWM1NbBmgJ59'
};
export const FRACTION_SCALE = 1n << 60n;
export const asDiscriminator = name => createHash('sha256').update(name).digest('hex').slice(0,16);
const SWAPS = new Map(['swap','swap_v2'].map(name => [asDiscriminator('global:'+name),name]));
const commitment = 'finalized';
const candidateLimit = 8;
export const EVENT_WINDOW_SECONDS = 900;

export function encodeAddress(bytes) {
  let value = BigInt('0x' + bytes.toString('hex'));
  let address = '';
  for (; value; value /= 58n) address = BASE58[Number(value % 58n)] + address;
  for (const byte of bytes) {
    if (byte) break;
    address = '1' + address;
  }
  return address;
}

export function decodeInstruction(encoded) {
  if (typeof encoded !== 'string' || encoded.length > 400 || !/^[1-9A-HJ-NP-Za-km-z]+$/.test(encoded)) return '';
  let value = 0n;
  for (const char of encoded) value = value * 58n + BigInt(BASE58.indexOf(char));
  const hex = value ? value.toString(16) : '';
  return ('00'.repeat(/^1*/.exec(encoded)[0].length) + hex.padStart(hex.length + hex.length % 2,'0')).slice(0,16);
}

export function decodePool(account) {
  const bytes = Buffer.from(account?.data?.[0] ?? '','base64');
  if (account?.owner !== ORCA || bytes.length !== 653 || bytes.subarray(0,8).toString('hex') !== asDiscriminator('account:Whirlpool')) {
    throw new Error('Unexpected Orca pool layout');
  }
  const readAddress = offset => encodeAddress(bytes.subarray(offset,offset+32));
  const vaults = [[101,133],[181,213]].map(([mintOffset,vaultOffset]) => ({
    mint:readAddress(mintOffset),address:readAddress(vaultOffset)
  }));
  return MINTS.map(asset => {
    const vault = vaults.find(item => item.mint === asset.mint);
    if (!vault) throw new Error('Unexpected pool token pair');
    return {...asset,vault:vault.address};
  });
}

export function tokenBalance(amount, decimals, asset) {
  return decimals === asset.decimals && typeof amount === 'string' && /^\d{1,20}$/.test(amount) ? BigInt(amount) : null;
}

export function decodeKaminoReserve(account,asset) {
  const bytes = Buffer.from(account?.data?.[0] ?? '','base64');
  if (account?.owner !== KAMINO || bytes.length !== 8624 ||
      bytes.subarray(0,8).toString('hex') !== asDiscriminator('account:Reserve') ||
      encodeAddress(bytes.subarray(32,64)) !== KAMINO_MARKET ||
      encodeAddress(bytes.subarray(128,160)) !== asset.mint ||
      bytes.readBigUInt64LE(272) !== BigInt(asset.decimals)) throw new Error('Unexpected Kamino reserve layout or mint');
  // Kamino Reserve + LastUpdate + ReserveLiquidity layout. Borrowed amount is a u128 scaled by 2^60.
  const available = bytes.readBigUInt64LE(224);
  const borrowedSf = bytes.readBigUInt64LE(232) + (bytes.readBigUInt64LE(240) << 64n);
  const grossLiquiditySf = available * FRACTION_SCALE + borrowedSf;
  return {
    symbol:asset.symbol,mint:asset.mint,decimals:asset.decimals,address:kaminoReserves[asset.symbol],
    updatedSlot:bytes.readBigUInt64LE(16).toString(),availableRaw:available.toString(),
    borrowedRaw:(borrowedSf/FRACTION_SCALE).toString(),borrowedAmountSf:borrowedSf.toString(),
    borrowedShareBps:grossLiquiditySf === 0n ? null : Number(borrowedSf*10000n/grossLiquiditySf)
  };
}

async function readKaminoReserves(endpoint) {
  const accounts = await rpc(endpoint,'getMultipleAccounts',[MINTS.map(asset=>kaminoReserves[asset.symbol]),{commitment,encoding:'base64'}]);
  const reserves = MINTS.flatMap((asset,index) => {
    try { return [decodeKaminoReserve(accounts.value[index],asset)]; }
    catch { return []; }
  });
  return {market:KAMINO_MARKET,program:KAMINO,slot:accounts.context.slot,fractionBits:60,reserves};
}

export function inspectSwap(transaction,signature,assets) {
  if (transaction?.meta?.err !== null || !Number.isSafeInteger(transaction.slot) ||
      !Number.isSafeInteger(transaction.blockTime) || transaction.blockTime <= 0 ||
      transaction.transaction?.signatures?.[0] !== signature) return null;
  const {message} = transaction.transaction;
  const keys = message.accountKeys.map(key => typeof key === 'string' ? key : key.pubkey);
  const instructions = [
    ...message.instructions.map((instruction,outerIndex) => ({...instruction,outerIndex,innerIndex:null})),
    ...(transaction.meta.innerInstructions ?? []).flatMap(group => group.instructions.map((instruction,innerIndex) =>
      ({...instruction,outerIndex:group.index,innerIndex})))
  ];
  const accounts = [POOL,...assets.map(asset => asset.vault)];
  const touchingPool = instructions.filter(instruction => instruction.programId === ORCA &&
    instruction.accounts?.some(address => accounts.includes(address)));
  const [swap] = touchingPool;
  const discriminator = decodeInstruction(swap?.data);
  const name = SWAPS.get(discriminator);
  if (touchingPool.length !== 1 || !name ||
      !accounts.every(address => swap.accounts.includes(address))) return null;
  const changes = assets.map(asset => {
    const accountIndex = keys.indexOf(asset.vault);
    const before = transaction.meta.preTokenBalances?.find(balance => balance.accountIndex === accountIndex && balance.mint === asset.mint);
    const after = transaction.meta.postTokenBalances?.find(balance => balance.accountIndex === accountIndex && balance.mint === asset.mint);
    if (!before || !after) return null;
    const pre = tokenBalance(before.uiTokenAmount.amount,before.uiTokenAmount.decimals,asset);
    const post = tokenBalance(after.uiTokenAmount.amount,after.uiTokenAmount.decimals,asset);
    if (pre === null || post === null || pre === post) return null;
    const transfers = instructions.filter(instruction => instruction.programId === SPL_TOKEN &&
      ['transfer','transferChecked'].includes(instruction.parsed?.type) &&
      [instruction.parsed.info.source,instruction.parsed.info.destination].includes(asset.vault));
    if (transfers.length !== 1) return null;
    const info = transfers[0].parsed.info;
    const amount = info.amount ?? info.tokenAmount?.amount;
    if (typeof amount !== 'string' || !/^\d{1,20}$/.test(amount) ||
        (info.destination === asset.vault ? BigInt(amount) : -BigInt(amount)) !== post-pre) return null;
    return {symbol:asset.symbol,mint:asset.mint,decimals:asset.decimals,vault:asset.vault,before:pre.toString(),after:post.toString(),delta:(post-pre).toString()};
  });
  if (changes.some(change => change === null)) return null;
  const intoPool = changes.find(change => BigInt(change.delta) > 0n);
  const outOfPool = changes.find(change => BigInt(change.delta) < 0n);
  if (!intoPool || !outOfPool) return null;
  return {
    signature,slot:transaction.slot,time:new Date(transaction.blockTime*1000).toISOString(),kind:'Swap',
    from:intoPool.symbol,to:outOfPool.symbol,changes,
    instruction:{outerIndex:swap.outerIndex,innerIndex:swap.innerIndex,name,discriminator},
    outflowShareBps:Number((-BigInt(outOfPool.delta)*10000n)/BigInt(outOfPool.before)),
    explorer:'https://explorer.solana.com/tx/' + signature
  };
}

export async function rpc(endpoint,method,params) {
  const response = await fetch(endpoint,{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(6500)
  });
  if (!response.ok) throw Object.assign(new Error('Solana RPC unavailable'),{reason:response.status===429?'rpc_rate_limited':'rpc_http_error'});
  const body = await response.json();
  if (body.error || body.result == null) {
    const reason = body.error ? 'rpc_response_error' : 'rpc_record_missing';
    throw Object.assign(new Error('Solana evidence unavailable'),{reason});
  }
  return body.result;
}

const validSignature = signature => typeof signature === 'string' && /^[1-9A-HJ-NP-Za-km-z]{85,88}$/.test(signature);

function timestamp(value) {
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) ? new Date(milliseconds).toISOString() : null;
}

export async function discoverCandidates(secret,finalizedSlot) {
  const url = 'https://pro-api.coingecko.com/api/v3/onchain/networks/solana/pools/' + POOL + '/trades';
  const response = await fetch(url,{headers:{'x-cg-pro-api-key':secret,accept:'application/json'},signal:AbortSignal.timeout(6500)});
  if (!response.ok) throw new Error('CoinGecko trade discovery unavailable');
  const body = await response.json();
  const unique = new Map();
  for (const {attributes} of body.data) {
    if (!attributes || attributes.is_anomalous || !Number.isSafeInteger(attributes.block_number) ||
        attributes.block_number > finalizedSlot - 4 || !validSignature(attributes.tx_hash) || unique.has(attributes.tx_hash)) continue;
    unique.set(attributes.tx_hash,{signature:attributes.tx_hash,discoverySlot:attributes.block_number,discoveryTime:timestamp(attributes.block_timestamp)});
    if (unique.size === candidateLimit) break;
  }
  return {source:'CoinGecko pool trades',finalizedSlot,rowsReturned:body.data.length,limit:candidateLimit,candidates:[...unique.values()]};
}

export async function investigate(secret,{endpoint='https://solana-rpc.publicnode.com',signatures} = {}) {
  const [pool,discovered] = await Promise.all([
    rpc(endpoint,'getAccountInfo',[POOL,{commitment,encoding:'base64'}]),
    signatures ? {
      source:'Explicit signature list',finalizedSlot:null,rowsReturned:signatures.length,limit:candidateLimit,
      candidates:[...new Set(signatures)].filter(validSignature).slice(0,candidateLimit).map(signature =>
        ({signature,discoverySlot:null,discoveryTime:null}))
    } : rpc(endpoint,'getSlot',[{commitment}]).then(slot => discoverCandidates(secret,slot))
  ]);
  const {candidates,...discovery} = discovered;
  const assets = decodePool(pool.value);
  const vaultsPending = rpc(endpoint,'getMultipleAccounts',[assets.map(asset => asset.vault),{commitment,encoding:'jsonParsed'}]);
  const lendingPending = readKaminoReserves(endpoint).catch(() => null);
  const transactions = Promise.allSettled(candidates.map(({signature}) => rpc(endpoint,'getTransaction',
    [signature,{commitment,encoding:'jsonParsed',maxSupportedTransactionVersion:0}])));
  const [accounts,checked,lending] = await Promise.all([vaultsPending,transactions,lendingPending]);
  const reserves = accounts.value.map((account,index) => {
    const asset = assets[index];
    const info = account?.data?.parsed?.info;
    const raw = tokenBalance(info?.tokenAmount?.amount,info?.tokenAmount?.decimals,asset);
    if (account?.owner !== SPL_TOKEN || info?.mint !== asset.mint || info.owner !== POOL || raw === null) throw new Error('Vault snapshot unavailable');
    return {...asset,raw:raw.toString()};
  });
  const capturedAt = Date.now();
  const windowStart = capturedAt - EVENT_WINDOW_SECONDS * 1000;
  const events = [];
  const outcomes = checked.map((result,index) => {
    const input = candidates[index];
    if (result.status === 'rejected') return {...input,status:'unavailable',reason:result.reason?.reason ?? 'rpc_unavailable'};
    const transaction = result.value;
    const seconds = transaction.blockTime;
    const slot = Number.isSafeInteger(transaction.slot) ? transaction.slot : null;
    if (!Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 8640000000000) {
      return {...input,slot,status:'excluded',reason:'missing_block_time'};
    }
    const milliseconds = seconds * 1000;
    const observed = {...input,slot,blockTime:new Date(milliseconds).toISOString()};
    if (milliseconds < windowStart || milliseconds > capturedAt) return {...observed,status:'excluded',reason:'outside_observation_window'};
    if (input.discoverySlot !== null && input.discoverySlot !== slot) return {...observed,status:'excluded',reason:'slot_mismatch'};
    const event = inspectSwap(transaction,input.signature,assets);
    if (!event) return {...observed,status:'excluded',reason:'unverified_swap_instruction_or_balances'};
    events.push(event);
    return {...observed,status:'verified',reason:'matched_instruction_and_vault_changes',instruction:event.instruction};
  });
  events.sort((a,b) => b.slot-a.slot || b.time.localeCompare(a.time));
  const counts = {candidates:outcomes.length,verified:events.length,
    unavailable:outcomes.filter(candidate=>candidate.status==='unavailable').length,
    excluded:outcomes.filter(candidate=>candidate.status==='excluded').length};
  const net = assets.map(asset => ({
    symbol:asset.symbol,decimals:asset.decimals,
    raw:events.reduce((sum,event)=>sum+BigInt(event.changes.find(change=>change.symbol===asset.symbol).delta),0n).toString()
  }));
  return {
    methodology:'orca-vault-deltas-v2',capturedAt:new Date(capturedAt).toISOString(),commitment,
    observation:{start:new Date(windowStart).toISOString(),end:new Date(capturedAt).toISOString(),maxAgeSeconds:EVENT_WINDOW_SECONDS},
    pool:{name:'Orca SOL / USDC',address:POOL,program:ORCA},counts,discovery,candidates:outcomes,events,net,
    reserveSnapshot:{slot:accounts.context.slot,reserves},lending
  };
}
