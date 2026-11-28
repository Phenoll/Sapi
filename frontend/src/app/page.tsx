"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AppShell from "@/components/AppShell";
import { API_BASE } from "@/utils/api";
import {
  formatCompactNaira,
  formatCompactUsdc,
  formatInvoiceAmount,
  formatNaira,
  formatUsdc,
  toUsdcAmount,
  usdcToNgn,
} from "@/utils/format";
import {
  Clock,
  CircleAlert,
  FileText,
  Plus,
  ChevronRight,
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
}

interface DashboardSummary {
  total_invoices: number;
  total_clients?: number;
  active_clients?: number;
  total_paid: number;
  total_outstanding: number;
  total_overdue: number;
  total_paid_usdc?: number;
  total_outstanding_usdc?: number;
  total_overdue_usdc?: number;
  draft_count: number;
  pending_count?: number;
  overdue_count?: number;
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

export default function DashboardPage() {
  const router = useRouter();
  const [invoices, setInvoices] = useState<ApiInvoice[]>([]);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [, setLoading] = useState(true);
  const [displayCurrency, setDisplayCurrency] = useState<"NGN" | "USDC">("NGN");

  useEffect(() => {
    const controller = new AbortController();

    async function fetchData() {
      try {
        let email = "default@sapi.com";
        let country = "Nigeria";
        try {
          const activeEmail = (localStorage.getItem("sapi_active_email") || "")
            .toLowerCase()
            .trim();
          const savedProfile =
            (activeEmail && localStorage.getItem(`sapi_profile_${activeEmail}`)) ||
            localStorage.getItem("sapi_user_profile") ||
            "{}";
          const profile = JSON.parse(savedProfile);
          if (profile.email) email = profile.email;
          if (profile.country) country = profile.country;

          const savedDisplay = localStorage.getItem("sapi_display_currency");
          if (savedDisplay === "NGN" || savedDisplay === "USDC") {
            setDisplayCurrency(savedDisplay);
          } else {
            setDisplayCurrency(inferDefaultDisplayCurrency(country));
          }
        } catch {}

        const [sumRes, invRes] = await Promise.all([
          fetch(`${API_BASE}/dashboard/summary?owner_email=${encodeURIComponent(email)}`, {
            signal: controller.signal,
            cache: "no-store",
          }),
          fetch(`${API_BASE}/invoices?owner_email=${encodeURIComponent(email)}`, {
            signal: controller.signal,
            cache: "no-store",
          }),
        ]);

        if (sumRes.ok && invRes.ok) {
          const sumData = await sumRes.json();
          const invData = await invRes.json();
          setSummary(sumData);
          setInvoices(Array.isArray(invData) ? invData : []);
        } else if (invRes.ok) {
          const invData = await invRes.json();
          setInvoices(Array.isArray(invData) ? invData : []);
          setSummary(null);
        } else {
          setSummary(null);
          setInvoices([]);
        }
      } catch {
        if (!controller.signal.aborted) {
          setSummary(null);
          setInvoices([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    fetchData();
    return () => controller.abort();
  }, []);

  const handleToggleDisplayCurrency = (next: "NGN" | "USDC") => {
    setDisplayCurrency(next);
    try {
      localStorage.setItem("sapi_display_currency", next);
    } catch {}
  };

  const hasInvoices = invoices.length > 0;

  const totalOutstandingUsdc =
    summary?.total_outstanding_usdc ??
    invoices
      .filter((i) =>
        ["unpaid", "pending", "overdue"].includes(i.status?.toLowerCase() || "")
      )
      .reduce((acc, i) => acc + toUsdcAmount(i.amount, i.currency, i.usdc_amount), 0);

  const pendingCount =
    summary?.pending_count ??
    invoices.filter((i) =>
      ["unpaid", "pending"].includes(i.status?.toLowerCase() || "")
    ).length;

  const totalPaidUsdc =
    summary?.total_paid_usdc ??
    invoices
      .filter((i) => (i.status?.toLowerCase() || "") === "paid")
      .reduce((acc, i) => acc + toUsdcAmount(i.amount, i.currency, i.usdc_amount), 0);

  const totalOverdueUsdc =
    summary?.total_overdue_usdc ??
    invoices
      .filter((i) => (i.status?.toLowerCase() || "") === "overdue")
      .reduce((acc, i) => acc + toUsdcAmount(i.amount, i.currency, i.usdc_amount), 0);

  const overdueCount =
    summary?.overdue_count ??
    invoices.filter((i) => (i.status?.toLowerCase() || "") === "overdue").length;

  const draftCount =
    summary?.draft_count ??
    invoices.filter((i) => (i.status?.toLowerCase() || "") === "draft").length;

  const thisMonthPaid = totalPaidUsdc;
  const thisMonthOverdue = totalOverdueUsdc;
  const thisMonthPending = Math.max(0, totalOutstandingUsdc - thisMonthOverdue);
  const totalVolume = thisMonthPaid + thisMonthPending + thisMonthOverdue || 1;
  const paidPercent = Math.round((thisMonthPaid / totalVolume) * 100);
  const pendingPercent = Math.round((thisMonthPending / totalVolume) * 100);
  const overduePercent = Math.max(0, 100 - paidPercent - pendingPercent);

  const formatPrimaryKpi = (usdcVal: number) => {
    if (displayCurrency === "NGN") {
      return usdcVal <= 0 ? "₦0.00" : formatCompactNaira(usdcToNgn(usdcVal));
    }
    return usdcVal <= 0 ? "$0.00 USDC" : formatCompactUsdc(usdcVal);
  };

  const formatSecondaryKpi = (usdcVal: number) => {
    if (displayCurrency === "NGN") {
      return `≈ ${formatUsdc(usdcVal)} on Solana`;
    }
    return `≈ ${formatNaira(usdcToNgn(usdcVal))}`;
  };

  const renderStatusPill = (status: string) => {
    const s = status?.toLowerCase() || "draft";
    if (s === "paid" || s === "active") {
      return (
        <span className="bg-[#EAF7EF] text-[#1E8E4E] text-[11px] font-medium px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#1E8E4E]" />
          Paid
        </span>
      );
    }
    if (s === "escrowed") {
      return (
        <span className="bg-[#FEF4E6] border border-amber-200 text-[#92400E] text-[11px] font-medium px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#D97706]" />
          Escrowed
        </span>
      );
    }
    if (s === "unpaid" || s === "pending") {
      return (
        <span className="bg-[#FEF4E6] text-[#D97706] text-[11px] font-medium px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#D97706]" />
          Unpaid
        </span>
      );
    }
    if (s === "overdue") {
      return (
        <span className="bg-[#FDECEC] text-[#DC2626] text-[11px] font-medium px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#DC2626]" />
          Overdue
        </span>
      );
    }
    return (
      <span className="bg-[#F3F4F6] text-[#6B7280] text-[11px] font-medium px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5">
        <span className="w-1.5 h-1.5 rounded-full bg-[#6B7280]" />
        Draft
      </span>
    );
  };

  return (
    <AppShell>
      {/* Top Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 tracking-tight">
            Dashboard
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Track your invoices, Naira revenue, and Solana Devnet USDC settlements in real-time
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

          <Link
            href="/clients/new"
            className="border border-[#EAE8E4] text-gray-700 bg-white hover:bg-[#FAF9F6] px-4 py-2 rounded-lg text-sm font-medium transition-colors shadow-2xs"
          >
            Add Client
          </Link>
          <Link
            href="/invoices/new"
            className="bg-[#C85228] hover:bg-[#B0451F] text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors shadow-2xs flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>Create Invoice</span>
          </Link>
        </div>
      </div>

      {/* 4 Stat Cards Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <div className="bg-white border border-[#EAE8E4] rounded-xl p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)] flex flex-col justify-between">
          <div className="flex items-center gap-1.5 text-gray-500">
            <Clock className="w-3.5 h-3.5" />
            <span className="text-xs text-[#8C8985] uppercase tracking-wider font-semibold">
              TOTAL OUTSTANDING
            </span>
          </div>
          <div className="bg-[#F5F5F4] rounded-lg p-4 mt-2.5">
            <p className="text-2xl font-bold text-gray-900 tracking-tight tabular-nums">
              {formatPrimaryKpi(totalOutstandingUsdc)}
            </p>
            <p className="text-[11px] text-gray-500 mt-1 tabular-nums">
              {!hasInvoices
                ? formatSecondaryKpi(0)
                : `${pendingCount} pending · ${formatSecondaryKpi(totalOutstandingUsdc)}`}
            </p>
          </div>
        </div>

        <div className="bg-white border border-[#EAE8E4] rounded-xl p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)] flex flex-col justify-between">
          <div className="flex items-center gap-1.5 text-gray-500">
            <Clock className="w-3.5 h-3.5" />
            <span className="text-xs text-[#8C8985] uppercase tracking-wider font-semibold">
              TOTAL PAID
            </span>
          </div>
          <div className="bg-[#F5F5F4] rounded-lg p-4 mt-2.5">
            <p className="text-2xl font-bold text-gray-900 tracking-tight tabular-nums">
              {formatPrimaryKpi(totalPaidUsdc)}
            </p>
            <p className="text-[11px] text-gray-500 mt-1 tabular-nums">
              {formatSecondaryKpi(totalPaidUsdc)}
            </p>
          </div>
        </div>

        <div className="bg-white border border-[#EAE8E4] rounded-xl p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)] flex flex-col justify-between">
          <div className="flex items-center gap-1.5 text-gray-500">
            <CircleAlert className="w-3.5 h-3.5" />
            <span className="text-xs text-[#8C8985] uppercase tracking-wider font-semibold">
              OVERDUE
            </span>
          </div>
          <div className="bg-[#F5F5F4] rounded-lg p-4 mt-2.5">
            <p className="text-2xl font-bold text-gray-900 tracking-tight tabular-nums">
              {formatPrimaryKpi(totalOverdueUsdc)}
            </p>
            <p className="text-[11px] text-gray-500 mt-1 tabular-nums">
              {!hasInvoices
                ? formatSecondaryKpi(0)
                : `${overdueCount} overdue · ${formatSecondaryKpi(totalOverdueUsdc)}`}
            </p>
          </div>
        </div>

        <div className="bg-white border border-[#EAE8E4] rounded-xl p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)] flex flex-col justify-between">
          <div className="flex items-center gap-1.5 text-gray-500">
            <FileText className="w-3.5 h-3.5" />
            <span className="text-xs text-[#8C8985] uppercase tracking-wider font-semibold">
              DRAFT
            </span>
          </div>
          <div className="bg-[#F5F5F4] rounded-lg p-4 mt-2.5">
            <p className="text-2xl font-bold text-gray-900 tracking-tight tabular-nums">
              {!hasInvoices ? "0" : draftCount}
            </p>
            <p className="text-[11px] text-gray-500 mt-1 tabular-nums">
              {!hasInvoices ? "No drafts saved" : `${draftCount} invoices not sent yet`}
            </p>
          </div>
        </div>
      </div>

      {/* Empty State vs Populated State */}
      {!hasInvoices ? (
        <div className="border-2 border-dashed border-[#E2E0D8] rounded-xl bg-white min-h-[420px] flex flex-col items-center justify-center text-center p-8">
          <div className="w-12 h-12 rounded-xl bg-[#F3F2EE] flex items-center justify-center text-gray-400 mb-3">
            <FileText className="w-6 h-6 stroke-[1.5]" />
          </div>
          <h3 className="font-bold text-base text-gray-900">No invoices yet</h3>
          <p className="text-xs text-gray-500 max-w-sm mt-1 mb-5">
            Create your first invoice in NGN or USDC and settle borderlessly on Solana Devnet.
          </p>
          <Link
            href="/invoices/new"
            className="bg-[#C85228] hover:bg-[#B0451F] text-white px-5 py-2.5 rounded-lg text-sm font-medium transition-colors shadow-2xs flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            <span>Create Invoice</span>
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white border border-[#EAE8E4] rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.02)] flex flex-col justify-between">
            <div>
              <div className="px-5 py-3.5 flex items-center justify-between border-b border-[#EAE8E4]">
                <h2 className="text-sm font-bold text-gray-900">Recent Invoices</h2>
                <Link
                  href="/invoices"
                  className="text-xs text-gray-400 hover:text-gray-600 font-medium flex items-center gap-0.5 transition-colors"
                >
                  <span>view all</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </Link>
              </div>

              <div className="bg-[#F5F5F4] px-5 py-2.5 grid grid-cols-12 items-center border-b border-[#EAE8E4] text-xs text-[#8C8985] uppercase tracking-wider font-semibold">
                <div className="col-span-2">Invoice ID</div>
                <div className="col-span-4">Client</div>
                <div className="col-span-3 text-center">Amount</div>
                <div className="col-span-3 text-right">Status</div>
              </div>

              <div className="divide-y divide-[#F0EFEB]">
                {invoices.slice(0, 6).map((inv) => {
                  const invUsdc = toUsdcAmount(inv.amount, inv.currency, inv.usdc_amount);
                  return (
                    <div
                      key={inv.id}
                      onClick={() => router.push(`/invoices/${inv.id}`)}
                      className="px-5 py-3 grid grid-cols-12 items-center hover:bg-[#FAF9F6] cursor-pointer transition-colors text-xs"
                    >
                      <div className="col-span-2 text-sm text-gray-600 font-normal tabular-nums">
                        {inv.invoice_number || `INV-${String(inv.id).padStart(4, "0")}`}
                      </div>

                      <div className="col-span-4 min-w-0 pr-2">
                        <p className="text-base font-bold text-gray-900 truncate">
                          {inv.client_name}
                        </p>
                        <p className="text-sm text-gray-600 truncate mt-0.5">
                          {inv.service_summary || "Design Services"}
                        </p>
                      </div>

                      <div className="col-span-3 text-center tabular-nums">
                        <p className="text-base font-bold text-gray-900">
                          {formatInvoiceAmount(inv.amount, inv.currency)}
                        </p>
                        <p className="text-[11px] text-gray-400">
                          {inv.currency?.toUpperCase() === "NGN"
                            ? `≈ ${formatUsdc(invUsdc)}`
                            : `≈ ${formatNaira(usdcToNgn(invUsdc))}`}
                        </p>
                      </div>

                      <div className="col-span-3 text-right flex justify-end">
                        {renderStatusPill(inv.status)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="space-y-6">
            <div className="bg-white border border-[#EAE8E4] rounded-xl p-4 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-gray-900">This Month</h3>
                <span className="text-xs text-gray-400 font-normal">
                  Summary ({displayCurrency})
                </span>
              </div>

              <div className="bg-[#F5F5F4] rounded-lg p-4 mt-2.5 mb-4 border border-[#EAE8E4]">
                <p className="text-2xl font-bold text-gray-900 tracking-tight tabular-nums">
                  {formatPrimaryKpi(thisMonthPaid)}
                </p>
                <p className="text-[11px] text-gray-400 mt-1 tabular-nums">
                  Total settled · {formatSecondaryKpi(thisMonthPaid)}
                </p>
              </div>

              <div className="space-y-2.5 text-xs tabular-nums">
                <div className="flex items-center justify-between">
                  <span className="text-gray-500">Paid</span>
                  <span className="font-bold text-[#1E8E4E]">
                    {displayCurrency === "NGN"
                      ? formatNaira(usdcToNgn(thisMonthPaid))
                      : formatUsdc(thisMonthPaid)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-gray-500">Pending</span>
                  <span className="font-bold text-[#D97706]">
                    {displayCurrency === "NGN"
                      ? formatNaira(usdcToNgn(thisMonthPending))
                      : formatUsdc(thisMonthPending)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-gray-500">Overdue</span>
                  <span className="font-bold text-[#DC2626]">
                    {displayCurrency === "NGN"
                      ? formatNaira(usdcToNgn(thisMonthOverdue))
                      : formatUsdc(thisMonthOverdue)}
                  </span>
                </div>
              </div>

              <div className="h-2 rounded-full flex overflow-hidden mt-4 gap-0.5 bg-[#F5F5F4]">
                <div
                  style={{ width: `${paidPercent}%` }}
                  className="bg-[#1E8E4E] rounded-l-full h-full"
                />
                <div
                  style={{ width: `${pendingPercent}%` }}
                  className="bg-[#D97706] h-full"
                />
                <div
                  style={{ width: `${overduePercent}%` }}
                  className="bg-[#DC2626] rounded-r-full h-full"
                />
              </div>
            </div>

            <div className="bg-white border border-[#EAE8E4] rounded-xl p-4 shadow-[0_1px_2px_rgba(0,0,0,0.02)] space-y-3">
              <h3 className="text-sm font-bold text-gray-900">Quick Actions</h3>
              <div className="space-y-2">
                <Link
                  href="/invoices/new"
                  className="w-full bg-[#FAF9F6] border border-[#EAE8E4] hover:border-[#C85228] p-3 rounded-lg flex items-center justify-between transition-colors group"
                >
                  <span className="text-xs font-semibold text-gray-800 group-hover:text-[#C85228] transition-colors">
                    New Invoice
                  </span>
                  <Plus className="w-4 h-4 text-gray-400 group-hover:text-[#C85228] transition-colors" />
                </Link>
                <Link
                  href="/clients/new"
                  className="w-full bg-[#FAF9F6] border border-[#EAE8E4] hover:border-[#C85228] p-3 rounded-lg flex items-center justify-between transition-colors group"
                >
                  <span className="text-xs font-semibold text-gray-800 group-hover:text-[#C85228] transition-colors">
                    New Client
                  </span>
                  <Plus className="w-4 h-4 text-gray-400 group-hover:text-[#C85228] transition-colors" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
