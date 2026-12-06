/** Journal rows are [account, signed integer cents]. Validate before every posting.
 * @param {Array<[string, number]>} rows
 */
export function balanced(rows) {
  if (rows.length < 2 || rows.some(([account,cents]) => !account || !Number.isSafeInteger(cents))
    || rows.reduce((sum,[,n]) => sum+BigInt(n),0n) !== 0n) throw new RangeError('Unbalanced journal');
  return rows;
}

export function transfer(from,to,cents) {
  if (cents < 0) throw new RangeError('Negative transfer');
  return balanced([[from,-cents],[to,cents]]);
}

export function reverse(rows) {
  return balanced(rows.map(([account,cents]) => [account,-cents]));
}

const sellerPercent = 80;
export const sellerEarnings = cents => Math.floor(cents*sellerPercent/100);

export function settlement(price,seller,code,pct=20) {
  const earnings = sellerEarnings(price);
  const share = price-earnings;
  const commission = code ? Math.floor(share*pct/100) : 0;
  const rows = [['platform:escrow',-price],['seller:'+seller,earnings],['platform:revenue',share-commission]];
  if (commission) rows.push(['referral:'+code,commission]);
  return balanced(rows);
}
