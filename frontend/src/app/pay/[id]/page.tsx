"use client";

import React, { Suspense, useCallback, useEffect, useState, use } from "react";
import { toDataURL } from "qrcode";
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddress } from "@solana/spl-token";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { SolanaWalletButton } from "@/components/SolanaProvider";
import { API_BASE } from "@/utils/api";
import {
  formatInvoiceAmount,
  formatUsdc,
  formatZeroAmount,
  toUsdcAmount,
} from "@/utils/format";
import {
  DEVNET_USDC_MINT,
  DEVNET_USDC_MINT_ADDRESS,
  buildDirectUsdcPaymentTx,
  buildSolanaPayUrl,
  getExplorerAddressUrl,
  getExplorerTxUrl,
  isValidSolanaAddress,
} from "@/utils/solanaPay";
import {
  SAPI_ESCROW_PROGRAM_ID,
  buildCancelEscrowTx,
  buildCreateAndFundEscrowTx,
  buildReleaseEscrowTx,
  fetchOnChainEscrow,
} from "@/utils/solanaEscrow";
import {
  AlertCircle,
  Check,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Lock,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Unlock,
  Wallet,
  Zap,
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
        <div className="w-32 h-6 bg-gray-200 rounded" />
        <div className="w-24 h-7 bg-gray-200 rounded-lg" />
      </div>
      <div className="flex justify-between items-start pb-6 border-b border-[#EAE8E4]">
        <div className="space-y-2">
          <div className="w-32 h-5 bg-gray-200 rounded" />
          <div className="w-48 h-3 bg-gray-200 rounded" />
        </div>
        <div className="w-24 h-12 bg-gray-200 rounded" />
      </div>
      <div className="space-y-3">
        <div className="w-full h-8 bg-gray-200 rounded" />
        <div className="w-full h-12 bg-gray-200 rounded" />
        <div className="w-full h-12 bg-gray-200 rounded" />
      </div>
    </div>
  );
}

export default function PublicPaymentPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<InvoiceSkeleton />}>
      <div className="min-h-screen bg-[#FAF9F6] py-10 px-4 flex justify-center text-gray-900 font-sans antialiased">
        <div className="w-full max-w-3xl bg-white border border-[#EAE8E4] rounded-2xl shadow-sm p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <PublicPayContent params={params} />
          </div>

          <p className="text-[11px] text-gray-400 mt-8 text-center leading-relaxed">
            Powered by Sapi · Non-Custodial Settlement on Solana Devnet (USDC)
          </p>
        </div>
      </div>
    </Suspense>
  );
}

function PublicPayContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const resolvedParams = use(params);
  const invoiceId = resolvedParams.id;

  const { connection } = useConnection();
  const { publicKey, connected, sendTransaction } = useWallet();

  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null);
  const [lineItems, setLineItems] = useState<LineItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [paymentTab, setPaymentTab] = useState<"direct" | "escrow">("direct");
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  const [copiedWallet, setCopiedWallet] = useState(false);
  const [copiedRef, setCopiedRef] = useState(false);
  const [copiedPayUrl, setCopiedPayUrl] = useState(false);

  const [isPayingWallet, setIsPayingWallet] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isEscrowBusy, setIsEscrowBusy] = useState(false);
  const [escrowClientWallet, setEscrowClientWallet] = useState<string | null>(
    null
  );
  const [autoPolling, setAutoPolling] = useState(true);
  const [paymentStatusNote, setPaymentStatusNote] = useState<string | null>(
    null
  );
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [verifiedTxSig, setVerifiedTxSig] = useState<string | null>(null);
  const [verifiedAmount, setVerifiedAmount] = useState<number | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    async function fetchInvoice() {
      setLoading(true);
      setLoadError(null);
      try {
        const res = await fetch(`${API_BASE}/invoices/${invoiceId}`, {
          signal: controller.signal,
          cache: "no-store",
        });

        if (!res.ok) {
          setLoadError(`Invoice #${invoiceId} was not found.`);
          return;
        }

        const data: InvoiceDetail = await res.json();
        setInvoice(data);
        if (data.solana_tx_signature) {
          setVerifiedTxSig(data.solana_tx_signature);
        }

        if (
          data.payment_mode === "escrow" ||
          data.escrow_status === "Funded" ||
          data.escrow_status === "Released" ||
          data.status?.toLowerCase() === "escrowed"
        ) {
          setPaymentTab("escrow");
        }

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
      } catch {
        if (!controller.signal.aborted) {
          setLoadError(
            "Unable to reach the Sapi backend API to load this invoice."
          );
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

  useEffect(() => {
    let active = true;
    if (!invoice?.escrow_pda || !isValidSolanaAddress(invoice.escrow_pda)) {
      setEscrowClientWallet(null);
      return;
    }

    fetchOnChainEscrow(connection, new PublicKey(invoice.escrow_pda))
      .then((state) => {
        if (active && state) {
          setEscrowClientWallet(state.client.toBase58());
        }
      })
      .catch(() => {
        if (active) setEscrowClientWallet(null);
      });

    return () => {
      active = false;
    };
  }, [connection, invoice?.escrow_pda]);

  const freelancerWallet = (invoice?.freelancer_wallet || "").trim();
  const hasValidWallet = isValidSolanaAddress(freelancerWallet);
  const usdcAmount = invoice
    ? toUsdcAmount(invoice.amount, invoice.currency, invoice.usdc_amount)
    : 0;

  const solanaPayUrl =
    invoice && hasValidWallet && usdcAmount > 0
      ? buildSolanaPayUrl({
          recipient: freelancerWallet,
          amountUsdc: usdcAmount,
          reference: invoice.solana_reference,
          label: invoice.sender_name || "Sapi Studio",
          message: `Invoice ${invoice.invoice_number}`,
          memo: invoice.invoice_number,
        })
      : null;

  useEffect(() => {
    let active = true;
    if (!solanaPayUrl) {
      setQrDataUrl(null);
      return;
    }

    toDataURL(solanaPayUrl, {
      width: 220,
      margin: 2,
      color: {
        dark: "#141312",
        light: "#FFFFFF",
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(null);
      });

    return () => {
      active = false;
    };
  }, [solanaPayUrl]);

  const verifyOnBackend = useCallback(
    async (txSignature?: string, silent = false) => {
      if (!invoice || !hasValidWallet) return false;
      if (!silent) {
        setIsVerifying(true);
        setPaymentError(null);
      }

      try {
        const res = await fetch(
          `${API_BASE}/invoices/${invoice.id}/verify-solana`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              tx_signature: txSignature || undefined,
              freelancer_wallet: freelancerWallet,
            }),
          }
        );

        const result = await res.json().catch(() => null);
        if (!res.ok) {
          if (!silent) {
            setPaymentError(
              result?.detail || "Solana verification request failed."
            );
          }
          return false;
        }

        if (result?.verified) {
          const confirmedSig =
            result.signature ||
            result.invoice?.solana_tx_signature ||
            txSignature ||
            null;
          setInvoice((prev) =>
            prev
              ? {
                  ...prev,
                  status: "Paid",
                  solana_tx_signature: confirmedSig,
                }
              : prev
          );
          setVerifiedTxSig(confirmedSig);
          if (typeof result.amount_received === "number") {
            setVerifiedAmount(result.amount_received);
          }
          setPaymentStatusNote(null);
          setPaymentError(null);
          return true;
        }

        if (!silent) {
          setPaymentError(
            result?.message ||
              "No confirmed Devnet USDC payment detected for this invoice yet."
          );
        }
        return false;
      } catch {
        if (!silent) {
          setPaymentError(
            "Network error while verifying transaction on Solana Devnet."
          );
        }
        return false;
      } finally {
        if (!silent) {
          setIsVerifying(false);
        }
      }
    },
    [invoice, hasValidWallet, freelancerWallet]
  );

  const isPaid = Boolean(
    invoice &&
      (invoice.status?.toLowerCase() === "paid" ||
        invoice.escrow_status === "Released" ||
        verifiedTxSig)
  );

  const isEscrowed = Boolean(
    !isPaid &&
      invoice &&
      (invoice.status?.toLowerCase() === "escrowed" ||
        invoice.escrow_status === "Funded")
  );

  // Silent background poll every 5s for QR payments while unpaid & not in escrow
  useEffect(() => {
    if (
      !autoPolling ||
      isPaid ||
      isEscrowed ||
      paymentTab !== "direct" ||
      !invoice ||
      !hasValidWallet ||
      !isValidSolanaAddress(invoice.solana_reference)
    ) {
      return;
    }

    const timer = setInterval(() => {
      verifyOnBackend(undefined, true);
    }, 5000);

    return () => clearInterval(timer);
  }, [
    autoPolling,
    isPaid,
    isEscrowed,
    paymentTab,
    invoice,
    hasValidWallet,
    verifyOnBackend,
  ]);

  const checkUsdcBalanceOrFail = async (payerPk: PublicKey): Promise<boolean> => {
    const payerAta = await getAssociatedTokenAddress(DEVNET_USDC_MINT, payerPk);
    const payerAtaInfo = await connection.getAccountInfo(payerAta);
    if (!payerAtaInfo) {
      setPaymentError(
        "Your connected wallet does not hold Devnet USDC yet. Request free Devnet USDC from https://faucet.circle.com/ (Solana Devnet) and try again."
      );
      return false;
    }

    const balResp = await connection.getTokenAccountBalance(payerAta);
    const payerBalance = Number(balResp.value.uiAmount || 0);
    if (payerBalance < usdcAmount) {
      setPaymentError(
        `Insufficient Devnet USDC balance (${payerBalance.toFixed(
          2
        )} USDC available, ${usdcAmount.toFixed(
          2
        )} USDC required). Top up via https://faucet.circle.com/.`
      );
      return false;
    }

    return true;
  };

  const handlePayWithConnectedWallet = async () => {
    if (!invoice || !connected || !publicKey) return;
    if (!hasValidWallet) {
      setPaymentError("This invoice does not have a valid Solana payout wallet.");
      return;
    }

    setIsPayingWallet(true);
    setPaymentError(null);
    setPaymentStatusNote("Checking Devnet USDC balance...");

    try {
      const hasFunds = await checkUsdcBalanceOrFail(publicKey);
      if (!hasFunds) {
        setPaymentStatusNote(null);
        setIsPayingWallet(false);
        return;
      }

      const referencePk = isValidSolanaAddress(invoice.solana_reference)
        ? new PublicKey(invoice.solana_reference!.trim())
        : undefined;

      const { transaction, blockhash, lastValidBlockHeight } =
        await buildDirectUsdcPaymentTx({
          connection,
          payer: publicKey,
          recipient: new PublicKey(freelancerWallet),
          amountUsdc: usdcAmount,
          reference: referencePk,
        });

      setPaymentStatusNote("Approve transaction in your Solana wallet...");
      const signature = await sendTransaction(transaction, connection);

      setPaymentStatusNote("Confirming transaction on Solana Devnet...");
      const confirmation = await connection.confirmTransaction(
        { signature, blockhash, lastValidBlockHeight },
        "confirmed"
      );

      if (confirmation.value.err) {
        throw new Error("On-chain transaction failed during confirmation.");
      }

      setPaymentStatusNote("Verifying USDC transfer via Sapi RPC verifier...");
      await verifyOnBackend(signature, false);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Transaction was cancelled or failed on Solana Devnet.";
      setPaymentError(msg);
      setPaymentStatusNote(null);
    } finally {
      setIsPayingWallet(false);
    }
  };

  const syncEscrowBackend = async (
    action: "funded" | "released" | "cancelled",
    txSignature: string,
    escrowPdaAddress: string
  ) => {
    if (!invoice) return null;
    const res = await fetch(`${API_BASE}/invoices/${invoice.id}/escrow-sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        tx_signature: txSignature,
        escrow_pda: escrowPdaAddress,
      }),
    });

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(
        data?.detail || `Failed to verify escrow ${action} transaction.`
      );
    }
    return data as {
      verified: boolean;
      invoice: InvoiceDetail;
      message?: string;
    };
  };

  const handleFundEscrow = async () => {
    if (!invoice || !connected || !publicKey) return;
    if (!hasValidWallet) {
      setPaymentError("This invoice does not have a valid Solana payout wallet.");
      return;
    }

    setIsEscrowBusy(true);
    setPaymentError(null);
    setPaymentStatusNote("Checking Devnet USDC balance for escrow vault...");

    try {
      const hasFunds = await checkUsdcBalanceOrFail(publicKey);
      if (!hasFunds) {
        setPaymentStatusNote(null);
        setIsEscrowBusy(false);
        return;
      }

      const { transaction, escrowPda } = await buildCreateAndFundEscrowTx({
        connection,
        client: publicKey,
        freelancer: new PublicKey(freelancerWallet),
        invoiceId: invoice.id,
        amountUsdc: usdcAmount,
      });

      setPaymentStatusNote("Approve escrow lock in your Solana wallet...");
      const signature = await sendTransaction(transaction, connection);

      setPaymentStatusNote("Confirming vault lock on Solana Devnet...");
      const confirmation = await connection.confirmTransaction(
        signature,
        "confirmed"
      );
      if (confirmation.value.err) {
        throw new Error("On-chain escrow funding failed during confirmation.");
      }

      setPaymentStatusNote("Syncing escrow PDA state with Sapi...");
      const synced = await syncEscrowBackend(
        "funded",
        signature,
        escrowPda.toBase58()
      );
      if (synced?.invoice) {
        setInvoice(synced.invoice);
      } else {
        setInvoice((prev) =>
          prev
            ? {
                ...prev,
                status: "Escrowed",
                payment_mode: "escrow",
                escrow_pda: escrowPda.toBase58(),
                escrow_status: "Funded",
                escrow_fund_tx: signature,
              }
            : prev
        );
      }
      setEscrowClientWallet(publicKey.toBase58());
      setPaymentStatusNote(null);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Escrow funding was cancelled or failed on Solana Devnet.";
      setPaymentError(msg);
      setPaymentStatusNote(null);
    } finally {
      setIsEscrowBusy(false);
    }
  };

  const handleReleaseEscrow = async () => {
    if (!invoice || !connected || !publicKey) return;
    if (!hasValidWallet) return;

    setIsEscrowBusy(true);
    setPaymentError(null);
    setPaymentStatusNote("Preparing Anchor release transaction...");

    try {
      const { transaction, escrowPda } = await buildReleaseEscrowTx({
        connection,
        client: publicKey,
        freelancer: new PublicKey(freelancerWallet),
        invoiceId: invoice.id,
      });

      setPaymentStatusNote("Approve milestone release in your Solana wallet...");
      const signature = await sendTransaction(transaction, connection);

      setPaymentStatusNote("Confirming release to freelancer on Devnet...");
      const confirmation = await connection.confirmTransaction(
        signature,
        "confirmed"
      );
      if (confirmation.value.err) {
        throw new Error("On-chain escrow release failed during confirmation.");
      }

      setPaymentStatusNote("Finalizing settlement in Sapi...");
      const synced = await syncEscrowBackend(
        "released",
        signature,
        escrowPda.toBase58()
      );
      if (synced?.invoice) {
        setInvoice(synced.invoice);
      } else {
        setInvoice((prev) =>
          prev
            ? {
                ...prev,
                status: "Paid",
                escrow_status: "Released",
                escrow_release_tx: signature,
                solana_tx_signature: signature,
              }
            : prev
        );
      }
      setVerifiedTxSig(signature);
      setPaymentStatusNote(null);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Escrow release failed on Solana Devnet.";
      setPaymentError(msg);
      setPaymentStatusNote(null);
    } finally {
      setIsEscrowBusy(false);
    }
  };

  const handleCancelEscrow = async () => {
    if (!invoice || !connected || !publicKey) return;

    setIsEscrowBusy(true);
    setPaymentError(null);
    setPaymentStatusNote("Preparing escrow cancellation refund...");

    try {
      const { transaction, escrowPda } = await buildCancelEscrowTx({
        connection,
        client: publicKey,
        invoiceId: invoice.id,
      });

      setPaymentStatusNote("Approve escrow refund in your Solana wallet...");
      const signature = await sendTransaction(transaction, connection);

      setPaymentStatusNote("Confirming refund on Solana Devnet...");
      const confirmation = await connection.confirmTransaction(
        signature,
        "confirmed"
      );
      if (confirmation.value.err) {
        throw new Error("On-chain escrow cancellation failed.");
      }

      setPaymentStatusNote("Updating invoice status in Sapi...");
      const synced = await syncEscrowBackend(
        "cancelled",
        signature,
        escrowPda.toBase58()
      );
      if (synced?.invoice) {
        setInvoice(synced.invoice);
      } else {
        setInvoice((prev) =>
          prev
            ? {
                ...prev,
                status: "Unpaid",
                escrow_status: "Cancelled",
              }
            : prev
        );
      }
      setPaymentStatusNote(null);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Escrow cancellation failed on Solana Devnet.";
      setPaymentError(msg);
      setPaymentStatusNote(null);
    } finally {
      setIsEscrowBusy(false);
    }
  };

  const copyToClipboard = (text: string, setter: (val: boolean) => void) => {
    if (typeof window !== "undefined" && navigator?.clipboard) {
      navigator.clipboard.writeText(text);
      setter(true);
      setTimeout(() => setter(false), 2000);
    }
  };

  const renderStatusPill = () => {
    if (isPaid) {
      return (
        <span className="bg-[#EAF7EF] border border-emerald-200 text-[#1E8E4E] text-xs font-semibold px-3 py-1 rounded-full inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#1E8E4E]" />
          Paid
        </span>
      );
    }
    if (isEscrowed) {
      return (
        <span className="bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold px-3 py-1 rounded-full inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-600" />
          Escrowed
        </span>
      );
    }
    const s = invoice?.status?.toLowerCase() || "unpaid";
    if (s === "overdue") {
      return (
        <span className="bg-[#FDECEC] border border-red-200 text-[#DC2626] text-xs font-semibold px-3 py-1 rounded-full inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#DC2626]" />
          Overdue
        </span>
      );
    }
    return (
      <span className="bg-[#FEF4E6] border border-amber-200 text-[#D97706] text-xs font-semibold px-3 py-1 rounded-full inline-flex items-center gap-1.5">
        <span className="w-1.5 h-1.5 rounded-full bg-[#D97706]" />
        Unpaid
      </span>
    );
  };

  if (loading) {
    return <InvoiceSkeleton />;
  }

  if (loadError || !invoice) {
    return (
      <div className="py-16 text-center space-y-3">
        <div className="w-12 h-12 rounded-full bg-red-50 text-red-500 flex items-center justify-center mx-auto">
          <AlertCircle className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-bold text-gray-900">Invoice unavailable</h2>
        <p className="text-xs text-gray-500 max-w-sm mx-auto">{loadError}</p>
      </div>
    );
  }

  const senderName = invoice.sender_name || "Sapi Studio";
  const txToLink =
    invoice.escrow_release_tx ||
    verifiedTxSig ||
    invoice.solana_tx_signature ||
    "";
  const walletMismatchWithEscrow = Boolean(
    isEscrowed &&
      connected &&
      publicKey &&
      escrowClientWallet &&
      publicKey.toBase58() !== escrowClientWallet
  );

  const milestoneStep = isPaid ? 3 : isEscrowed ? 2 : 1;

  return (
    <div>
      {/* Top Action Bar */}
      <div className="flex items-center justify-between pb-6 mb-6 border-b border-[#EAE8E4]">
        <div className="flex items-center gap-3">
          <span className="font-bold text-base text-gray-900 tracking-tight tabular-nums">
            {invoice.invoice_number}
          </span>
          {renderStatusPill()}
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          className="border border-[#EAE8E4] text-gray-700 bg-white hover:bg-[#FAF9F6] px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-gray-500" />
          <span>Download PDF</span>
        </button>
      </div>

      {/* Sender & Invoice Meta Row */}
      <div className="flex justify-between items-start pb-6 mb-6 border-b border-[#EAE8E4] gap-4">
        <div>
          <h2 className="text-base font-bold text-gray-900 tracking-tight">
            {senderName}
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            {invoice.service_summary || "Design & Engineering Services"}
          </p>
          {invoice.sender_email && (
            <p className="text-xs text-gray-400 mt-1">{invoice.sender_email}</p>
          )}
        </div>

        <div className="text-right shrink-0">
          <span className="text-[11px] font-bold text-[#C85228] tracking-wider uppercase">
            INVOICE
          </span>
          <p className="text-sm font-bold text-gray-900 mt-0.5 tabular-nums">
            {invoice.invoice_number}
          </p>
          <p className="text-xs text-gray-400 mt-1 tabular-nums">
            Issued · {invoice.issue_date}
          </p>
          <p className="text-xs text-gray-400 mt-0.5 tabular-nums">
            Due · {invoice.due_date}
          </p>
        </div>
      </div>

      {/* Client & Total Highlight Row */}
      <div className="flex justify-between items-start mb-6 gap-4">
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
              On-chain due: {formatUsdc(usdcAmount)}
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
              ? "Payment settled"
              : isEscrowed
              ? "Funds locked in escrow"
              : `Due · ${invoice.due_date}`}
          </p>
        </div>
      </div>

      {/* Line Items Table */}
      <div className="mb-6">
        <div className="bg-[#F5F5F4] rounded-lg px-4 py-2 text-xs font-medium text-gray-500 grid grid-cols-12 items-center">
          <div className="col-span-6">Description</div>
          <div className="col-span-2 text-center">Qty</div>
          <div className="col-span-2 text-right">Rate</div>
          <div className="col-span-2 text-right">Amount</div>
        </div>

        <div className="divide-y divide-[#EAE8E4]">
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
              <div className="col-span-2 text-center text-gray-700 tabular-nums">
                1
              </div>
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
            <span className="text-gray-700 tabular-nums">
              {formatZeroAmount(invoice.currency)}
            </span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-gray-500">VAT (0%)</span>
            <span className="text-gray-700 tabular-nums">
              {formatZeroAmount(invoice.currency)}
            </span>
          </div>
          <div className="flex justify-between items-center pt-2 border-t border-[#EAE8E4]">
            <span className="text-sm font-bold text-gray-900">Total Due</span>
            <span className="text-base font-bold text-[#C85228] tabular-nums">
              {formatInvoiceAmount(invoice.amount, invoice.currency)}
            </span>
          </div>
        </div>
      </div>

      {/* Solana Devnet USDC Settlement Box */}
      <div className="bg-[#F5F5F4] rounded-xl p-5 border border-[#EAE8E4]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-[#EAE8E4]">
          <div className="flex items-center gap-2">
            <Zap className="w-4 h-4 text-[#C85228]" />
            <span className="text-xs font-bold text-gray-900">
              Settle in USDC (Solana Devnet)
            </span>
          </div>

          <div className="inline-flex bg-white p-0.5 rounded-lg border border-[#EAE8E4] text-[11px]">
            <button
              type="button"
              onClick={() => {
                setPaymentError(null);
                setPaymentTab("direct");
              }}
              className={`px-3 py-1.5 rounded-md font-semibold transition-colors cursor-pointer ${
                paymentTab === "direct"
                  ? "bg-[#C85228]/10 text-[#C85228]"
                  : "text-gray-500 hover:text-gray-800"
              }`}
            >
              Direct USDC
            </button>
            <button
              type="button"
              onClick={() => {
                setPaymentError(null);
                setPaymentTab("escrow");
              }}
              className={`px-3 py-1.5 rounded-md font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                paymentTab === "escrow"
                  ? "bg-[#C85228]/10 text-[#C85228]"
                  : "text-gray-500 hover:text-gray-800"
              }`}
            >
              <Lock className="w-3 h-3" />
              <span>Milestone Escrow</span>
            </button>
          </div>
        </div>

        {/* Calm Compact Settlement Summary Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3.5 text-[11px]">
          <div className="bg-white px-3 py-2.5 rounded-lg border border-[#EAE8E4] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="text-gray-500 block text-[10px] uppercase tracking-wider font-medium">
                Recipient Wallet
              </span>
              <p className="font-mono text-xs text-gray-800 truncate mt-0.5">
                {hasValidWallet
                  ? `${freelancerWallet.slice(0, 6)}...${freelancerWallet.slice(
                      -6
                    )}`
                  : "Not configured"}
              </p>
            </div>
            {hasValidWallet && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    copyToClipboard(freelancerWallet, setCopiedWallet)
                  }
                  className="p-1.5 rounded-md text-gray-500 hover:text-gray-800 hover:bg-[#FAF9F6] transition-colors cursor-pointer"
                  title="Copy freelancer wallet"
                >
                  {copiedWallet ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
                <a
                  href={getExplorerAddressUrl(freelancerWallet)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-1.5 rounded-md text-gray-500 hover:text-[#C85228] hover:bg-[#FAF9F6] transition-colors"
                  title="Inspect wallet on Solana Explorer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}
          </div>

          <div className="bg-white px-3 py-2.5 rounded-lg border border-[#EAE8E4] flex items-center justify-between gap-2">
            <div>
              <span className="text-gray-500 block text-[10px] uppercase tracking-wider font-medium">
                On-Chain Amount
              </span>
              <p className="font-bold text-sm text-[#C85228] mt-0.5 tabular-nums">
                {formatUsdc(usdcAmount)}
              </p>
            </div>
            <span className="text-[10px] font-medium text-gray-500 px-2 py-0.5 rounded-full bg-[#F5F5F4] border border-[#EAE8E4]">
              Solana Devnet
            </span>
          </div>
        </div>

        {/* Paid Banner (shown across both tabs when settled) */}
        {isPaid && (
          <div className="mt-4 p-4 bg-[#EAF7EF] border border-emerald-200 rounded-xl text-xs space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[#1E8E4E] font-bold">
                <Check className="w-4 h-4" />
                <span>
                  {invoice.escrow_status === "Released"
                    ? "Milestone Approved & Escrow Released!"
                    : "Payment Verified On-Chain!"}
                </span>
              </div>
              <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-white/70 text-[#1E8E4E] border border-emerald-200">
                Settled
              </span>
            </div>

            <p className="text-gray-700 text-[11px] leading-relaxed">
              Confirmed{" "}
              <span className="font-semibold tabular-nums">
                {formatUsdc(verifiedAmount ?? usdcAmount)}
              </span>{" "}
              transferred to the freelancer&apos;s Solana Devnet wallet.
            </p>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 text-[11px]">
              {txToLink && (
                <a
                  href={getExplorerTxUrl(txToLink)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-[#C85228] hover:underline inline-flex items-center gap-1"
                >
                  <span>
                    {invoice.escrow_release_tx
                      ? "Release Transaction"
                      : "Settlement Transaction"}
                  </span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              {invoice.escrow_fund_tx && (
                <a
                  href={getExplorerTxUrl(invoice.escrow_fund_tx)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-gray-600 hover:text-[#C85228] hover:underline inline-flex items-center gap-1"
                >
                  <span>Escrow Funding TX</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              {invoice.escrow_pda && isValidSolanaAddress(invoice.escrow_pda) && (
                <a
                  href={getExplorerAddressUrl(invoice.escrow_pda)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-gray-600 hover:text-[#C85228] hover:underline inline-flex items-center gap-1"
                >
                  <span>Escrow PDA</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </div>
        )}

        {/* Active Milestone Escrow Tab */}
        {!isPaid && paymentTab === "escrow" && (
          <div className="mt-4 space-y-4">
            {/* 3-Step Escrow Progress Tracker */}
            <div className="bg-white border border-[#EAE8E4] rounded-xl p-3.5">
              <div className="grid grid-cols-3 gap-2 text-[11px]">
                {[
                  { step: 1, label: "1. Fund Vault" },
                  { step: 2, label: "2. Work Delivered" },
                  { step: 3, label: "3. Release USDC" },
                ].map((item) => {
                  const done = milestoneStep > item.step;
                  const active = milestoneStep === item.step;
                  return (
                    <div
                      key={item.step}
                      className={`px-2.5 py-2 rounded-lg border flex items-center gap-2 ${
                        done
                          ? "bg-[#EAF7EF] border-emerald-200 text-[#1E8E4E] font-semibold"
                          : active
                          ? "bg-[#FEF4E6] border-amber-200 text-[#92400E] font-semibold"
                          : "bg-[#FAF9F6] border-[#EAE8E4] text-gray-500"
                      }`}
                    >
                      <span
                        className={`w-4 h-4 rounded-full text-[10px] font-bold flex items-center justify-center shrink-0 ${
                          done
                            ? "bg-emerald-600 text-white"
                            : active
                            ? "bg-[#C85228] text-white"
                            : "bg-gray-200 text-gray-600"
                        }`}
                      >
                        {done ? <Check className="w-2.5 h-2.5" /> : item.step}
                      </span>
                      <span className="truncate">{item.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {!hasValidWallet ? (
              <div className="p-4 bg-[#FEF4E6] border border-amber-200 rounded-xl text-xs text-[#92400E] flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
                <div>
                  <p className="font-bold">Freelancer payout wallet required</p>
                  <p className="mt-0.5">
                    This invoice has no valid Solana Devnet wallet configured
                    for escrow release.
                  </p>
                </div>
              </div>
            ) : isEscrowed ? (
              /* State: Funded / Locked in Anchor Vault */
              <div className="bg-white border border-[#EAE8E4] rounded-xl p-4 sm:p-5 space-y-4">
                <div className="p-3.5 bg-[#FEF4E6] border border-amber-200 rounded-xl text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#92400E] flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-[#D97706]" />
                      Escrow Funded &amp; Locked
                    </span>
                    <span className="font-mono text-[10px] text-amber-800">
                      Anchor Vault
                    </span>
                  </div>
                  <p className="text-[11px] text-[#92400E] leading-relaxed tabular-nums">
                    <span className="font-semibold">{formatUsdc(usdcAmount)}</span>{" "}
                    is held securely in a non-custodial Solana program vault
                    until you approve the deliverable.
                  </p>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[11px]">
                    {invoice.escrow_pda && (
                      <a
                        href={getExplorerAddressUrl(invoice.escrow_pda)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-[#C85228] hover:underline inline-flex items-center gap-1"
                      >
                        <span>View Escrow PDA</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    {invoice.escrow_fund_tx && (
                      <a
                        href={getExplorerTxUrl(invoice.escrow_fund_tx)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-[#C85228] hover:underline inline-flex items-center gap-1"
                      >
                        <span>Funding TX</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <SolanaWalletButton />
                  {connected && publicKey && (
                    <span className="text-[11px] font-mono text-gray-600 bg-[#FAF9F6] border border-[#EAE8E4] px-2.5 py-1 rounded-md">
                      {publicKey.toBase58().slice(0, 4)}...
                      {publicKey.toBase58().slice(-4)}
                    </span>
                  )}
                </div>

                {walletMismatchWithEscrow && escrowClientWallet && (
                  <div className="p-3 bg-[#FDECEC] border border-red-200 rounded-lg text-[11px] text-[#991B1B]">
                    Connect the funding client wallet (
                    <span className="font-mono">
                      {escrowClientWallet.slice(0, 6)}...
                      {escrowClientWallet.slice(-6)}
                    </span>
                    ) to approve release or cancel this escrow.
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={
                      !connected || isEscrowBusy || walletMismatchWithEscrow
                    }
                    onClick={handleReleaseEscrow}
                    className="bg-[#C85228] hover:bg-[#B0451F] disabled:opacity-50 text-white font-semibold py-2.5 px-4 rounded-lg text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {isEscrowBusy ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>
                          {paymentStatusNote || "Processing on Devnet..."}
                        </span>
                      </>
                    ) : (
                      <>
                        <Unlock className="w-3.5 h-3.5" />
                        <span>Approve Deliverable &amp; Release Funds</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={
                      !connected || isEscrowBusy || walletMismatchWithEscrow
                    }
                    onClick={handleCancelEscrow}
                    className="border border-[#EAE8E4] bg-[#FAF9F6] hover:bg-[#F3F2EE] disabled:opacity-50 text-gray-700 font-semibold py-2.5 px-4 rounded-lg text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-gray-500" />
                    <span>Cancel &amp; Refund Escrow</span>
                  </button>
                </div>
              </div>
            ) : (
              /* State: Unfunded Escrow */
              <div className="bg-white border border-[#EAE8E4] rounded-xl p-4 sm:p-5 space-y-4">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-[#C85228]/10 text-[#C85228] flex items-center justify-center shrink-0">
                    <Lock className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-gray-900">
                      Lock Milestone Funds in Non-Custodial Escrow
                    </h4>
                    <p className="text-[11px] text-gray-500 mt-1 leading-relaxed">
                      Deposit{" "}
                      <span className="font-semibold text-gray-800 tabular-nums">
                        {formatUsdc(usdcAmount)}
                      </span>{" "}
                      into an audited Anchor vault PDA on Solana Devnet. Neither
                      Sapi nor the freelancer can move funds until you sign off
                      on the deliverable—or you can cancel for an immediate
                      refund.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <SolanaWalletButton />
                  {connected && publicKey && (
                    <span className="text-[11px] font-mono text-[#1E8E4E] bg-[#EAF7EF] border border-emerald-200 px-2.5 py-1 rounded-md">
                      {publicKey.toBase58().slice(0, 4)}...
                      {publicKey.toBase58().slice(-4)}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  disabled={!connected || isEscrowBusy}
                  onClick={handleFundEscrow}
                  className="w-full bg-[#C85228] hover:bg-[#B0451F] disabled:opacity-50 text-white font-semibold py-2.5 px-4 rounded-lg text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isEscrowBusy ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>
                        {paymentStatusNote || "Confirming on Solana Devnet..."}
                      </span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-4 h-4" />
                      <span className="tabular-nums">
                        Lock {usdcAmount.toFixed(2)} USDC in Escrow
                      </span>
                    </>
                  )}
                </button>
              </div>
            )}

            {paymentError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs flex items-start gap-2 text-red-700">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
                <p className="font-medium leading-relaxed">{paymentError}</p>
              </div>
            )}
          </div>
        )}

        {/* Active Unpaid Direct Payment View */}
        {!isPaid && !isEscrowed && paymentTab === "direct" && (
          <>
            {!hasValidWallet ? (
              <div className="mt-4 p-4 bg-[#FEF4E6] border border-amber-200 rounded-xl text-xs text-[#92400E] flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
                <div>
                  <p className="font-bold">Freelancer payout wallet required</p>
                  <p className="mt-0.5">
                    This invoice was created without a valid Solana Devnet
                    payout wallet. Ask the sender to connect their Solana wallet
                    in Sapi Settings.
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
                {/* Option A: 1-Click Pay with Browser Wallet */}
                <div className="bg-white border border-[#EAE8E4] rounded-xl p-4 flex flex-col justify-between space-y-4">
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-bold text-gray-900 flex items-center gap-1.5">
                        <Wallet className="w-3.5 h-3.5 text-[#C85228]" />
                        Pay with Browser Wallet
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#C85228]/10 text-[#C85228]">
                        Instant
                      </span>
                    </div>
                    <p className="text-[11px] text-gray-500 leading-relaxed">
                      Connect Phantom, Solflare, or any Solana wallet on Devnet
                      to send{" "}
                      <span className="font-semibold text-gray-800 tabular-nums">
                        {formatUsdc(usdcAmount)}
                      </span>
                      . Recipient token accounts are initialized automatically.
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <SolanaWalletButton />
                      {connected && publicKey && (
                        <span className="text-[10px] font-mono text-[#1E8E4E] bg-[#EAF7EF] border border-emerald-200 px-2 py-1 rounded-md">
                          {publicKey.toBase58().slice(0, 4)}...
                          {publicKey.toBase58().slice(-4)}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={!connected || isPayingWallet || isVerifying}
                      onClick={handlePayWithConnectedWallet}
                      className="w-full bg-[#C85228] hover:bg-[#B0451F] disabled:opacity-50 text-white font-semibold py-2.5 px-4 rounded-lg text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {isPayingWallet || isVerifying ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>
                            {paymentStatusNote || "Verifying on Devnet..."}
                          </span>
                        </>
                      ) : (
                        <>
                          <Zap className="w-4 h-4" />
                          <span className="tabular-nums">
                            Pay {usdcAmount.toFixed(2)} USDC Now
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Option B: Solana Pay QR Code */}
                <div className="bg-white border border-[#EAE8E4] rounded-xl p-4 flex flex-col justify-between space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-gray-900 flex items-center gap-1.5">
                      <QrCode className="w-3.5 h-3.5 text-[#C85228]" />
                      Solana Pay QR
                    </span>
                    <button
                      type="button"
                      onClick={() => setAutoPolling((p) => !p)}
                      className="text-[10px] font-medium text-gray-500 hover:text-gray-800 cursor-pointer"
                    >
                      Auto-check: {autoPolling ? "On (5s)" : "Paused"}
                    </button>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="w-28 h-28 rounded-lg border border-[#EAE8E4] bg-white p-1.5 flex items-center justify-center shrink-0">
                      {qrDataUrl ? (
                        <img
                          src={qrDataUrl}
                          alt="Solana Pay QR Code"
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <Loader2 className="w-5 h-5 text-gray-400 animate-spin" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-2">
                      <p className="text-[11px] text-gray-500 leading-relaxed">
                        Scan with Phantom Mobile or any Solana Pay wallet on
                        Devnet.
                      </p>
                      {solanaPayUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            copyToClipboard(solanaPayUrl, setCopiedPayUrl)
                          }
                          className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#C85228] hover:underline cursor-pointer"
                        >
                          {copiedPayUrl ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-600" />
                              <span className="text-emerald-700">
                                Solana Pay URL copied!
                              </span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Copy Solana Pay Link</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isVerifying || isPayingWallet}
                    onClick={() => verifyOnBackend(undefined, false)}
                    className="w-full border border-[#EAE8E4] bg-[#FAF9F6] hover:bg-[#F3F2EE] disabled:opacity-60 text-gray-800 font-semibold py-2.5 px-4 rounded-lg text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {isVerifying ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Checking Solana Devnet RPC...</span>
                      </>
                    ) : (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 text-[#C85228]" />
                        <span>Verify On-Chain Payment</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {paymentError && (
              <div className="mt-3 p-3 bg-red-50 border border-red-200 rounded-lg text-xs flex items-start gap-2 text-red-700">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
                <p className="font-medium leading-relaxed">{paymentError}</p>
              </div>
            )}
          </>
        )}

        {/* If escrowed and user clicked Direct tab, show helpful redirect */}
        {!isPaid && isEscrowed && paymentTab === "direct" && (
          <div className="mt-4 p-4 bg-white border border-[#EAE8E4] rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div>
              <p className="font-bold text-gray-900">
                Escrow vault is already funded for this invoice
              </p>
              <p className="text-[11px] text-gray-500 mt-0.5">
                Approve deliverable release or cancel the vault inside Milestone
                Escrow.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPaymentTab("escrow")}
              className="px-3.5 py-2 rounded-lg bg-[#C85228] hover:bg-[#B0451F] text-white font-semibold text-xs shrink-0 cursor-pointer"
            >
              Open Milestone Escrow
            </button>
          </div>
        )}

        {/* Collapsible On-Chain Verification Details */}
        <details className="mt-4 pt-3 border-t border-[#EAE8E4] group">
          <summary className="list-none flex items-center justify-between gap-2 text-xs text-gray-500 hover:text-gray-800 cursor-pointer select-none">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#C85228]" />
              <span>On-Chain Verification Details</span>
            </span>
            <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" />
          </summary>

          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
            <div className="bg-white px-3 py-2 rounded-lg border border-[#EAE8E4]">
              <div className="flex items-center justify-between text-gray-500 mb-0.5">
                <span>Solana Pay Reference</span>
                {invoice.solana_reference && (
                  <button
                    type="button"
                    onClick={() =>
                      copyToClipboard(
                        invoice.solana_reference || "",
                        setCopiedRef
                      )
                    }
                    className="text-gray-500 hover:text-gray-800 cursor-pointer"
                    title="Copy reference"
                  >
                    {copiedRef ? (
                      <Check className="w-3 h-3 text-emerald-600" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </button>
                )}
              </div>
              <p className="font-mono text-[10px] text-gray-700 break-all">
                {invoice.solana_reference || "Pending"}
              </p>
            </div>

            <div className="bg-white px-3 py-2 rounded-lg border border-[#EAE8E4]">
              <span className="text-gray-500 block mb-0.5">
                Devnet USDC Mint &amp; Escrow Program
              </span>
              <p className="font-mono text-[10px] text-gray-700 break-all">
                Mint: {DEVNET_USDC_MINT_ADDRESS}
              </p>
              <p className="font-mono text-[10px] text-gray-500 break-all mt-0.5">
                Escrow: {SAPI_ESCROW_PROGRAM_ID.toBase58()}
              </p>
            </div>
          </div>
        </details>
      </div>
    </div>
  );
}
