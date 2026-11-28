"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import AppShell, {
  normalizeProfile,
  sanitizeSolanaAddress,
} from "@/components/AppShell";
import SendInvoiceModal from "@/components/SendInvoiceModal";
import { API_BASE } from "@/utils/api";
import {
  NGN_PER_USDC,
  formatInvoiceAmount,
  formatNaira,
  formatUsdc,
  toUsdcAmount,
  usdcToNgn,
} from "@/utils/format";
import { isValidSolanaAddress } from "@/utils/solanaPay";
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Lock,
  Plus,
  Send,
  Trash2,
  Wallet,
  Zap,
} from "lucide-react";

interface LineItemRow {
  description: string;
  subtitle: string;
  qty: string;
  rate: string;
}

const DEFAULT_USDC_ITEMS: LineItemRow[] = [
  {
    description: "Website Redesign",
    subtitle: "Full UI/UX redesign of company website",
    qty: "1",
    rate: "3",
  },
  {
    description: "Brand Guidelines",
    subtitle: "Typography, color system, usage rules",
    qty: "1",
    rate: "1.5",
  },
  {
    description: "Revision Round",
    subtitle: "One round of design revisions",
    qty: "1",
    rate: "0.5",
  },
];

const DEFAULT_NGN_ITEMS: LineItemRow[] = [
  {
    description: "Website Redesign",
    subtitle: "Full UI/UX redesign of company website",
    qty: "1",
    rate: "150000",
  },
  {
    description: "Brand Guidelines",
    subtitle: "Typography, color system, usage rules",
    qty: "1",
    rate: "75000",
  },
  {
    description: "Revision Round",
    subtitle: "One round of design revisions",
    qty: "1",
    rate: "25000",
  },
];

const AFRICAN_COUNTRIES = new Set([
  "nigeria",
  "kenya",
  "ghana",
  "south africa",
  "rwanda",
  "egypt",
]);

function sanitizeDecimalInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, "");
  const dotIdx = cleaned.indexOf(".");
  if (dotIdx === -1) return cleaned;
  return `${cleaned.slice(0, dotIdx + 1)}${cleaned
    .slice(dotIdx + 1)
    .replace(/\./g, "")}`;
}

