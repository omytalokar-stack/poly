import { INR_PER_USD } from '../services/api';
import type { CurrencyCode } from '../types/trading';

export function convertUsd(usd: number, currency: CurrencyCode): number {
  return currency === 'INR' ? usd * INR_PER_USD : usd;
}

export function formatMoney(
  usd: number,
  currency: CurrencyCode,
  options?: { signed?: boolean; decimals?: number },
): string {
  const value = convertUsd(usd, currency);
  const abs = Math.abs(value);
  const decimals = options?.decimals ?? (currency === 'INR' && abs >= 100 ? 0 : 2);
  const sign = options?.signed ? (value > 0 ? '+' : value < 0 ? '−' : '') : value < 0 ? '−' : '';

  if (currency === 'INR') {
    const formatted = abs.toLocaleString('en-IN', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    return `${sign}₹${formatted}`;
  }

  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${sign}$${formatted}`;
}

export function formatUsdcBalance(balanceUsd: number): string {
  return `$${balanceUsd.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  })}`;
}

export function formatDualStake(usd: number): string {
  const usdStr = `$${usd.toFixed(usd % 1 === 0 ? 0 : 2)}`;
  const inrVal = Math.round(usd * INR_PER_USD);
  const inrStr = `₹${inrVal.toLocaleString('en-IN')}`;
  return `${usdStr} / ${inrStr}`;
}

export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatRelativeTime(timestampMs: number, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 5) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr}h ago`;
}

export function formatSnapshotCountdown(targetIso: string, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((new Date(targetIso).getTime() - nowMs) / 1000));
  const hours = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  return `${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}

export function formatBtcPrice(price: number): string {
  return `$${price.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatSpotPrice(price: number): string {
  const fractionDigits = price >= 1000 ? 2 : price >= 1 ? 3 : 6;
  return `$${price.toLocaleString('en-US', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  })}`;
}
