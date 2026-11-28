# Sapi

**Non-custodial Solana USDC invoicing, Solana Pay checkout, and Anchor milestone escrow built for African freelancers and creatives.**

## Live Links & On-Chain Proof

| Resource | Link |
|---|---|
| **Live App (Vercel)** | https://sapi-pw1z-tan.vercel.app/ |
| **Demo Video (2:54)** | https://youtu.be/jIK3WZ432cs |
| **Live Devnet Payment TX** | [View on Solana Explorer](https://explorer.solana.com/tx/XKF6egrwnZ2tHPc4XewnGxGm8i91zyyBKDK695p6tEiReUR9xT1RfyD7h1LZNFEH5GiD1EGzaTK2Jj2dWv3djTW?cluster=devnet) |
| **Anchor Escrow Program (Devnet)** | [`HUF8LNnmUhGffSVi5n32ge5wXQmPGPSSSTb9UHRwc44p`](https://explorer.solana.com/address/HUF8LNnmUhGffSVi5n32ge5wXQmPGPSSSTb9UHRwc44p?cluster=devnet) |
| **Backend API Health (Render)** | https://sapi-solana-api.onrender.com/health |

> **For Judges:** You do not need a Phantom wallet to inspect the dashboard—click **Explore Demo Workspace** on the login screen for instant access.

## The Problem
African freelancers and agencies regularly lose 3–5 business days and steep FX/wire fees when billing global or regional clients—or risk delivering creative and engineering work without payment protection.

## What Sapi Does
- **Zero-Gas Wallet Auth:** Sign in with Phantom via Ed25519 message signing to automatically bind your non-custodial payout wallet (email/password login also supported).
- **NGN-First + USDC Invoicing:** Create clean, shareable client invoices displaying familiar Nigerian Naira (₦) alongside exact Solana USDC settlement amounts.
- **Instant Direct USDC & Solana Pay QR:** Clients pay via browser wallet or scannable Solana Pay QR on Solana Devnet.
- **Real On-Chain RPC Verification:** The FastAPI backend queries Solana Devnet RPC directly to verify recipient, SPL USDC mint, and transfer amount before marking any invoice Paid—zero mocked receipts.
- **Anchor Milestone Escrow (Devnet):** Custom Rust/Anchor escrow program (`HUF8LNnmUhGffSVi5n32ge5wXQmPGPSSSTb9UHRwc44p`) deployed on Devnet for non-custodial PDA milestone locking and release.

## Tech Stack
- **Frontend:** Next.js, TypeScript, Tailwind CSS, `@solana/wallet-adapter`, Solana Pay
- **Backend:** FastAPI, SQLModel, PostgreSQL (Render), PyNaCl (Ed25519 verification), Solana Devnet JSON-RPC
- **Smart Contract:** Rust / Anchor deployed on Solana Devnet

## Run Locally

Backend:

    cd backend && pip install -r requirements.txt
    uvicorn app.main:app --reload

Frontend:

    cd frontend && npm install --legacy-peer-deps
    npm run dev
