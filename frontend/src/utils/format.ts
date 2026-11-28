export const NGN_PER_USDC = 1362;

export function toUsdcAmount(
  amount: number,
  currency?: string | null,
  usdcAmount?: number | null
): number {
  if (typeof usdcAmount === "number" && Number.isFinite(usdcAmount) && usdcAmount >= 0) {
    return usdcAmount;
  }
  const val = Number(amount || 0);
  if (!Number.isFinite(val) || val <= 0) return 0;
  if ((currency || "USDC").toUpperCase() === "NGN") {
    return Number((val / NGN_PER_USDC).toFixed(2));
  }
  return Number(val.toFixed(6));
}

export function usdcToNgn(usdcAmount: number): number {
  const val = Number(usdcAmount || 0);
  if (!Number.isFinite(val) || val <= 0) return 0;
  return Number((val * NGN_PER_USDC).toFixed(2));
}

export function formatUsdc(val: number): string {
  const n = Number(val || 0);
  return `$${n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} USDC`;
}

export function formatCompactUsdc(val: number): string {
  const n = Number(val || 0);
  if (!n || n === 0) return "$0.00 USDC";
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `$${m % 1 === 0 ? m.toFixed(0) : m.toFixed(1)}m USDC`;
  }
  if (n >= 1_000) {
    const k = n / 1_000;
    return `$${k % 1 === 0 ? k.toFixed(0) : k.toFixed(1)}k USDC`;
  }
  return formatUsdc(n);
}

export function formatNaira(val: number): string {
  const n = Number(val || 0);
  if (!Number.isFinite(n) || n === 0) return "₦0.00";
  const isWhole = Math.abs(n - Math.round(n)) < 0.005;
  return `₦${n.toLocaleString("en-NG", {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatCompactNaira(val: number): string {
  const n = Number(val || 0);
  if (!n || n === 0) return "₦0.00";
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `₦${m % 1 === 0 ? m.toFixed(0) : m.toFixed(1)}m`;
  }
  return formatNaira(n);
}

export function formatInvoiceAmount(
  amount: number,
  currency?: string | null
): string {
  if ((currency || "USDC").toUpperCase() === "NGN") {
    return formatNaira(amount);
  }
  return formatUsdc(amount);
}

export function formatZeroAmount(currency?: string | null): string {
  if ((currency || "USDC").toUpperCase() === "NGN") {
    return "₦0.00";
  }
  return "$0.00 USDC";
}
