import {ORCA,POOL,asDiscriminator,decodeInstruction,tokenBalance} from './orca-evidence.mjs';

const SPL_TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const layouts = new Map([
  ['increase_liquidity', 1, 2, 5, 7], ['decrease_liquidity', -1, 2, 5, 7],
  ['increase_liquidity_v2', 1, 4, 9, 11], ['decrease_liquidity_v2', -1, 4, 9, 11],
  ['increase_liquidity_by_token_amounts_v2', 1, 4, 9, 11]
].map(([name,direction,authority,owner,vault]) => [
  asDiscriminator('global:'+name), {name,direction,authority,owner,vault}
]));

function transfersFor(instructions, asset) {
  return instructions.filter(({programId,parsed}) => programId === SPL_TOKEN &&
    ['transfer','transferChecked'].includes(parsed?.type) &&
    [parsed.info.source,parsed.info.destination].includes(asset.vault));
}

function signedAmount(transfer, asset) {
  const {amount,tokenAmount,destination} = transfer.parsed.info;
  const raw = tokenBalance(amount ?? tokenAmount?.amount,tokenAmount?.decimals ?? asset.decimals,asset);
  return raw === null ? null : destination === asset.vault ? raw : -raw;
}

export function inspectLiquidity(transaction,signature,assets) {
  if (transaction?.meta?.err !== null || transaction.transaction?.signatures?.[0] !== signature ||
      !Number.isSafeInteger(transaction.slot) || !Number.isSafeInteger(transaction.blockTime) ||
      transaction.blockTime <= 0 || transaction.blockTime > 8640000000000) return [];
  const {message} = transaction.transaction;
  const keys = message.accountKeys.map(key => typeof key === 'string' ? key : key.pubkey);
  const groups = new Map((transaction.meta.innerInstructions ?? []).map(group => [group.index,group.instructions]));
  const all = [...message.instructions,...Array.from(groups.values()).flat()];
  // Reconcile the entire transaction, including any fee collections or swaps.
  const balances = new Map();
  for (const asset of assets) {
    const index = keys.indexOf(asset.vault);
    const read = entries => entries?.find(entry => entry.accountIndex === index && entry.mint === asset.mint)?.uiTokenAmount;
    const pre = read(transaction.meta.preTokenBalances);
    const post = read(transaction.meta.postTokenBalances);
    const before = tokenBalance(pre?.amount,pre?.decimals,asset);
    const after = tokenBalance(post?.amount,post?.decimals,asset);
    const amounts = transfersFor(all,asset).map(transfer => signedAmount(transfer,asset));
    if (before === null || after === null || amounts.includes(null) ||
        amounts.reduce((sum,amount) => sum + amount,0n) !== after - before) return [];
    balances.set(asset.vault,{before:before.toString(),after:after.toString()});
  }

  return message.instructions.flatMap((outer,outerIndex) => {
    const inner = groups.get(outerIndex) ?? [];
    return [outer,...inner].flatMap((instruction,index) => {
      if (instruction.programId !== ORCA || instruction.accounts?.[0] !== POOL) return [];
      const discriminator = decodeInstruction(instruction.data);
      const layout = layouts.get(discriminator);
      if (!layout) return [];
      const depth = index === 0 ? 1 : instruction.stackHeight;
      if (!Number.isInteger(depth)) return [];
      const children = [];
      for (const child of inner.slice(index)) {
        if (!Number.isInteger(child.stackHeight)) return [];
        if (child.stackHeight <= depth) break;
        if (child.stackHeight === depth+1) children.push(child);
      }
      const authority = instruction.accounts[layout.authority];
      const position = instruction.accounts[layout.authority+1];
      if (!authority || !position) return [];
      const changes = assets.map(asset => {
        const offset = instruction.accounts.slice(layout.vault,layout.vault+2).indexOf(asset.vault);
        if (offset < 0) return null;
        const ownerAccount = instruction.accounts[layout.owner+offset];
        if (!ownerAccount || ownerAccount === asset.vault) return null;
        const transfers = transfersFor(children,asset);
        if (transfers.length > 1) return null;
        const [transfer] = transfers;
        const amount = transfer ? signedAmount(transfer,asset) : 0n;
        if (amount === null || amount * BigInt(layout.direction) < 0n) return null;
        if (transfer) {
          const {source,destination} = transfer.parsed.info;
          if ((layout.direction === 1 ? source : destination) !== ownerAccount) return null;
        }
        return {...asset,ownerAccount,...balances.get(asset.vault),delta:amount.toString()};
      });
      if (changes.includes(null) || changes.every(change => change.delta === '0')) return [];
      return [{signature,slot:transaction.slot,time:new Date(transaction.blockTime*1000).toISOString(),
        kind:layout.direction === 1 ? 'Liquidity added' : 'Liquidity removed',authority,position,
        transactionSigner:message.accountKeys.some(key => key.pubkey === authority && key.signer),
        instruction:{outerIndex,innerIndex:index === 0 ? null : index-1,name:layout.name,discriminator},changes}];
    });
  });
}
