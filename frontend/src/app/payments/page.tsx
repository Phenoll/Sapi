"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import AppShell from "@/components/AppShell";
import { API_BASE } from "@/utils/api";
import {
  formatCompactNaira,
  formatNaira,
  formatUsdc,
  toUsdcAmount,
  usdcToNgn,
} from "@/utils/format";
import { getExplorerAddressUrl, getExplorerTxUrl } from "@/utils/solanaPay";
import {
  CreditCard,
  Zap,
  ExternalLink,
  Plus,
  RefreshCw,
  Clock,
  CheckCircle2,
  Search,
  Lock,
} from "lucide-react";

interface ApiInvoice {
  id: number;
  invoice_number?: string;
  client_name: string;
  client_email?: string;
  service_summary?: string;
  issue_date?: string;
  due_date: string;
  amount: number;
  usdc_amount?: number | null;
  currency?: string;
  status: string;
  solana_reference?: string | null;
  solana_tx_signature?: string | null;
  payment_mode?: string | null;
  escrow_pda?: string | null;
  escrow_status?: string | null;
  escrow_fund_tx?: string | null;
  escrow_release_tx?: string | null;
  owner_email?: string;
}

const AFRICAN_COUNTRIES = new Set([
  "nigeria",
  "kenya",
  "ghana",
  "south africa",
  "rwanda",
  "egypt",
]);

function inferDefaultDisplayCurrency(country?: string | null): "NGN" | "USDC" {
  const c = (country || "nigeria").trim().toLowerCase();
  return AFRICAN_COUNTRIES.has(c) || c === "" ? "NGN" : "USDC";
}

