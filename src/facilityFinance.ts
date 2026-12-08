import type { Data } from './models';
export function facilityAmount(text: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(text.trim()))
    throw Error('Enter a positive amount with at most two decimals.');
  const [whole, part = ''] = text.trim().split('.');
  const value = BigInt(whole) * 100n + BigInt(part.padEnd(2, '0'));
  if (value <= 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('Invalid amount.');
  return Number(value);
}
export function refundActivity(value: unknown) {
  if (value == null) return undefined;
  const v = value as Record<string, unknown>;
  const gross = v.grossReceivedMinor,
    refunds = v.facilityRefundsMinor,
    net = v.netCollectionsMinor;
  if (
    !Number.isSafeInteger(gross) ||
    !Number.isSafeInteger(refunds) ||
    !Number.isSafeInteger(net) ||
    (gross as number) < 0 ||
    (refunds as number) < 0 ||
    BigInt(gross as number) - BigInt(refunds as number) !== BigInt(net as number)
  )
    throw Error('Invalid refund report.');
  return v as unknown as {
    grossReceivedMinor: number;
    facilityRefundsMinor: number;
    netCollectionsMinor: number;
    refunds: Data[];
  };
}

export function facilityReportText(v: ReturnType<typeof refundActivity>) {
  return v
    ? `Gross collections: INR ${(v.grossReceivedMinor / 100).toFixed(2)} · Facility refunds: INR ${(v.facilityRefundsMinor / 100).toFixed(2)} · Net collections: INR ${(v.netCollectionsMinor / 100).toFixed(2)}`
    : 'Refund reporting unavailable';
}
