import {asDiscriminator,encodeAddress,FRACTION_SCALE,KAMINO,KAMINO_MARKET,MINTS,kaminoReserves,decodeKaminoReserve} from './orca-evidence.mjs';

const MAX_ORACLE_AGE_SECONDS = 900;
const uint = (bytes,offset,words = 2) => {
  let value = 0n;
  for (let word = words-1;word >= 0;word--) value = (value << 64n) + bytes.readBigUInt64LE(offset+word*8);
  return value;
};
const addressAt = (bytes,offset) => encodeAddress(bytes.subarray(offset,offset+32));
const usd = value => Number(value)/Number(FRACTION_SCALE);

function layout(account,type,size) {
  const bytes = Buffer.from(account?.data?.[0] ?? '','base64');
  if (account?.owner !== KAMINO || bytes.length !== size ||
      bytes.subarray(0,8).toString('hex') !== asDiscriminator('account:'+type)) throw new Error('Unexpected '+type+' account layout');
  return bytes;
}

export function modelReserve(account,asset,at) {
  const reserve = decodeKaminoReserve(account,asset);
  const b = Buffer.from(account.data[0],'base64');
  const priceTimestamp = Number(uint(b,264,1));
  const priceSf = uint(b,248);
  const netSupplySf = BigInt(reserve.availableRaw)*FRACTION_SCALE + BigInt(reserve.borrowedAmountSf)
    - uint(b,344) - uint(b,360) - uint(b,376);
  const collateralSupplyRaw = uint(b,2592,1);
  const cumulativeBorrowRate = uint(b,296,4);
  if (priceTimestamp <= 0 || priceTimestamp > at || at-priceTimestamp > MAX_ORACLE_AGE_SECONDS ||
      !priceSf || netSupplySf <= 0n || !collateralSupplyRaw || !cumulativeBorrowRate || b[4864]) {
    throw new Error('Oracle or reserve pricing inputs unavailable');
  }
  return {...reserve,priceTimestamp,priceSf:priceSf.toString(),netSupplySf:netSupplySf.toString(),
    collateralSupplyRaw:collateralSupplyRaw.toString(),cumulativeBorrowRate:cumulativeBorrowRate.toString(),
    liquidationThresholdPct:b[4873],minBonusBps:b.readUInt16LE(4874),borrowFactorPct:Number(uint(b,5008,1))};
}

export function modelMarket(account) {
  const b = layout(account,'LendingMarket',4664);
  if (b[122] || b[3307] || b[126] < 1 || b[126] > 100 || !uint(b,136,1)) {
    throw new Error('Price-triggered liquidation unavailable');
  }
  return {address:KAMINO_MARKET,closeFactorPct:b[126],insolvencyRiskLtvPct:b[127],
    fullLiquidationBelowUsd:Number(uint(b,128,1)),maxRepayUsd:Number(uint(b,136,1))};
}

export function estimateObligation(address,account,sol,usdc) {
  const b = layout(account,'Obligation',3344);
  if (addressAt(b,32) !== KAMINO_MARKET) throw new Error('wrong_market');
  const deposits = Array.from({length:8},(_,i) => 96+i*136).filter(offset => uint(b,offset+32,1));
  const borrows = Array.from({length:5},(_,i) => 1208+i*200).filter(offset => uint(b,offset+88));
  if (deposits.length !== 1 || borrows.length !== 1 ||
      addressAt(b,deposits[0]) !== kaminoReserves.SOL || addressAt(b,borrows[0]) !== kaminoReserves.USDC || b[2285]) {
    throw new Error('unsupported_position_shape');
  }
  const [deposit] = deposits;
  const [borrow] = borrows;
  const depositRaw = uint(b,deposit+32,1);
  const debtAmountSf = uint(b,borrow+88);
  const borrowRate = uint(b,borrow+32,4);
  const reserveRate = BigInt(usdc.cumulativeBorrowRate);
  if (!borrowRate || reserveRate < borrowRate || !sol.liquidationThresholdPct || sol.liquidationThresholdPct > 100 ||
      usdc.borrowFactorPct < 100) throw new Error('invalid_position_inputs');

  // Collateral tokens redeem into SOL pro rata. Accrue USDC by the cumulative borrow-rate ratio.
  const solAmountSf = depositRaw*BigInt(sol.netSupplySf)/BigInt(sol.collateralSupplyRaw);
  const usdcAmountSf = debtAmountSf*reserveRate/borrowRate;
  const collateralUsdSf = solAmountSf*BigInt(sol.priceSf)/(FRACTION_SCALE*10n**BigInt(sol.decimals));
  const debtUsdSf = usdcAmountSf*BigInt(usdc.priceSf)/(FRACTION_SCALE*10n**BigInt(usdc.decimals));
  const adjustedUsdSf = debtUsdSf*BigInt(usdc.borrowFactorPct)/100n;
  const limitUsdSf = collateralUsdSf*BigInt(sol.liquidationThresholdPct)/100n;
  if (!limitUsdSf || !debtUsdSf) throw new Error('invalid_position_inputs');
  const shockPct = 100*(1-Number(adjustedUsdSf)/Number(limitUsdSf));
  return {address,owner:addressAt(b,64),lastUpdatedSlot:Number(uint(b,16,1)),
    depositRaw:depositRaw.toString(),debtAmountSf:debtAmountSf.toString(),obligationBorrowRate:borrowRate.toString(),
    collateralSol:usd(solAmountSf)/10**sol.decimals,debtUsdc:usd(usdcAmountSf)/10**usdc.decimals,
    collateralUsd:usd(collateralUsdSf),debtUsd:usd(debtUsdSf),adjustedDebtUsd:usd(adjustedUsdSf),
    thresholdUsd:usd(limitUsdSf),triggerPrice:usd(BigInt(sol.priceSf))*Number(adjustedUsdSf)/Number(limitUsdSf),
    shockPct,health:Math.max(0,Number(limitUsdSf)/Number(adjustedUsdSf))};
}

export function buildBorrowerSnapshot(accounts,addresses,at = Date.now()) {
  const [marketAccount,solAccount,usdcAccount] = accounts.value;
  const market = modelMarket(marketAccount);
  const [sol,usdc] = MINTS.map((asset,i) => modelReserve([solAccount,usdcAccount][i],asset,Math.floor(at/1000)));
  const positions = [];
  const excluded = [];
  addresses.forEach((address,index) => {
    const account = accounts.value[index+3];
    if (!account) {
      excluded.push({address,reason:'missing_account'});
      return;
    }
    try { positions.push(estimateObligation(address,account,sol,usdc)); }
    catch ({message}) { excluded.push({address,reason:message}); }
  });
  positions.sort((a,b) => a.shockPct-b.shockPct);
  return {methodology:'kamino-single-collateral-v1',capturedAt:new Date(at).toISOString(),slot:accounts.context.slot,
    market,reserves:[sol,usdc],positions,excluded,requested:addresses.length};
}