export default function PaymentsPage() {
  const [invoices, setInvoices] = useState<ApiInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [userEmail, setUserEmail] = useState("default@sapi.com");
  const [displayCurrency, setDisplayCurrency] = useState<"NGN" | "USDC">("NGN");

  useEffect(() => {
    try {
      const activeEmail = (localStorage.getItem("sapi_active_email") || "")
        .toLowerCase()
        .trim();
      const savedProfile =
        (activeEmail && localStorage.getItem(`sapi_profile_${activeEmail}`)) ||
        localStorage.getItem("sapi_user_profile");
      let country = "Nigeria";
      if (savedProfile) {
        const parsed = JSON.parse(savedProfile);
        if (parsed.email) {
          setUserEmail(parsed.email);
        }
        if (parsed.country) {
          country = parsed.country;
        }
      }

      const savedDisplay = localStorage.getItem("sapi_display_currency");
      if (savedDisplay === "NGN" || savedDisplay === "USDC") {
        setDisplayCurrency(savedDisplay);
      } else {
        setDisplayCurrency(inferDefaultDisplayCurrency(country));
      }
    } catch {}
  }, []);

  const handleToggleDisplayCurrency = (next: "NGN" | "USDC") => {
    setDisplayCurrency(next);
    try {
      localStorage.setItem("sapi_display_currency", next);
    } catch {}
  };

  const fetchPayments = async (email: string) => {
    setLoading(true);
    try {
      const res = await fetch(
        `${API_BASE}/invoices?owner_email=${encodeURIComponent(email)}`,
        { cache: "no-store" }
      );
      if (res.ok) {
        const data: ApiInvoice[] = await res.json();
        setInvoices(Array.isArray(data) ? data : []);
      } else {
        setInvoices([]);
      }
    } catch {
      setInvoices([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPayments(userEmail);
  }, [userEmail]);

  const paidInvoices = invoices.filter(
    (inv) =>
      inv.status?.toLowerCase() === "paid" ||
      inv.escrow_status === "Released"
  );
  const escrowedInvoices = invoices.filter(
    (inv) =>
      inv.status?.toLowerCase() === "escrowed" ||
      inv.escrow_status === "Funded"
  );
  const pendingInvoices = invoices.filter(
    (inv) =>
      inv.status?.toLowerCase() === "unpaid" ||
      inv.status?.toLowerCase() === "pending" ||
      inv.status?.toLowerCase() === "overdue"
  );

  const totalSettledUsdc = paidInvoices.reduce(
    (sum, inv) => sum + toUsdcAmount(inv.amount, inv.currency, inv.usdc_amount),
    0
  );
  const awaitingPaymentUsdc = pendingInvoices.reduce(
    (sum, inv) => sum + toUsdcAmount(inv.amount, inv.currency, inv.usdc_amount),
    0
  );
  const lockedEscrowUsdc = escrowedInvoices.reduce(
    (sum, inv) => sum + toUsdcAmount(inv.amount, inv.currency, inv.usdc_amount),
    0
  );

  const formatPrimaryKpi = (usdcVal: number) => {
    if (displayCurrency === "NGN") {
      return usdcVal <= 0 ? "₦0.00" : formatCompactNaira(usdcToNgn(usdcVal));
    }
    return formatUsdc(usdcVal);
  };

  const formatSecondaryKpi = (usdcVal: number) => {
    if (displayCurrency === "NGN") {
      return `≈ ${formatUsdc(usdcVal)} on Solana`;
    }
    return `≈ ${formatNaira(usdcToNgn(usdcVal))}`;
  };

  const filteredInvoices = invoices.filter((inv) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    const num = (inv.invoice_number || "").toLowerCase();
    const ref = (inv.solana_reference || "").toLowerCase();
    const sig = (inv.solana_tx_signature || "").toLowerCase();
    const fundTx = (inv.escrow_fund_tx || "").toLowerCase();
    const releaseTx = (inv.escrow_release_tx || "").toLowerCase();
    const client = (inv.client_name || "").toLowerCase();
    return (
      num.includes(q) ||
      ref.includes(q) ||
      sig.includes(q) ||
      fundTx.includes(q) ||
      releaseTx.includes(q) ||
      client.includes(q)
    );
  });

  const renderStatusPill = (inv: ApiInvoice) => {
    const s = inv.status?.toLowerCase() || "draft";
    if (s === "paid" || s === "active" || inv.escrow_status === "Released") {
      return (
        <span className="bg-[#EAF7EF] border border-emerald-200 text-[#1E8E4E] text-[11px] font-semibold px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#1E8E4E]" />
          Settled
        </span>
      );
    }
    if (s === "escrowed" || inv.escrow_status === "Funded") {
      return (
        <span className="bg-[#FEF4E6] border border-amber-200 text-[#92400E] text-[11px] font-semibold px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#D97706]" />
          Escrowed
        </span>
      );
    }
    if (s === "unpaid" || s === "pending") {
      return (
        <span className="bg-[#FEF4E6] border border-amber-200 text-[#D97706] text-[11px] font-semibold px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#D97706]" />
          Awaiting Payment
        </span>
      );
    }
    if (s === "overdue") {
      return (
        <span className="bg-[#FDECEC] border border-red-200 text-[#DC2626] text-[11px] font-semibold px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#DC2626]" />
          Overdue
        </span>
      );
    }
    return (
      <span className="bg-[#F5F5F4] border border-[#EAE8E4] text-[#6B7280] text-[11px] font-semibold px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5">
        <span className="w-1.5 h-1.5 rounded-full bg-[#6B7280]" />
        Draft
      </span>
    );
  };

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 tracking-tight">
              Payments &amp; Settlements
            </h1>
            <p className="text-sm text-gray-500 mt-1">
              Track Naira equivalents, direct USDC transfers, and locked milestone escrows on Solana.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Display Currency Toggle */}
            <div className="inline-flex items-center bg-[#F3F2EE] p-1 rounded-lg border border-[#EAE8E4] text-xs">
              {(["NGN", "USDC"] as const).map((curr) => (
                <button
                  key={curr}
                  type="button"
                  onClick={() => handleToggleDisplayCurrency(curr)}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-all cursor-pointer ${
                    displayCurrency === curr
                      ? "bg-white text-[#C85228] shadow-xs"
                      : "text-[#686662] hover:text-gray-900"
                  }`}
                >
                  {curr === "NGN" ? "NGN (₦)" : "USDC ($)"}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => fetchPayments(userEmail)}
              className="p-2 border border-[#EAE8E4] rounded-lg bg-white text-gray-600 hover:text-gray-900 hover:bg-[#FAF9F6] transition-colors shadow-2xs cursor-pointer"
              title="Refresh ledger"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <Link
              href="/invoices/new"
              className="bg-[#C85228] hover:bg-[#B0451F] text-white px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors shadow-2xs"
            >
              <Plus className="w-4 h-4" />
              <span>Create Invoice</span>
            </Link>
          </div>
        </div>

        {/* 3 Calm Financial KPI Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="bg-white border border-[#EAE8E4] rounded-xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-[#8C8985] uppercase tracking-wider">
                Total Settled ({displayCurrency})
              </span>
              <div className="w-7 h-7 rounded-lg bg-[#EAF7EF] flex items-center justify-center text-[#1E8E4E]">
                <CheckCircle2 className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl font-bold text-gray-900 tracking-tight tabular-nums">
              {formatPrimaryKpi(totalSettledUsdc)}
            </div>
            <p className="mt-1 text-xs text-gray-500 tabular-nums">
              {formatSecondaryKpi(totalSettledUsdc)}
            </p>
            <div className="mt-2 flex items-center gap-1.5 text-[11px] text-[#1E8E4E] font-medium tabular-nums">
              <span>{paidInvoices.length} invoices verified on Solana Devnet</span>
            </div>
          </div>

          <div className="bg-white border border-[#EAE8E4] rounded-xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-[#8C8985] uppercase tracking-wider">
                Awaiting Payment ({displayCurrency})
              </span>
              <div className="w-7 h-7 rounded-lg bg-[#FEF4E6] flex items-center justify-center text-[#D97706]">
                <Clock className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl font-bold text-gray-900 tracking-tight tabular-nums">
              {formatPrimaryKpi(awaitingPaymentUsdc)}
            </div>
            <p className="mt-1 text-xs text-gray-500 tabular-nums">
              {formatSecondaryKpi(awaitingPaymentUsdc)}
            </p>
            <div className="mt-2 flex items-center gap-1.5 text-[11px] text-[#D97706] font-medium tabular-nums">
              <span>{pendingInvoices.length} invoices pending payment</span>
            </div>
          </div>

          <div className="bg-white border border-[#EAE8E4] rounded-xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-[#8C8985] uppercase tracking-wider">
                Locked in Escrow ({displayCurrency})
              </span>
              <div className="w-7 h-7 rounded-lg bg-[#C85228]/10 flex items-center justify-center text-[#C85228]">
                <Lock className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl font-bold text-gray-900 tracking-tight tabular-nums">
              {formatPrimaryKpi(lockedEscrowUsdc)}
            </div>
            <p className="mt-1 text-xs text-gray-500 tabular-nums">
              {formatSecondaryKpi(lockedEscrowUsdc)}
            </p>
            <div className="mt-2 flex items-center gap-1.5 text-[11px] text-gray-500 font-medium tabular-nums">
              <span>{escrowedInvoices.length} active Anchor milestone vaults</span>
            </div>
          </div>
        </div>

        {/* Ledger Section */}
        <div className="bg-white border border-[#EAE8E4] rounded-xl shadow-[0_1px_2px_rgba(0,0,0,0.02)] overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-[#EAE8E4] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Settlement Ledger
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Direct USDC transfers, Anchor milestone vault locks, and Solana Explorer receipts
              </p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search invoice, signature, client..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-[#FAF9F6] border border-[#EAE8E4] rounded-lg pl-9 pr-3 py-1.5 text-xs text-gray-900 focus:outline-none focus:border-[#C85228] transition-colors"
              />
            </div>
          </div>

          {filteredInvoices.length === 0 ? (
            <div className="p-12 text-center flex flex-col items-center justify-center">
              <div className="w-12 h-12 rounded-full bg-[#FAF9F6] border border-[#EAE8E4] flex items-center justify-center text-gray-400 mb-3">
                <CreditCard className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-bold text-gray-900 mb-1">
                No transactions yet
              </h3>
              <p className="text-xs text-gray-500 max-w-sm mb-5 leading-relaxed">
                Create an invoice and settle via Phantom, Solana Pay QR, or Milestone Escrow to see verified transactions here.
              </p>
              <Link
                href="/invoices/new"
                className="inline-flex items-center gap-1.5 bg-[#C85228] hover:bg-[#B0451F] text-white text-xs font-semibold px-4 py-2 rounded-lg transition-colors shadow-2xs"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create an Invoice</span>
              </Link>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#FAF9F6] border-b border-[#EAE8E4]">
                    <th className="py-3 px-4 text-xs text-[#8C8985] uppercase tracking-wider font-semibold">
                      Invoice / Reference
                    </th>
                    <th className="py-3 px-4 text-xs text-[#8C8985] uppercase tracking-wider font-semibold">
                      Client
                    </th>
                    <th className="py-3 px-4 text-xs text-[#8C8985] uppercase tracking-wider font-semibold text-right">
                      Amount ({displayCurrency})
                    </th>
                    <th className="py-3 px-4 text-xs text-[#8C8985] uppercase tracking-wider font-semibold">
                      Settlement Method
                    </th>
                    <th className="py-3 px-4 text-xs text-[#8C8985] uppercase tracking-wider font-semibold">
                      Status
                    </th>
                    <th className="py-3 px-4 text-xs text-[#8C8985] uppercase tracking-wider font-semibold text-right">
                      On-Chain Proof
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EAE8E4] text-xs">
                  {filteredInvoices.map((inv) => {
                    const usdcVal = toUsdcAmount(
                      inv.amount,
                      inv.currency,
                      inv.usdc_amount
                    );
                    const ngnVal =
                      inv.currency?.toUpperCase() === "NGN"
                        ? inv.amount
                        : usdcToNgn(usdcVal);
                    const isEscrowMode =
                      inv.payment_mode === "escrow" || Boolean(inv.escrow_pda);
                    const refLabel = inv.solana_reference
                      ? `${inv.solana_reference.slice(0, 6)}...${inv.solana_reference.slice(-4)}`
                      : "Pending ref";
                    const proofTx =
                      inv.escrow_release_tx ||
                      inv.solana_tx_signature ||
                      inv.escrow_fund_tx;

                    return (
                      <tr
                        key={inv.id}
                        className="hover:bg-[#FAF9F6] transition-colors"
                      >
                        <td className="py-3.5 px-4">
                          <Link
                            href={`/invoices/${inv.id}`}
                            className="font-bold text-gray-900 hover:text-[#C85228] transition-colors tabular-nums"
                          >
                            {inv.invoice_number || `INV-${inv.id}`}
                          </Link>
                          <div className="font-mono text-[11px] text-gray-500 mt-0.5 select-all">
                            REF: {refLabel}
                          </div>
                        </td>

                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-gray-900">
                            {inv.client_name}
                          </div>
                          <div className="text-[11px] text-gray-500">
                            {inv.service_summary || "Design & Development"}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 text-right tabular-nums">
                          {displayCurrency === "NGN" ? (
                            <>
                              <div className="font-bold text-gray-900">
                                {formatNaira(ngnVal)}
                              </div>
                              <div className="text-[11px] text-gray-400">
                                ≈ {formatUsdc(usdcVal)}
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="font-bold text-gray-900">
                                {formatUsdc(usdcVal)}
                              </div>
                              <div className="text-[11px] text-gray-400">
                                ≈ {formatNaira(ngnVal)}
                              </div>
                            </>
                          )}
                        </td>

                        <td className="py-3.5 px-4">
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#FAF9F6] border border-[#EAE8E4] text-[11px] font-medium text-gray-700">
                            {isEscrowMode ? (
                              <Lock className="w-3 h-3 text-[#C85228]" />
                            ) : (
                              <Zap className="w-3 h-3 text-[#C85228]" />
                            )}
                            <span>
                              {isEscrowMode
                                ? "Anchor Milestone Escrow"
                                : "Solana Pay (USDC)"}
                            </span>
                          </div>
                        </td>

                        <td className="py-3.5 px-4">
                          {renderStatusPill(inv)}
                        </td>

                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-3">
                            {inv.escrow_fund_tx && proofTx !== inv.escrow_fund_tx && (
                              <a
                                href={getExplorerTxUrl(inv.escrow_fund_tx)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-gray-600 hover:text-[#C85228] font-medium text-xs hover:underline"
                              >
                                <span>Fund TX</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                            {proofTx ? (
                              <a
                                href={getExplorerTxUrl(proofTx)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={`inline-flex items-center gap-1 font-semibold text-xs hover:underline ${
                                  inv.status?.toLowerCase() === "paid" ||
                                  inv.escrow_status === "Released"
                                    ? "text-[#1E8E4E]"
                                    : "text-[#D97706]"
                                }`}
                              >
                                <span>
                                  {inv.escrow_release_tx
                                    ? "Release TX"
                                    : inv.escrow_fund_tx && !inv.solana_tx_signature
                                    ? "Escrow TX"
                                    : "Explorer"}
                                </span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            ) : inv.escrow_pda ? (
                              <a
                                href={getExplorerAddressUrl(inv.escrow_pda)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[#C85228] font-semibold text-xs hover:underline"
                              >
                                <span>Vault PDA</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            ) : (
                              <Link
                                href={`/pay/${inv.id}`}
                                target="_blank"
                                className="inline-flex items-center gap-1 text-[#C85228] hover:text-[#B0451F] font-semibold text-xs hover:underline transition-colors"
                              >
                                <span>Pay Link</span>
                                <ExternalLink className="w-3 h-3" />
                              </Link>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
