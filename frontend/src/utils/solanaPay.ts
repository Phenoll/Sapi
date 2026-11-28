import { Connection, PublicKey, Transaction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddress,
} from "@solana/spl-token";
import { encodeURL } from "@solana/pay";
import BigNumber from "bignumber.js";

export const SOLANA_RPC_URL = (
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.devnet.solana.com"
).trim();

export const DEVNET_USDC_MINT_ADDRESS =
  "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

export const DEVNET_USDC_MINT = new PublicKey(DEVNET_USDC_MINT_ADDRESS);
export const USDC_DECIMALS = 6;

export function getExplorerTxUrl(sig: string): string {
  return `https://explorer.solana.com/tx/${encodeURIComponent(sig)}?cluster=devnet`;
}

export function getExplorerAddressUrl(addr: string): string {
  return `https://explorer.solana.com/address/${encodeURIComponent(addr)}?cluster=devnet`;
}

export function isValidSolanaAddress(addr?: string | null): boolean {
  if (!addr || typeof addr !== "string") return false;
  const trimmed = addr.trim();
  if (trimmed.length < 32 || trimmed.length > 44) return false;
  try {
    const pk = new PublicKey(trimmed);
    return pk.toBase58() === trimmed;
  } catch {
    return false;
  }
}

export function sanitizeSolanaWallet(addr?: string | null): string {
  if (!addr || typeof addr !== "string") return "";
  const trimmed = addr.trim();
  return isValidSolanaAddress(trimmed) ? trimmed : "";
}

export interface SolanaPayUrlParams {
  recipient: string | PublicKey;
  amountUsdc: number;
  reference?: string | PublicKey | null;
  label?: string;
  message?: string;
  memo?: string;
}

export function buildSolanaPayUrl({
  recipient,
  amountUsdc,
  reference,
  label,
  message,
  memo,
}: SolanaPayUrlParams): string | null {
  let recipientPk: PublicKey;
  if (recipient instanceof PublicKey) {
    recipientPk = recipient;
  } else if (isValidSolanaAddress(recipient)) {
    recipientPk = new PublicKey(recipient.trim());
  } else {
    return null;
  }

  let referencePk: PublicKey | undefined;
  if (reference instanceof PublicKey) {
    referencePk = reference;
  } else if (typeof reference === "string" && isValidSolanaAddress(reference)) {
    referencePk = new PublicKey(reference.trim());
  }

  const amountVal = Number(amountUsdc || 0);
  if (!Number.isFinite(amountVal) || amountVal <= 0) {
    return null;
  }

  const url = encodeURL({
    recipient: recipientPk,
    amount: new BigNumber(amountVal.toFixed(USDC_DECIMALS)),
    splToken: DEVNET_USDC_MINT,
    reference: referencePk,
    label,
    message,
    memo,
  });

  return url.toString();
}

export interface BuildDirectUsdcTxParams {
  connection: Connection;
  payer: PublicKey;
  recipient: PublicKey;
  amountUsdc: number;
  reference?: PublicKey;
}

export interface BuiltSolanaTransaction {
  transaction: Transaction;
  blockhash: string;
  lastValidBlockHeight: number;
  payerAta: PublicKey;
  recipientAta: PublicKey;
}

export async function buildDirectUsdcPaymentTx({
  connection,
  payer,
  recipient,
  amountUsdc,
  reference,
}: BuildDirectUsdcTxParams): Promise<BuiltSolanaTransaction> {
  const baseUnits = Math.round(Number(amountUsdc) * 10 ** USDC_DECIMALS);
  if (!Number.isFinite(baseUnits) || baseUnits <= 0) {
    throw new Error("Invoice USDC amount must be greater than zero.");
  }

  const payerAta = await getAssociatedTokenAddress(DEVNET_USDC_MINT, payer);
  const recipientAta = await getAssociatedTokenAddress(
    DEVNET_USDC_MINT,
    recipient,
    true
  );

  const tx = new Transaction();

  const recipientAtaInfo = await connection.getAccountInfo(recipientAta);
  if (!recipientAtaInfo) {
    tx.add(
      createAssociatedTokenAccountInstruction(
        payer,
        recipientAta,
        recipient,
        DEVNET_USDC_MINT
      )
    );
  }

  const transferIx = createTransferCheckedInstruction(
    payerAta,
    DEVNET_USDC_MINT,
    recipientAta,
    payer,
    baseUnits,
    USDC_DECIMALS
  );

  if (reference) {
    transferIx.keys.push({
      pubkey: reference,
      isSigner: false,
      isWritable: false,
    });
  }

  tx.add(transferIx);

  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = payer;

  return {
    transaction: tx,
    blockhash,
    lastValidBlockHeight,
    payerAta,
    recipientAta,
  };
}
