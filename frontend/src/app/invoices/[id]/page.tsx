"use client";

import React, { Suspense, useEffect, useState, use } from "react";
import Link from "next/link";
import AppShell from "@/components/AppShell";
import SendInvoiceModal from "@/components/SendInvoiceModal";
import { API_BASE } from "@/utils/api";
import {
  formatInvoiceAmount,
  formatUsdc,
  formatZeroAmount,
  toUsdcAmount,
} from "@/utils/format";
import {
  ArrowLeft,
  Download,
  Copy,
  Check,
  Send,
  ShieldCheck,
  ExternalLink,
  AlertCircle,
  ChevronDown,
  Lock,
} from "lucide-react";

interface LineItem {
  description: string;
  subtitle?: string;
  qty: number;
  rate: number;
  amount: number;
}

interface InvoiceDetail {
  id: number;
  invoice_number: string;
  client_id?: number | null;
  client_name: string;
  client_email?: string | null;
  sender_name?: string | null;
  sender_email?: string | null;
  freelancer_wallet?: string | null;
  service_summary?: string | null;
  issue_date: string;
  due_date: string;
  amount: number;
  usdc_amount?: number | null;
  currency: string;
  status: string;
  line_items_json?: string;
  notes?: string | null;
  solana_reference?: string | null;
  solana_tx_signature?: string | null;
  payment_mode?: string | null;
  escrow_pda?: string | null;
  escrow_status?: string | null;
  escrow_fund_tx?: string | null;
  escrow_release_tx?: string | null;
}

function InvoiceSkeleton() {
  return (
    <div className="animate-pulse space-y-6">
      <div className="flex items-center justify-between pb-6 border-b border-[#EAE8E4]">
        <div className="flex items-center gap-3">
          <div className="w-5 h-5 bg-gray-200 rounded" />
          <div className="w-20 h-4 bg-gray-200 rounded" />
          <div className="w-14 h-4 bg-gray-200 rounded-full" />
        </div>
        <div className="flex items-center gap-2.5">
          <div className="w-24 h-7 bg-gray-200 rounded-lg" />
          <div className="w-28 h-7 bg-gray-200 rounded-lg" />
        </div>
      </div>
      <div className="flex justify-between items-start pb-6 border-b border-[#EAE8E4]">
        <div>
          <div className="w-28 h-5 bg-gray-200 rounded mb-1.5" />
          <div className="w-40 h-3 bg-gray-200 rounded mb-1" />
          <div className="w-56 h-3 bg-gray-200 rounded" />
        </div>
        <div className="flex flex-col items-end">
          <div className="w-16 h-3 bg-gray-200 rounded mb-1.5" />
          <div className="w-20 h-4 bg-gray-200 rounded mb-1" />
          <div className="w-28 h-3 bg-gray-200 rounded" />
        </div>
      </div>
      <div className="bg-[#F5F5F4] rounded-xl p-5 space-y-4">
        <div className="w-28 h-4 bg-gray-200 rounded" />
        <div className="w-full h-10 bg-gray-200 rounded-lg" />
      </div>
    </div>
  );
}

export default function InvoicePreviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<InvoiceSkeleton />}>
      <AppShell>
        <div className="py-4 flex justify-center text-gray-900 font-sans antialiased">
          <div className="w-full max-w-3xl bg-white border border-[#EAE8E4] rounded-2xl shadow-sm p-8 flex flex-col justify-between">
            <InvoiceContent params={params} />
          </div>
        </div>
      </AppShell>
    </Suspense>
  );
}

function InvoiceContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const resolvedParams = use(params);
  const invoiceId = resolvedParams.id;

  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null);
  const [lineItems, setLineItems] = useState<LineItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showToast, setShowToast] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [workspaceName, setWorkspaceName] = useState("Sapi Studio");
  const [workspaceEmail, setWorkspaceEmail] = useState("");
  const [workspaceWallet, setWorkspaceWallet] = useState("");

  useEffect(() => {
    try {
      const saved = localStorage.getItem("sapi_user_profile");
      if (saved) {
        const p = JSON.parse(saved);
        if (p.workspaceName) setWorkspaceName(p.workspaceName);
        if (p.email) setWorkspaceEmail(p.email);
        if (p.solanaWallet) setWorkspaceWallet(p.solanaWallet);
      }
    } catch {}
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function fetchInvoice() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`${API_BASE}/invoices/${invoiceId}`, {
          signal: controller.signal,
          cache: "no-store",
        });

        if (res.ok) {
          const data: InvoiceDetail = await res.json();
          setInvoice(data);

          if (data.line_items_json) {
            try {
              const parsed = JSON.parse(data.line_items_json);
              if (Array.isArray(parsed)) {
                setLineItems(parsed);
              }
            } catch {
              setLineItems([]);
            }
          }
        } else {
          setError(`Invoice #${invoiceId} could not be found.`);
        }
      } catch {
        if (!controller.signal.aborted) {
          setError("Unable to load invoice from the Sapi API.");
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    fetchInvoice();
    return () => controller.abort();
  }, [invoiceId]);

  const handleCopyPaymentLink = () => {
    if (typeof window !== "undefined" && invoice) {
      const link = `${window.location.origin}/pay/${invoice.id}`;
      navigator.clipboard.writeText(link);
      setCopied(true);
      setShowToast(true);
      setTimeout(() => {
        setCopied(false);
        setShowToast(false);
      }, 3000);
    }
  };

  const renderStatusPill = (status: string) => {
    const s = status?.toLowerCase() || "draft";
    if (s === "paid" || s === "active") {
      return (
        <span className="bg-[#EAF7EF] text-[#1E8E4E] text-xs font-medium px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#1E8E4E]" />
          Paid
        </span>
      );
    }
    if (s === "escrowed") {
      return (
        <span className="bg-[#FEF4E6] border border-amber-200 text-[#92400E] text-xs font-medium px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#D97706]" />
          Escrowed
        </span>
      );
    }
    if (s === "unpaid" || s === "pending") {
      return (
        <span className="bg-[#FEF4E6] text-[#D97706] text-xs font-medium px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#D97706]" />
          Unpaid
        </span>
      );
    }
    if (s === "overdue") {
      return (
        <span className="bg-[#FDECEC] text-[#DC2626] text-xs font-medium px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#DC2626]" />
          Overdue
        </span>
      );
    }
    return (
      <span className="bg-[#F3F4F6] text-[#6B7280] text-xs font-medium px-2.5 py-0.5 rounded-full inline-flex items-center gap-1.5">
        <span className="w-1.5 h-1.5 rounded-full bg-[#6B7280]" />
        Draft
      </span>
    );
  };

  if (loading) {
    return <InvoiceSkeleton />;
  }

  if (error || !invoice) {
    return (
      <div className="py-12 text-center space-y-4">
        <div className="w-12 h-12 rounded-full bg-red-50 text-red-500 flex items-center justify-center mx-auto">
          <AlertCircle className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-bold text-gray-900">Invoice unavailable</h2>
        <p className="text-xs text-gray-500 max-w-sm mx-auto">{error}</p>
        <Link
          href="/invoices"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C85228] hover:underline"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Invoices</span>
        </Link>
      </div>
    );
  }

  const senderName = invoice.sender_name || workspaceName || "Sapi Studio";
  const senderEmail = invoice.sender_email || workspaceEmail || "hello@sapi.finance";
  const payoutWallet = invoice.freelancer_wallet || workspaceWallet || "";
  const usdcSettlement = toUsdcAmount(invoice.amount, invoice.currency, invoice.usdc_amount);
  const isPaid = invoice.status?.toLowerCase() === "paid" || invoice.escrow_status === "Released";
  const isEscrowed =
    !isPaid &&
    (invoice.status?.toLowerCase() === "escrowed" || invoice.escrow_status === "Funded");

  return (
    <div className="relative">
      {showToast && (
        <div className="fixed top-6 right-6 z-50 bg-gray-900 text-white text-xs px-4 py-2.5 rounded-lg shadow-xl flex items-center gap-2 border border-gray-700">
          <Check className="w-4 h-4 text-emerald-400" />
          <span>Payment link copied to clipboard!</span>
        </div>
      )}

      {/* Top Action Bar */}
      <div className="flex items-center justify-between pb-6 mb-6 border-b border-[#EAE8E4]">
        <div className="flex items-center gap-3">
          <Link
            href="/invoices"
            className="p-1 -ml-1 text-gray-400 hover:text-gray-900 transition-colors rounded-md"
            aria-label="Back to Invoices"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <span className="font-bold text-sm text-gray-900">
            {invoice.invoice_number}
          </span>
          {renderStatusPill(invoice.status)}
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => window.print()}
            className="border border-[#EAE8E4] text-gray-700 bg-white hover:bg-[#FAF9F6] px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 shadow-2xs"
          >
            <Download className="w-3.5 h-3.5 text-gray-500" />
            <span>Download</span>
          </button>

          <Link
            href={`/pay/${invoice.id}`}
            target="_blank"
            className="border border-[#EAE8E4] text-gray-700 bg-white hover:bg-[#FAF9F6] px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 shadow-2xs"
          >
            <ExternalLink className="w-3.5 h-3.5 text-gray-500" />
            <span>Public View</span>
          </Link>

          <button
            type="button"
            onClick={() => setIsShareModalOpen(true)}
            className="bg-[#C85228] hover:bg-[#B0451F] text-white px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors shadow-2xs flex items-center gap-1.5"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send Invoice</span>
          </button>
        </div>
      </div>

      {/* Sender & Invoice Meta Row */}
      <div className="flex justify-between items-start pb-6 mb-6 border-b border-[#EAE8E4]">
        <div>
          <h2 className="text-base font-bold text-gray-900 tracking-tight">
            {senderName}
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            {invoice.service_summary || "Design & Creative Services"}
          </p>
          <p className="text-xs text-gray-400 mt-1">{senderEmail}</p>
        </div>

        <div className="text-right">
          <span className="text-[11px] font-bold text-[#C85228] tracking-wider uppercase">
            INVOICE
          </span>
          <p className="text-sm font-bold text-gray-900 mt-0.5">
            {invoice.invoice_number}
          </p>
          <p className="text-xs text-gray-400 mt-1">
            Issue date · {invoice.issue_date}
          </p>
          <p className="text-xs text-gray-400 mt-0.5">
            Due date · {invoice.due_date}
          </p>
        </div>
      </div>

      {/* Client & Total Highlight Row */}
      <div className="flex justify-between items-start mb-6">
        <div>
          <p className="text-[10px] uppercase tracking-wider font-semibold text-gray-400 mb-0.5">
            Bill To
          </p>
          <h3 className="text-sm font-bold text-gray-900">
            {invoice.client_name}
          </h3>
          {invoice.client_email && (
            <p className="text-xs text-gray-400 mt-0.5">{invoice.client_email}</p>
          )}
        </div>

        <div className="text-right">
          <p className="text-2xl font-bold text-[#C85228] tracking-tight tabular-nums">
            {formatInvoiceAmount(invoice.amount, invoice.currency)}
          </p>
          {invoice.currency?.toUpperCase() === "NGN" && (
            <p className="text-xs text-gray-500 mt-0.5 tabular-nums">
              Settlement: {formatUsdc(usdcSettlement)}
            </p>
          )}
          <p
            className={`text-xs font-medium mt-0.5 tabular-nums ${
              isPaid
                ? "text-emerald-600"
                : isEscrowed
                ? "text-amber-700"
                : "text-[#DC2626]"
            }`}
          >
            {isPaid
              ? "Payment received"
              : isEscrowed
              ? "Locked in Escrow"
              : `Due · ${invoice.due_date}`}
          </p>
        </div>
      </div>

      {/* Line Items Table */}
      <div className="mb-6">
        <div className="bg-[#F5F5F4] rounded-md px-4 py-2 text-xs font-medium text-gray-500 grid grid-cols-12 items-center">
          <div className="col-span-6">Description</div>
          <div className="col-span-2 text-center">Qty</div>
          <div className="col-span-2 text-right">Rate</div>
          <div className="col-span-2 text-right">Amount</div>
        </div>

        <div className="divide-y divide-[#F0EFEB]">
          {lineItems.length > 0 ? (
            lineItems.map((item, idx) => (
              <div
                key={idx}
                className="px-4 py-3.5 grid grid-cols-12 items-center text-xs"
              >
                <div className="col-span-6 pr-2">
                  <p className="font-semibold text-gray-900">
                    {item.description}
                  </p>
                  {item.subtitle && (
                    <p className="text-[11px] text-gray-400 mt-0.5">
                      {item.subtitle}
                    </p>
                  )}
                </div>
                <div className="col-span-2 text-center text-gray-700 tabular-nums">
                  {item.qty}
                </div>
                <div className="col-span-2 text-right text-gray-700 tabular-nums">
                  {formatInvoiceAmount(item.rate, invoice.currency)}
                </div>
                <div className="col-span-2 text-right font-semibold text-gray-900 tabular-nums">
                  {formatInvoiceAmount(item.amount, invoice.currency)}
                </div>
              </div>
            ))
          ) : (
            <div className="px-4 py-3.5 grid grid-cols-12 items-center text-xs">
              <div className="col-span-6 pr-2">
                <p className="font-semibold text-gray-900">
                  {invoice.service_summary || "Freelance Services"}
                </p>
              </div>
              <div className="col-span-2 text-center text-gray-700 tabular-nums">1</div>
              <div className="col-span-2 text-right text-gray-700 tabular-nums">
                {formatInvoiceAmount(invoice.amount, invoice.currency)}
              </div>
              <div className="col-span-2 text-right font-semibold text-gray-900 tabular-nums">
                {formatInvoiceAmount(invoice.amount, invoice.currency)}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Totals Section */}
      <div className="border-t border-[#EAE8E4] pt-4 mb-8">
        <div className="w-64 ml-auto space-y-2 text-xs">
          <div className="flex justify-between items-center">
            <span className="text-gray-500">Subtotal</span>
            <span className="font-semibold text-gray-800 tabular-nums">
              {formatInvoiceAmount(invoice.amount, invoice.currency)}
            </span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-gray-500">Discount</span>
            <span className="text-gray-700 tabular-nums">{formatZeroAmount(invoice.currency)}</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-gray-500">VAT (0%)</span>
            <span className="text-gray-700 tabular-nums">{formatZeroAmount(invoice.currency)}</span>
          </div>
          <div className="flex justify-between items-center pt-2 border-t border-[#EAE8E4]">
            <span className="text-sm font-bold text-gray-900">
              Total Due
            </span>
            <span className="text-base font-bold text-[#C85228] tabular-nums">
              {formatInvoiceAmount(invoice.amount, invoice.currency)}
            </span>
          </div>
        </div>
      </div>

      {/* Settlement Box - Internal Preview Version */}
      <div className="bg-[#F5F5F4] rounded-xl p-5 border border-[#EAE8E4]">
        <div className="flex items-center justify-between pb-3 border-b border-[#EAE8E4]">
          <span className="text-xs font-bold text-gray-900">
            Settlement Details
          </span>
          <span className="text-xs text-gray-500">Solana Devnet USDC</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3.5 text-xs">
          <div>
            <p className="text-[11px] text-gray-400">Settlement Method</p>
            <p className="font-bold text-gray-900 mt-0.5 inline-flex items-center gap-1.5">
              {invoice.payment_mode === "escrow" && <Lock className="w-3.5 h-3.5 text-[#C85228]" />}
              <span>
                {invoice.payment_mode === "escrow"
                  ? "Milestone Escrow (Anchor)"
                  : "Instant Solana Pay (USDC)"}
              </span>
            </p>
          </div>
          <div>
            <p className="text-[11px] text-gray-400">Payout Wallet</p>
            <p className="font-bold text-gray-900 mt-0.5 font-mono truncate">
              {payoutWallet
                ? `${payoutWallet.slice(0, 6)}...${payoutWallet.slice(-4)}`
                : "Not configured"}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-gray-400">On-Chain Settlement</p>
            <p className="font-bold text-[#C85228] mt-0.5 tabular-nums">
              {formatUsdc(usdcSettlement)}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleCopyPaymentLink}
          className="w-full bg-[#C85228] hover:bg-[#B0451F] text-white font-medium py-3 rounded-lg mt-4 text-sm transition-colors shadow-sm flex items-center justify-center gap-2 cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-4 h-4 text-white" />
              <span>Copied!</span>
            </>
          ) : (
            <>
              <Copy className="w-4 h-4" />
              <span>Copy Payment Link for Client</span>
            </>
          )}
        </button>

        <details className="mt-3.5 pt-3 border-t border-[#EAE8E4] group">
          <summary className="list-none flex items-center justify-between gap-2 text-xs text-gray-500 hover:text-gray-800 cursor-pointer select-none">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#C85228]" />
              <span>On-Chain Verification Details</span>
            </span>
            <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" />
          </summary>

          <div className="mt-3 space-y-2 text-[11px] text-gray-600">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-gray-500">Solana Pay Reference</span>
              <span className="font-mono text-gray-700 break-all">
                {invoice.solana_reference || "Auto-generated"}
              </span>
            </div>

            {invoice.escrow_pda && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-gray-500">Escrow PDA</span>
                <a
                  href={`https://explorer.solana.com/address/${invoice.escrow_pda}?cluster=devnet`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-[#C85228] hover:underline inline-flex items-center gap-1 break-all"
                >
                  <span>{invoice.escrow_pda}</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              </div>
            )}

            {invoice.escrow_fund_tx && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-gray-500">Escrow Fund TX</span>
                <a
                  href={`https://explorer.solana.com/tx/${invoice.escrow_fund_tx}?cluster=devnet`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-[#C85228] hover:underline inline-flex items-center gap-1"
                >
                  <span>{invoice.escrow_fund_tx.slice(0, 14)}...</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              </div>
            )}

            {(invoice.escrow_release_tx || invoice.solana_tx_signature) && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-gray-500">Settlement TX</span>
                <a
                  href={`https://explorer.solana.com/tx/${
                    invoice.escrow_release_tx || invoice.solana_tx_signature
                  }?cluster=devnet`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-[#1E8E4E] hover:underline inline-flex items-center gap-1"
                >
                  <span>
                    {(invoice.escrow_release_tx || invoice.solana_tx_signature || "").slice(0, 14)}...
                  </span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              </div>
            )}
          </div>
        </details>
      </div>

      <p className="text-[11px] text-gray-400 mt-6 text-center leading-relaxed">
        Thank you for choosing {senderName}. Payment by the due date is appreciated.
        {senderEmail ? ` For any questions please reach out via ${senderEmail}.` : ""}
      </p>

      <SendInvoiceModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        invoice={invoice}
        workspaceName={senderName}
      />
    </div>
  );
}
