import {createHash} from 'node:crypto';

export const POOL = 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE';
export const ORCA = 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc';
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const MINTS = [
  {symbol:'SOL',mint:'So11111111111111111111111111111111111111112',decimals:9},
  {symbol:'USDC',mint:'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',decimals:6}
];
const SPL_TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const asDiscriminator = name => createHash('sha256').update(name).digest('hex').slice(0,16);
const SWAPS = new Set(['global:swap','global:swap_v2'].map(asDiscriminator));
const commitment = 'finalized';
const candidateLimit = 8;

function encodeAddress(bytes) {
  let value = BigInt('0x' + bytes.toString('hex'));
  let address = '';
  for (; value; value /= 58n) address = BASE58[Number(value % 58n)] + address;
  for (const byte of bytes) {
    if (byte) break;
    address = '1' + address;
  }
  return address;
}

function decodeInstruction(encoded) {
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

function tokenBalance(amount, decimals, asset) {
  return decimals === asset.decimals && typeof amount === 'string' && /^\d{1,20}$/.test(amount) ? BigInt(amount) : null;
}

export function inspectSwap(transaction,signature,assets) {
  if (transaction?.meta?.err !== null || !Number.isSafeInteger(transaction.slot) ||
      !Number.isSafeInteger(transaction.blockTime) || transaction.blockTime <= 0 ||
      transaction.transaction?.signatures?.[0] !== signature) return null;
  const {message} = transaction.transaction;
  const keys = message.accountKeys.map(key => typeof key === 'string' ? key : key.pubkey);
  const instructions = [...message.instructions,...(transaction.meta.innerInstructions ?? []).flatMap(group => group.instructions)];
  const accounts = [POOL,...assets.map(asset => asset.vault)];
  const touchingPool = instructions.filter(instruction => instruction.programId === ORCA &&
    instruction.accounts?.some(address => accounts.includes(address)));
  const [swap] = touchingPool;
  if (touchingPool.length !== 1 || !SWAPS.has(decodeInstruction(swap.data)) ||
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
    outflowShareBps:Number((-BigInt(outOfPool.delta)*10000n)/BigInt(outOfPool.before)),
    explorer:'https://explorer.solana.com/tx/' + signature
  };
}

async function rpc(endpoint,method,params) {
  const response = await fetch(endpoint,{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(6500)
  });
  if (!response.ok) throw new Error('Solana RPC unavailable');
  const body = await response.json();
  if (body.error || !body.result) throw new Error('Solana evidence unavailable');
  return body.result;
}

export async function discoverSignatures(secret,finalizedSlot) {
  const url = 'https://pro-api.coingecko.com/api/v3/onchain/networks/solana/pools/' + POOL + '/trades';
  const response = await fetch(url,{headers:{'x-cg-pro-api-key':secret,accept:'application/json'},signal:AbortSignal.timeout(6500)});
  if (!response.ok) throw new Error('CoinGecko trade discovery unavailable');
  const body = await response.json();
  const hashes = body.data.filter(({attributes}) => attributes &&
    !attributes.is_anomalous && Number.isSafeInteger(attributes.block_number) && attributes.block_number <= finalizedSlot - 4)
    .map(row => row.attributes.tx_hash)
    .filter(hash => typeof hash === 'string' && /^[1-9A-HJ-NP-Za-km-z]{85,88}$/.test(hash));
  return [...new Set(hashes)].slice(0,candidateLimit);
}

export async function investigate(secret,{endpoint='https://solana-rpc.publicnode.com',signatures} = {}) {
  const [pool,discovered] = await Promise.all([
    rpc(endpoint,'getAccountInfo',[POOL,{commitment,encoding:'base64'}]),
    signatures ?? rpc(endpoint,'getSlot',[{commitment}]).then(slot => discoverSignatures(secret,slot))
  ]);
  const candidates = [...new Set(discovered)].slice(0,candidateLimit);
  const assets = decodePool(pool.value);
  const vaultsPending = rpc(endpoint,'getMultipleAccounts',[assets.map(asset => asset.vault),{commitment,encoding:'jsonParsed'}]);
  const transactions = Promise.allSettled(candidates.map(signature => rpc(endpoint,'getTransaction',
    [signature,{commitment,encoding:'jsonParsed',maxSupportedTransactionVersion:0}]).then(transaction => inspectSwap(transaction,signature,assets))));
  const [accounts,checked] = await Promise.all([vaultsPending,transactions]);
  const reserves = accounts.value.map((account,index) => {
    const asset = assets[index];
    const info = account?.data?.parsed?.info;
    const raw = tokenBalance(info?.tokenAmount.amount,info?.tokenAmount.decimals,asset);
    if (account?.owner !== SPL_TOKEN || info?.mint !== asset.mint || info.owner !== POOL || raw === null) throw new Error('Vault snapshot unavailable');
    return {...asset,raw:raw.toString()};
  });
  const events = checked.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : []);
  if (!events.length) throw new Error('No classifiable swaps in this sample');
  events.sort((a,b) => b.slot-a.slot || b.time.localeCompare(a.time));
  const counts = {candidates:candidates.length,verified:events.length,unavailable:checked.filter(result=>result.status==='rejected').length};
  counts.excluded = counts.candidates - counts.verified - counts.unavailable;
  const net = assets.map(asset => ({
    symbol:asset.symbol,decimals:asset.decimals,
    raw:events.reduce((sum,event)=>sum+BigInt(event.changes.find(change=>change.symbol===asset.symbol).delta),0n).toString()
  }));
  return {
    methodology:'orca-vault-deltas-v1',capturedAt:new Date().toISOString(),commitment,
    pool:{name:'Orca SOL / USDC',address:POOL,program:ORCA},counts,events,net,
    reserveSnapshot:{slot:accounts.context.slot,reserves}
  };
}
