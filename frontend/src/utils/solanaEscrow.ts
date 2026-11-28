import {
  Connection,
  PublicKey,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { DEVNET_USDC_MINT, USDC_DECIMALS } from "./solanaPay";

export const SAPI_ESCROW_PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_ESCROW_PROGRAM_ID ||
    "HUF8LNnmUhGffSVi5n32ge5wXQmPGPSSSTb9UHRwc44p"
);

const TEXT_ENCODER = new TextEncoder();

/**
 * Computes the 8-byte Anchor instruction discriminator:
 * first 8 bytes of SHA-256("global:" + instructionName).
 */
export async function anchorDiscriminator(name: string): Promise<Uint8Array> {
  const preimage = TEXT_ENCODER.encode(`global:${name}`);
  const digest = await crypto.subtle.digest("SHA-256", preimage);
  return new Uint8Array(digest).slice(0, 8);
}

/**
 * Encodes an unsigned 64-bit integer into an 8-byte little-endian Uint8Array.
 */
export function u64ToLeBytes(val: number | bigint): Uint8Array {
  const bytes = new Uint8Array(8);
  const view = new DataView(bytes.buffer);
  view.setBigUint64(0, BigInt(val), true);
  return bytes;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/**
 * Derives the EscrowAccount PDA and USDC Vault TokenAccount PDA
 * matching seeds in contracts/programs/sapi_escrow/src/lib.rs.
 */
export function deriveEscrowPdas(
  client: PublicKey,
  invoiceId: number
): { escrowPda: PublicKey; vaultPda: PublicKey } {
  const [escrowPda] = PublicKey.findProgramAddressSync(
    [
      TEXT_ENCODER.encode("escrow"),
      client.toBytes(),
      u64ToLeBytes(invoiceId),
    ],
    SAPI_ESCROW_PROGRAM_ID
  );

  const [vaultPda] = PublicKey.findProgramAddressSync(
    [TEXT_ENCODER.encode("vault"), escrowPda.toBytes()],
    SAPI_ESCROW_PROGRAM_ID
  );

  return { escrowPda, vaultPda };
}

export interface OnChainEscrowState {
  client: PublicKey;
  freelancer: PublicKey;
  invoiceId: bigint;
  amount: bigint;
  status: "Funded" | "Released" | "Cancelled";
}

/**
 * Reads and decodes an EscrowAccount PDA directly from Solana Devnet.
 * Layout after 8-byte Anchor account discriminator:
 * - client: Pubkey (32B)
 * - freelancer: Pubkey (32B)
 * - invoice_id: u64 (8B LE)
 * - amount: u64 (8B LE)
 * - status: enum u8 (0 = Funded, 1 = Released, 2 = Cancelled)
 */
export async function fetchOnChainEscrow(
  connection: Connection,
  escrowPda: PublicKey
): Promise<OnChainEscrowState | null> {
  const info = await connection.getAccountInfo(escrowPda, "confirmed");
  if (!info || info.data.length < 89) {
    return null;
  }
  const data = new Uint8Array(info.data);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const client = new PublicKey(data.slice(8, 40));
  const freelancer = new PublicKey(data.slice(40, 72));
  const invoiceId = view.getBigUint64(72, true);
  const amount = view.getBigUint64(80, true);
  const statusByte = data[88];
  const status: OnChainEscrowState["status"] =
    statusByte === 1
      ? "Released"
      : statusByte === 2
      ? "Cancelled"
      : "Funded";

  return { client, freelancer, invoiceId, amount, status };
}

export interface BuildCreateEscrowParams {
  connection: Connection;
  client: PublicKey;
  freelancer: PublicKey;
  invoiceId: number;
  amountUsdc: number;
}

export interface EscrowTxResult {
  transaction: Transaction;
  escrowPda: PublicKey;
  vaultPda: PublicKey;
}

/**
 * Builds an Anchor `create_and_fund_escrow` transaction that locks Devnet USDC
 * into the program-owned vault PDA for the given invoice.
 */
export async function buildCreateAndFundEscrowTx({
  connection,
  client,
  freelancer,
  invoiceId,
  amountUsdc,
}: BuildCreateEscrowParams): Promise<EscrowTxResult> {
  const baseUnits = BigInt(Math.round(amountUsdc * 10 ** USDC_DECIMALS));
  if (baseUnits <= BigInt(0)) {
    throw new Error("Escrow amount must be greater than zero USDC.");
  }

  const clientAta = getAssociatedTokenAddressSync(DEVNET_USDC_MINT, client);
  const { escrowPda, vaultPda } = deriveEscrowPdas(client, invoiceId);
  const discriminator = await anchorDiscriminator("create_and_fund_escrow");

  const data = concatBytes(
    discriminator,
    u64ToLeBytes(invoiceId),
    u64ToLeBytes(baseUnits)
  );

  const instruction = new TransactionInstruction({
    programId: SAPI_ESCROW_PROGRAM_ID,
    keys: [
      { pubkey: client, isSigner: true, isWritable: true },
      { pubkey: freelancer, isSigner: false, isWritable: false },
      { pubkey: DEVNET_USDC_MINT, isSigner: false, isWritable: false },
      { pubkey: clientAta, isSigner: false, isWritable: true },
      { pubkey: escrowPda, isSigner: false, isWritable: true },
      { pubkey: vaultPda, isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
    ],
    data: data as unknown as Buffer,
  });

  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");

  const transaction = new Transaction({
    feePayer: client,
    blockhash,
    lastValidBlockHeight,
  }).add(instruction);

  return { transaction, escrowPda, vaultPda };
}

export interface BuildReleaseEscrowParams {
  connection: Connection;
  client: PublicKey;
  freelancer: PublicKey;
  invoiceId: number;
}

/**
 * Builds an Anchor `release_funds` transaction (client approves milestone and
 * releases vaulted USDC to the freelancer's ATA, creating the ATA if missing).
 */
export async function buildReleaseEscrowTx({
  connection,
  client,
  freelancer,
  invoiceId,
}: BuildReleaseEscrowParams): Promise<EscrowTxResult> {
  const { escrowPda, vaultPda } = deriveEscrowPdas(client, invoiceId);
  const freelancerAta = getAssociatedTokenAddressSync(
    DEVNET_USDC_MINT,
    freelancer
  );

  const transaction = new Transaction();
  const freelancerAtaInfo = await connection.getAccountInfo(
    freelancerAta,
    "confirmed"
  );
  if (!freelancerAtaInfo) {
    transaction.add(
      createAssociatedTokenAccountInstruction(
        client,
        freelancerAta,
        freelancer,
        DEVNET_USDC_MINT
      )
    );
  }

  const discriminator = await anchorDiscriminator("release_funds");
  transaction.add(
    new TransactionInstruction({
      programId: SAPI_ESCROW_PROGRAM_ID,
      keys: [
        { pubkey: client, isSigner: true, isWritable: true },
        { pubkey: escrowPda, isSigner: false, isWritable: true },
        { pubkey: DEVNET_USDC_MINT, isSigner: false, isWritable: false },
        { pubkey: vaultPda, isSigner: false, isWritable: true },
        { pubkey: freelancerAta, isSigner: false, isWritable: true },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data: discriminator as unknown as Buffer,
    })
  );

  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");
  transaction.feePayer = client;
  transaction.recentBlockhash = blockhash;
  transaction.lastValidBlockHeight = lastValidBlockHeight;

  return { transaction, escrowPda, vaultPda };
}

export interface BuildCancelEscrowParams {
  connection: Connection;
  client: PublicKey;
  invoiceId: number;
}

/**
 * Builds an Anchor `cancel_escrow` transaction (refunds vaulted USDC to the client).
 */
export async function buildCancelEscrowTx({
  connection,
  client,
  invoiceId,
}: BuildCancelEscrowParams): Promise<EscrowTxResult> {
  const { escrowPda, vaultPda } = deriveEscrowPdas(client, invoiceId);
  const clientAta = getAssociatedTokenAddressSync(DEVNET_USDC_MINT, client);
  const discriminator = await anchorDiscriminator("cancel_escrow");

  const instruction = new TransactionInstruction({
    programId: SAPI_ESCROW_PROGRAM_ID,
    keys: [
      { pubkey: client, isSigner: true, isWritable: true },
      { pubkey: escrowPda, isSigner: false, isWritable: true },
      { pubkey: DEVNET_USDC_MINT, isSigner: false, isWritable: false },
      { pubkey: vaultPda, isSigner: false, isWritable: true },
      { pubkey: clientAta, isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: discriminator as unknown as Buffer,
  });

  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");

  const transaction = new Transaction({
    feePayer: client,
    blockhash,
    lastValidBlockHeight,
  }).add(instruction);

  return { transaction, escrowPda, vaultPda };
}