function parseNum(val: string): number {
  const parsed = parseFloat(val);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export default function NewInvoicePage() {
  const router = useRouter();
  const { publicKey, connected } = useWallet();
  const { setVisible } = useWalletModal();

  const [clientName, setClientName] = useState("");
  const [clientEmail, setClientEmail] = useState("");
  const [serviceSummary, setServiceSummary] = useState("Website Redesign");
  const [issueDate, setIssueDate] = useState("10 May 2026");
  const [dueDate, setDueDate] = useState("24 May 2026");
  const [currency, setCurrency] = useState<"NGN" | "USDC">("NGN");
  const [paymentMode, setPaymentMode] = useState<"direct" | "escrow">("direct");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [ownerEmail, setOwnerEmail] = useState("default@sapi.com");
  const [workspaceName, setWorkspaceName] = useState("Sapi Studio");
  const [payoutWallet, setPayoutWallet] = useState("");
  const [pendingWalletBind, setPendingWalletBind] = useState(false);

  const [items, setItems] = useState<LineItemRow[]>(DEFAULT_NGN_ITEMS);
  const initializedCurrencyRef = useRef(false);

  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [createdInvoice, setCreatedInvoice] = useState<{
    id: number | string;
    invoice_number: string;
    client_name?: string;
    client_email?: string | null;
    amount?: number;
    currency?: string;
    usdc_amount?: number | null;
  } | null>(null);

  const loadWorkspaceProfile = () => {
    try {
      const activeEmail = (localStorage.getItem("sapi_active_email") || "")
        .toLowerCase()
        .trim();
      const savedProfile =
        (activeEmail && localStorage.getItem(`sapi_profile_${activeEmail}`)) ||
        localStorage.getItem("sapi_user_profile");
      if (savedProfile) {
        const normalized = normalizeProfile(JSON.parse(savedProfile), activeEmail);
        if (normalized.email) setOwnerEmail(normalized.email);
        if (normalized.workspaceName) setWorkspaceName(normalized.workspaceName);
        setPayoutWallet(sanitizeSolanaAddress(normalized.solanaWallet));

        if (!initializedCurrencyRef.current) {
          initializedCurrencyRef.current = true;
          const country = (normalized.country || "nigeria").trim().toLowerCase();
          const isAfrican = AFRICAN_COUNTRIES.has(country) || country === "";
          if (!isAfrican) {
            setCurrency("USDC");
            setItems(DEFAULT_USDC_ITEMS);
          }
        }
      }
    } catch {}
  };

  useEffect(() => {
    loadWorkspaceProfile();
    window.addEventListener("sapi_profile_updated", loadWorkspaceProfile);
    return () =>
      window.removeEventListener("sapi_profile_updated", loadWorkspaceProfile);
  }, []);

  const bindWalletToWorkspace = (walletAddress: string) => {
    setPayoutWallet(walletAddress);
    try {
      const activeEmail = (localStorage.getItem("sapi_active_email") || "")
        .toLowerCase()
        .trim();
      const raw =
        (activeEmail && localStorage.getItem(`sapi_profile_${activeEmail}`)) ||
        localStorage.getItem("sapi_user_profile");
      if (raw) {
        const normalized = normalizeProfile(JSON.parse(raw), activeEmail);
        const updatedWorkspaces = (normalized.workspaces || []).map((ws) =>
          ws.id === normalized.activeWorkspaceId
            ? { ...ws, solanaWallet: walletAddress }
            : ws
        );
        const updated = normalizeProfile(
          {
            ...normalized,
            solanaWallet: walletAddress,
            workspaces: updatedWorkspaces,
          },
          activeEmail
        );
        if (updated.email) {
          localStorage.setItem(
            `sapi_profile_${updated.email}`,
            JSON.stringify(updated)
          );
        }
        localStorage.setItem("sapi_user_profile", JSON.stringify(updated));
        window.dispatchEvent(new Event("sapi_profile_updated"));
      }
    } catch {}
  };

  useEffect(() => {
    if (pendingWalletBind && connected && publicKey) {
      setPendingWalletBind(false);
      bindWalletToWorkspace(publicKey.toBase58());
    }
  }, [pendingWalletBind, connected, publicKey]);

  const handleUseConnectedWallet = () => {
    if (connected && publicKey) {
      bindWalletToWorkspace(publicKey.toBase58());
      return;
    }
    setPendingWalletBind(true);
    setVisible(true);
  };

  const handleCurrencyChange = (nextCurrency: "NGN" | "USDC") => {
    if (nextCurrency === currency) return;
    setItems((prev) =>
      prev.map((item) => {
        if (!item.rate.trim()) return item;
        const rateNum = parseNum(item.rate);
        const converted =
          nextCurrency === "NGN"
            ? Math.round(rateNum * NGN_PER_USDC)
            : Number((rateNum / NGN_PER_USDC).toFixed(2));
        return { ...item, rate: String(converted) };
      })
    );
    setCurrency(nextCurrency);
  };

  const addItem = () => {
    setItems((prev) => [
      ...prev,
      { description: "", subtitle: "", qty: "1", rate: "" },
    ]);
  };

  const removeItem = (idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const updateItemText = (
    idx: number,
    field: "description" | "subtitle",
    value: string
  ) => {
    setItems((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, [field]: value } : item))
    );
  };

  const updateItemDecimal = (
    idx: number,
    field: "qty" | "rate",
    raw: string
  ) => {
    const clean = sanitizeDecimalInput(raw);
    setItems((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, [field]: clean } : item))
    );
  };

  const totalAmount = items.reduce(
    (acc, it) => acc + parseNum(it.qty) * parseNum(it.rate),
    0
  );
  const usdcSettlementAmount = toUsdcAmount(totalAmount, currency);

  const effectiveWallet =
    sanitizeSolanaAddress(payoutWallet) ||
    (connected && publicKey ? publicKey.toBase58() : "");

  const handleSaveInvoice = async (openShareModal = true) => {
    setSubmitError(null);
    if (totalAmount <= 0) {
      setSubmitError("Total invoice amount must be greater than zero.");
      return;
    }

    setSubmitting(true);
    const invoiceNum = `INV-${Math.floor(1000 + Math.random() * 9000)}`;

    const formattedItems = items.map((it) => {
      const q = parseNum(it.qty) || 1;
      const r = parseNum(it.rate);
      return {
        description: it.description,
        subtitle: it.subtitle,
        qty: q,
        rate: r,
        amount: Number((q * r).toFixed(6)),
      };
    });

    const payload = {
      invoice_number: invoiceNum,
      client_name: clientName.trim() || "Acme Studio",
      client_email: clientEmail.trim() || null,
      sender_name: workspaceName || "Sapi Studio",
      sender_email: ownerEmail,
      freelancer_wallet: isValidSolanaAddress(effectiveWallet)
        ? effectiveWallet
        : null,
      service_summary: serviceSummary.trim() || "Design Services",
      issue_date: issueDate,
      due_date: dueDate,
      amount: Number(totalAmount.toFixed(6)),
      usdc_amount: usdcSettlementAmount,
      currency,
      status: openShareModal ? "Unpaid" : "Draft",
      line_items_json: JSON.stringify(formattedItems),
      notes: notes.trim() || null,
      payment_mode: paymentMode,
      owner_email: ownerEmail,
    };

    try {
      const res = await fetch(
        `${API_BASE}/invoices?owner_email=${encodeURIComponent(ownerEmail)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );

      if (!res.ok) {
        const detail = await res.text();
        throw new Error(detail || `Failed to create invoice (${res.status})`);
      }

      const created = await res.json();
      if (openShareModal) {
        setCreatedInvoice(created);
        setIsShareModalOpen(true);
      } else {
        router.push(`/invoices/${created.id}`);
      }
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : "Unable to create invoice. Make sure the FastAPI backend is running."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await handleSaveInvoice(true);
  };

  return (
    <AppShell>
      <div className="max-w-4xl">
        {/* Breadcrumb */}
        <div className="flex items-center gap-1.5 text-xs text-gray-500 font-medium mb-1.5">
          <Link
            href="/invoices"
            className="hover:text-gray-900 transition-colors"
          >
            Invoices
          </Link>
          <ChevronRight className="w-3.5 h-3.5 text-gray-400" />
          <span className="text-gray-900">New invoice</span>
        </div>

        {/* Unified Header + Currency Selector */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 tracking-tight">
              Create new invoice
            </h1>
            <p className="text-sm text-gray-500 mt-1">
              Bill in NGN (₦) or USDC ($) and settle seamlessly on Solana Devnet.
            </p>
          </div>

          <div className="inline-flex items-center bg-[#F3F2EE] p-1 rounded-xl border border-[#EAE8E4] self-start sm:self-center shrink-0">
            {(["NGN", "USDC"] as const).map((curr) => (
              <button
                key={curr}
                type="button"
                onClick={() => handleCurrencyChange(curr)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  currency === curr
                    ? "bg-white text-[#C85228] shadow-xs"
                    : "text-[#686662] hover:text-gray-900"
                }`}
              >
                {curr === "NGN" ? "NGN (₦)" : "USDC ($)"}
              </button>
            ))}
          </div>
        </div>

        {/* Payout Wallet Banner */}
        {!effectiveWallet ? (
          <div className="mb-5 p-4 rounded-xl bg-[#FEF4E6] border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-[#92400E]">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
              <div>
                <p className="font-bold">No Solana payout wallet configured yet</p>
                <p className="mt-0.5 opacity-90">
                  Attach a Solana Devnet wallet so your client can pay in USDC
                  via Phantom, Solana Pay QR, or Milestone Escrow.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleUseConnectedWallet}
              className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#C85228] hover:bg-[#B0451F] text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              <Wallet className="w-3.5 h-3.5" />
              <span>
                {connected && publicKey
                  ? "Use Connected Wallet"
                  : "Connect & Use Wallet"}
              </span>
            </button>
          </div>
        ) : (
          <div className="mb-5 px-4 py-2.5 rounded-xl bg-[#EAF7EF] border border-emerald-200 flex items-center justify-between gap-3 text-xs text-[#1E8E4E]">
            <div className="flex items-center gap-2 font-medium min-w-0">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span className="truncate">
                Payout wallet:{" "}
                <code className="font-mono font-semibold">{effectiveWallet}</code>
              </span>
            </div>
            <Link
              href="/settings?tab=workspace"
              className="text-[11px] font-semibold underline shrink-0 hover:opacity-80"
            >
              Change in Settings
            </Link>
          </div>
        )}

        {/* Unified Form Card */}
        <div className="bg-white border border-[#EAE8E4] rounded-xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
          {submitError && (
            <div className="mb-5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{submitError}</span>
            </div>
          )}

          <form onSubmit={handleSubmit}>
            {/* Section 1: Client Details */}
            <div>
              <h2 className="text-sm font-bold text-gray-900">Client details</h2>
              <p className="text-xs text-gray-400 mt-0.5 mb-4">
                Specify who will receive this invoice from {workspaceName}.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                    Client Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. TechBridge Ltd"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    className="w-full bg-[#FAF9F6] border border-[#EAE8E4] rounded-lg px-3.5 py-2 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:border-[#C85228] transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                    Client Email
                  </label>
                  <input
                    type="email"
                    placeholder="hello@techbridge.ng"
                    value={clientEmail}
                    onChange={(e) => setClientEmail(e.target.value)}
                    className="w-full bg-[#FAF9F6] border border-[#EAE8E4] rounded-lg px-3.5 py-2 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:border-[#C85228] transition-colors"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                    Service Summary
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Website Redesign"
                    value={serviceSummary}
                    onChange={(e) => setServiceSummary(e.target.value)}
                    className="w-full bg-[#FAF9F6] border border-[#EAE8E4] rounded-lg px-3.5 py-2 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:border-[#C85228] transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                    Issue Date
                  </label>
                  <input
                    type="text"
                    value={issueDate}
                    onChange={(e) => setIssueDate(e.target.value)}
                    className="w-full bg-[#FAF9F6] border border-[#EAE8E4] rounded-lg px-3.5 py-2 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:border-[#C85228] transition-colors tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                    Due Date
                  </label>
                  <input
                    type="text"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full bg-[#FAF9F6] border border-[#EAE8E4] rounded-lg px-3.5 py-2 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:border-[#C85228] transition-colors tabular-nums"
                  />
                </div>
              </div>
            </div>

            <hr className="border-t border-[#EAE8E4] my-6" />

            {/* Section 2: Settlement Mode Picker */}
            <div>
              <h2 className="text-sm font-bold text-gray-900">
                Settlement mode
              </h2>
              <p className="text-xs text-gray-400 mt-0.5 mb-3">
                Choose how your client will settle this invoice on Solana
                Devnet.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setPaymentMode("direct")}
                  className={`text-left p-4 rounded-xl border transition-all cursor-pointer flex items-start gap-3 ${
                    paymentMode === "direct"
                      ? "bg-[#C85228]/5 border-[#C85228] ring-1 ring-[#C85228]"
                      : "bg-[#FAF9F6] border-[#EAE8E4] hover:border-[#D6D3CD]"
                  }`}
                >
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      paymentMode === "direct"
                        ? "bg-[#C85228] text-white"
                        : "bg-white border border-[#EAE8E4] text-gray-500"
                    }`}
                  >
                    <Zap className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-gray-900">
                        Instant Solana Pay (USDC)
                      </span>
                    </div>
                    <p className="text-[11px] text-gray-500 mt-1 leading-relaxed">
                      Client pays directly to your wallet via Phantom or QR code
                      with immediate on-chain receipt verification.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setPaymentMode("escrow")}
                  className={`text-left p-4 rounded-xl border transition-all cursor-pointer flex items-start gap-3 ${
                    paymentMode === "escrow"
                      ? "bg-[#C85228]/5 border-[#C85228] ring-1 ring-[#C85228]"
                      : "bg-[#FAF9F6] border-[#EAE8E4] hover:border-[#D6D3CD]"
                  }`}
                >
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      paymentMode === "escrow"
                        ? "bg-[#C85228] text-white"
                        : "bg-white border border-[#EAE8E4] text-gray-500"
                    }`}
                  >
                    <Lock className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-gray-900">
                        Milestone Escrow (Anchor Vault)
                      </span>
                    </div>
                    <p className="text-[11px] text-gray-500 mt-1 leading-relaxed">
                      Client locks USDC inside a non-custodial Solana vault and
                      releases payment upon deliverable approval.
                    </p>
                  </div>
                </button>
              </div>
            </div>

            <hr className="border-t border-[#EAE8E4] my-6" />

            {/* Section 3: Line Items */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h2 className="text-sm font-bold text-gray-900">Line items</h2>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Add deliverables, quantities, and rates (
                    {currency === "NGN" ? "₦" : "USDC"}).
                  </p>
                </div>

                <button
                  type="button"
                  onClick={addItem}
                  className="border border-[#EAE8E4] text-gray-700 bg-white hover:bg-[#FAF9F6] px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Item</span>
                </button>
              </div>

              {/* 12-Col Column Headers */}
              <div className="hidden md:grid grid-cols-12 gap-3 px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                <div className="col-span-3">Item / Deliverable</div>
                <div className="col-span-2">Details</div>
                <div className="col-span-1 text-center">Qty</div>
                <div className="col-span-3 text-right">
                  Rate ({currency === "NGN" ? "₦" : "USDC"})
                </div>
                <div className="col-span-2 text-right">Amount</div>
                <div className="col-span-1 text-center" aria-hidden="true" />
              </div>

              <div className="space-y-2.5">
                {items.map((it, idx) => {
                  const rowSubtotal = parseNum(it.qty) * parseNum(it.rate);
                  return (
                    <div
                      key={idx}
                      className="bg-[#FAF9F6] border border-[#EAE8E4] rounded-lg p-3 grid grid-cols-1 md:grid-cols-12 gap-3 items-center text-xs"
                    >
                      <div className="md:col-span-3">
                        <label className="md:hidden block text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-1">
                          Item / Deliverable
                        </label>
                        <input
                          type="text"
                          placeholder="Item description"
                          value={it.description}
                          onChange={(e) =>
                            updateItemText(idx, "description", e.target.value)
                          }
                          className="w-full bg-white border border-[#EAE8E4] rounded-md px-2.5 py-1.5 text-xs text-gray-800 focus:outline-none focus:border-[#C85228]"
                        />
                      </div>

                      <div className="md:col-span-2">
                        <label className="md:hidden block text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-1">
                          Details
                        </label>
                        <input
                          type="text"
                          placeholder="Details"
                          value={it.subtitle}
                          onChange={(e) =>
                            updateItemText(idx, "subtitle", e.target.value)
                          }
                          className="w-full bg-white border border-[#EAE8E4] rounded-md px-2.5 py-1.5 text-xs text-gray-800 focus:outline-none focus:border-[#C85228]"
                        />
                      </div>

                      <div className="md:col-span-1">
                        <label className="md:hidden block text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-1">
                          Qty
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder="1"
                          value={it.qty}
                          onChange={(e) =>
                            updateItemDecimal(idx, "qty", e.target.value)
                          }
                          className="w-full bg-white border border-[#EAE8E4] rounded-md px-2 py-1.5 text-xs text-gray-800 text-center focus:outline-none focus:border-[#C85228] tabular-nums"
                        />
                      </div>

                      <div className="md:col-span-3">
                        <label className="md:hidden block text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-1">
                          Rate ({currency === "NGN" ? "₦" : "USDC"})
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder="0.00"
                          value={it.rate}
                          onChange={(e) =>
                            updateItemDecimal(idx, "rate", e.target.value)
                          }
                          className="w-full bg-white border border-[#EAE8E4] rounded-md px-3 py-1.5 text-xs text-gray-800 text-right focus:outline-none focus:border-[#C85228] tabular-nums"
                        />
                      </div>

                      <div className="md:col-span-2 flex items-center justify-between md:justify-end">
                        <span className="md:hidden text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                          Amount
                        </span>
                        <span className="font-semibold text-gray-900 tabular-nums">
                          {formatInvoiceAmount(rowSubtotal, currency)}
                        </span>
                      </div>

                      <div className="md:col-span-1 flex justify-end md:justify-center">
                        {items.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeItem(idx)}
                            className="text-gray-400 hover:text-red-500 p-1 cursor-pointer"
                            aria-label="Remove line item"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Notes */}
              <div className="mt-4">
                <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  placeholder="Thank you for your business!"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full bg-[#FAF9F6] border border-[#EAE8E4] rounded-lg px-3.5 py-2 text-xs text-gray-800 placeholder-gray-400 focus:outline-none focus:border-[#C85228]"
                />
              </div>

              {/* Total Summary + Live Solana Settlement Equivalent */}
              <div className="mt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-[#EAE8E4]">
                <div className="text-xs text-gray-500 tabular-nums">
                  {currency === "NGN" ? (
                    <span>
                      Settles as{" "}
                      <span className="font-semibold text-gray-900">
                        ≈ {usdcSettlementAmount.toFixed(2)} USDC
                      </span>{" "}
                      on Solana Devnet{" "}
                      <span className="text-gray-400">
                        (1 USDC = ₦{NGN_PER_USDC.toLocaleString()})
                      </span>
                    </span>
                  ) : (
                    <span>
                      Local equivalent:{" "}
                      <span className="font-semibold text-gray-900">
                        ≈ {formatNaira(usdcToNgn(usdcSettlementAmount))}
                      </span>{" "}
                      <span className="text-gray-400">
                        (1 USDC = ₦{NGN_PER_USDC.toLocaleString()})
                      </span>
                    </span>
                  )}
                </div>

                <div className="bg-[#F5F5F4] rounded-lg px-4 py-2.5 flex items-center gap-4 text-xs border border-[#EAE8E4] self-end sm:self-auto">
                  <span className="text-gray-500 font-medium">
                    Total Amount:
                  </span>
                  <span className="text-base font-bold text-[#C85228] tabular-nums">
                    {formatInvoiceAmount(totalAmount, currency)}
                  </span>
                </div>
              </div>
            </div>

            {/* Action buttons */}
            <div className="flex flex-wrap items-center justify-end gap-3 mt-6 pt-4 border-t border-[#EAE8E4]">
              <Link
                href="/invoices"
                className="border border-[#EAE8E4] text-gray-700 bg-white hover:bg-[#FAF9F6] px-4 py-2 rounded-lg text-sm font-medium transition-colors"
              >
                Cancel
              </Link>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleSaveInvoice(false)}
                className="border border-[#EAE8E4] text-gray-800 bg-white hover:bg-[#FAF9F6] px-4 py-2 rounded-lg text-sm font-semibold transition-colors disabled:opacity-50 cursor-pointer"
              >
                Save as Draft
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="bg-[#C85228] hover:bg-[#B0451F] text-white px-5 py-2 rounded-lg text-sm font-semibold transition-colors disabled:opacity-50 flex items-center gap-2 cursor-pointer"
              >
                <Send className="w-4 h-4" />
                <span>
                  {submitting ? "Creating..." : "Create & Share Invoice"}
                </span>
              </button>
            </div>
          </form>
        </div>

        {createdInvoice && (
          <SendInvoiceModal
            isOpen={isShareModalOpen}
            onClose={() => {
              setIsShareModalOpen(false);
              router.push(`/invoices/${createdInvoice.id}`);
            }}
            invoice={createdInvoice}
            workspaceName={workspaceName}
          />
        )}
      </div>
    </AppShell>
  );
}
