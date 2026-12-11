export const MAX_TOTAL_SHOCK = 80;

export function simulateCascade(snapshot,{shockPct = 10,depthPct = 100} = {}) {
  if (!Number.isFinite(shockPct) || shockPct < 0 || shockPct > 60 ||
      !Number.isFinite(depthPct) || depthPct < 25 || depthPct > 200 || !(snapshot.quoteVaultUsd > 0)) {
    throw new RangeError('Unsupported cascade scenario');
  }
  const {positions,market,reserves,quoteVaultUsd} = snapshot;
  const [sol] = reserves;
  const rounds = [];
  const seen = new Set();
  let shock = shockPct;
  let modeledSaleUsd = 0;
  // A static linear feedback proxy. The adjustable depth scales the observed Orca USDC vault.
  const referenceUsd = quoteVaultUsd*depthPct/100;
  for (let round = 0;round < positions.length;round++) {
    const crossed = positions.filter(position => !seen.has(position.address) && position.shockPct <= shock);
    if (!crossed.length) break;
    let repaymentUsd = 0;
    let saleUsd = 0;
    for (const position of crossed) {
      seen.add(position.address);
      const collateralUsd = position.collateralUsd*(1-shock/100);
      const bonus = sol.minBonusBps/10000;
      const insolventLtv = position.adjustedDebtUsd/collateralUsd*100 > market.insolvencyRiskLtvPct;
      const closeFactor = insolventLtv ? 1 : market.closeFactorPct/100;
      const protocolCap = position.debtUsd < market.fullLiquidationBelowUsd ? position.debtUsd :
        Math.min(position.debtUsd*closeFactor,market.maxRepayUsd);
      const repay = Math.min(protocolCap,collateralUsd/(1+bonus));
      repaymentUsd += repay;
      saleUsd += repay*(1+bonus);
    }
    const exposedDebtUsd = crossed.reduce((sum,position) => sum+position.debtUsd,0);
    modeledSaleUsd += saleUsd;
    const nextShock = Math.min(MAX_TOTAL_SHOCK,shockPct+modeledSaleUsd/referenceUsd*100);
    rounds.push({round:round+1,shockPct:shock,nextShockPct:nextShock,exposedDebtUsd,repaymentUsd,saleUsd,
      positions:crossed.map(position => position.address)});
    shock = nextShock;
  }
  return {rounds,finalShockPct:shock,modeledSaleUsd,referenceUsd,
    exposedDebtUsd:rounds.reduce((sum,round)=>sum+round.exposedDebtUsd,0),
    firstRoundDebtUsd:rounds[0]?.exposedDebtUsd ?? 0,
    capped:shock === MAX_TOTAL_SHOCK};
}
