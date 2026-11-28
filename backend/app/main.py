import os
import re
from contextlib import asynccontextmanager
from typing import List, Literal, Optional
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlmodel import Session, select

from app.auth_service import (
    create_session_token,
    hash_password,
    issue_wallet_nonce,
    verify_password,
    verify_session_token,
    verify_wallet_signature,
)
from app.database import create_db_and_tables, get_session
from app.models import Client, Invoice, User
from app.solana_service import (
    DEVNET_USDC_MINT,
    generate_solana_reference,
    get_explorer_tx_url,
    get_solana_rpc_url,
    is_valid_solana_address,
    verify_escrow_transaction,
    verify_usdc_invoice_payment,
)

NGN_PER_USDC = 1362.0
ESCROW_PROGRAM_ID = os.getenv(
    "SAPI_ESCROW_PROGRAM_ID",
    "HUF8LNnmUhGffSVi5n32ge5wXQmPGPSSSTb9UHRwc44p",
)


def compute_usdc_amount(amount: float, currency: Optional[str]) -> float:
    """Computes the canonical USDC settlement amount from invoice amount and currency."""
    curr = (currency or "USDC").upper().strip()
    val = float(amount or 0.0)
    if curr == "NGN":
        return round(val / NGN_PER_USDC, 2)
    return round(val, 6)


def _normalize_invoice_defaults(invoice: Invoice) -> bool:
    """Backfills missing Solana Pay reference and USDC amount on an Invoice row."""
    changed = False
    if not invoice.sender_name:
        invoice.sender_name = "Sapi Studio"
        changed = True
    if not invoice.currency:
        invoice.currency = "USDC"
        changed = True
    if not invoice.solana_reference:
        invoice.solana_reference = generate_solana_reference()
        changed = True
    if invoice.usdc_amount is None:
        invoice.usdc_amount = compute_usdc_amount(invoice.amount, invoice.currency)
        changed = True
    if invoice.payment_mode not in ("direct", "escrow"):
        invoice.payment_mode = "direct"
        changed = True
    return changed


class VerifySolanaRequest(BaseModel):
    tx_signature: Optional[str] = None
    freelancer_wallet: Optional[str] = None


class EscrowSyncRequest(BaseModel):
    action: Literal["funded", "released", "cancelled"]
    tx_signature: str
    escrow_pda: str
    program_id: str
    client_wallet: Optional[str] = None


class RegisterRequest(BaseModel):
    email: str
    password: str
    full_name: Optional[str] = ""


class LoginRequest(BaseModel):
    email: str
    password: str


class WalletNonceRequest(BaseModel):
    wallet_address: str


class WalletVerifyRequest(BaseModel):
    wallet_address: str
    message: str
    signature: str


_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _serialize_user(user: User) -> dict:
    return {
        "id": user.id,
        "email": user.email,
        "full_name": user.full_name,
        "wallet_address": user.wallet_address,
        "created_at": user.created_at,
    }


@asynccontextmanager
async def lifespan(app: FastAPI):
    create_db_and_tables()
    yield


app = FastAPI(
    title="Sapi API",
    description="Open-source invoicing, client tracking, and Solana Devnet USDC settlement API for global freelancers.",
    version="0.3.0",
    lifespan=lifespan,
)

_allowed_origins = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
]
_frontend_url = os.getenv("FRONTEND_URL")
if _frontend_url:
    _allowed_origins.append(_frontend_url.rstrip("/"))

app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins,
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health_check():
    return {
        "status": "healthy",
        "service": "sapi-backend",
        "solana_network": "devnet",
        "usdc_mint": DEVNET_USDC_MINT,
        "rpc_url": get_solana_rpc_url(),
        "escrow_program_id": ESCROW_PROGRAM_ID,
    }


# --- AUTH ENDPOINTS ---
@app.post("/auth/register")
def register_user(
    payload: RegisterRequest,
    session: Session = Depends(get_session),
):
    email = payload.email.strip().lower()
    if not _EMAIL_RE.match(email):
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    if len(payload.password or "") < 6:
        raise HTTPException(
            status_code=400,
            detail="Password must be at least 6 characters.",
        )

    existing = session.exec(select(User).where(User.email == email)).first()
    if existing:
        raise HTTPException(
            status_code=409,
            detail="An account with this email already exists. Please sign in instead.",
        )

    user = User(
        email=email,
        password_hash=hash_password(payload.password),
        full_name=(payload.full_name or "").strip(),
    )
    session.add(user)
    session.commit()
    session.refresh(user)

    token = create_session_token(user.id, user.email, user.wallet_address)
    return {"token": token, "user": _serialize_user(user)}


@app.post("/auth/login")
def login_user(
    payload: LoginRequest,
    session: Session = Depends(get_session),
):
    email = payload.email.strip().lower()
    user = session.exec(select(User).where(User.email == email)).first()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    token = create_session_token(user.id, user.email, user.wallet_address)
    return {"token": token, "user": _serialize_user(user)}


@app.post("/auth/wallet/nonce")
def get_wallet_nonce(payload: WalletNonceRequest):
    wallet = payload.wallet_address.strip()
    if not is_valid_solana_address(wallet):
        raise HTTPException(status_code=400, detail="Invalid Solana wallet address.")
    return issue_wallet_nonce(wallet)


@app.post("/auth/wallet/verify")
def verify_wallet_login(
    payload: WalletVerifyRequest,
    session: Session = Depends(get_session),
):
    wallet = payload.wallet_address.strip()
    if not is_valid_solana_address(wallet):
        raise HTTPException(status_code=400, detail="Invalid Solana wallet address.")

    if not verify_wallet_signature(wallet, payload.message, payload.signature):
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired Solana wallet signature.",
        )

    user = session.exec(select(User).where(User.wallet_address == wallet)).first()
    if not user:
        synthetic_email = f"{wallet[:8].lower()}@wallet.sapi.app"
        collision = session.exec(select(User).where(User.email == synthetic_email)).first()
        if collision:
            synthetic_email = f"{wallet[:12].lower()}@wallet.sapi.app"
        user = User(
            email=synthetic_email,
            full_name=f"Solana {wallet[:4]}...{wallet[-4:]}",
            wallet_address=wallet,
        )
        session.add(user)
        session.commit()
        session.refresh(user)
    elif not user.email:
        user.email = f"{wallet[:8].lower()}@wallet.sapi.app"
        session.add(user)
        session.commit()
        session.refresh(user)

    token = create_session_token(user.id, user.email, user.wallet_address)
    return {"token": token, "user": _serialize_user(user)}


@app.get("/auth/me")
def get_current_user(
    authorization: Optional[str] = Header(default=None),
    session: Session = Depends(get_session),
):
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Missing authentication token.")
    token = authorization.split(" ", 1)[1].strip()
    claims = verify_session_token(token)
    if not claims:
        raise HTTPException(status_code=401, detail="Invalid or expired session token.")

    user = session.get(User, int(claims["sub"]))
    if not user:
        raise HTTPException(status_code=401, detail="User account no longer exists.")
    return {"user": _serialize_user(user)}


# --- CLIENT ENDPOINTS ---
@app.post("/clients", response_model=Client)
def create_client(
    client: Client,
    owner_email: Optional[str] = None,
    session: Session = Depends(get_session),
):
    if owner_email and (not client.owner_email or client.owner_email == "default@sapi.com"):
        client.owner_email = owner_email
    if not client.owner_email:
        client.owner_email = "default@sapi.com"

    session.add(client)
    session.commit()
    session.refresh(client)
    return client


@app.get("/clients")
def list_clients_with_stats(
    owner_email: Optional[str] = None,
    session: Session = Depends(get_session),
):
    """Returns all clients along with their computed Total Billed, Outstanding, and Invoice count."""
    client_query = select(Client)
    invoice_query = select(Invoice)
    if owner_email:
        client_query = client_query.where(Client.owner_email == owner_email)
        invoice_query = invoice_query.where(Invoice.owner_email == owner_email)

    clients = session.exec(client_query).all()
    invoices = session.exec(invoice_query).all()

    enriched_clients = []
    for c in clients:
        c_invoices = [
            inv for inv in invoices
            if inv.client_id == c.id or inv.client_name.lower() == c.name.lower()
        ]
        total_billed = sum(inv.amount for inv in c_invoices)
        total_billed_usdc = round(
            sum(
                inv.usdc_amount if inv.usdc_amount is not None else compute_usdc_amount(inv.amount, inv.currency)
                for inv in c_invoices
            ),
            2,
        )
        outstanding = sum(
            inv.amount for inv in c_invoices if inv.status in ["Unpaid", "Overdue", "Pending"]
        )
        outstanding_usdc = round(
            sum(
                inv.usdc_amount if inv.usdc_amount is not None else compute_usdc_amount(inv.amount, inv.currency)
                for inv in c_invoices
                if inv.status in ["Unpaid", "Overdue", "Pending"]
            ),
            2,
        )
        last_invoice = c_invoices[-1].due_date if c_invoices else "No invoices yet"

        enriched_clients.append({
            **c.model_dump(),
            "invoices_count": len(c_invoices),
            "total_billed": total_billed,
            "total_billed_usdc": total_billed_usdc,
            "outstanding": outstanding,
            "outstanding_usdc": outstanding_usdc,
            "last_invoice": last_invoice,
        })
    return enriched_clients


# --- INVOICE ENDPOINTS ---
@app.post("/invoices", response_model=Invoice)
def create_invoice(
    invoice: Invoice,
    owner_email: Optional[str] = None,
    session: Session = Depends(get_session),
):
    if owner_email and (not invoice.owner_email or invoice.owner_email == "default@sapi.com"):
        invoice.owner_email = owner_email
    if not invoice.owner_email:
        invoice.owner_email = "default@sapi.com"

    if not invoice.due_date:
        invoice.due_date = "24 May 2026"

    if invoice.freelancer_wallet is not None:
        cleaned_wallet = invoice.freelancer_wallet.strip()
        invoice.freelancer_wallet = cleaned_wallet if is_valid_solana_address(cleaned_wallet) else None

    _normalize_invoice_defaults(invoice)
    invoice.usdc_amount = compute_usdc_amount(invoice.amount, invoice.currency)

    session.add(invoice)
    session.commit()
    session.refresh(invoice)
    return invoice


@app.get("/invoices", response_model=List[Invoice])
def list_invoices(
    owner_email: Optional[str] = None,
    session: Session = Depends(get_session),
):
    query = select(Invoice)
    if owner_email:
        query = query.where(Invoice.owner_email == owner_email)
    invoices = session.exec(query.order_by(Invoice.id.desc())).all()
    dirty = False
    for inv in invoices:
        if _normalize_invoice_defaults(inv):
            session.add(inv)
            dirty = True
    if dirty:
        session.commit()
        for inv in invoices:
            session.refresh(inv)
    return invoices


@app.get("/invoices/{invoice_id}", response_model=Invoice)
def get_single_invoice(invoice_id: int, session: Session = Depends(get_session)):
    invoice = session.get(Invoice, invoice_id)
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")
    if _normalize_invoice_defaults(invoice):
        session.add(invoice)
        session.commit()
        session.refresh(invoice)
    return invoice


@app.patch("/invoices/{invoice_id}/status", response_model=Invoice)
def update_invoice_status(invoice_id: int, status: str, session: Session = Depends(get_session)):
    invoice = session.get(Invoice, invoice_id)
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")
    if status.strip().lower() == "paid" and not invoice.solana_tx_signature:
        raise HTTPException(
            status_code=400,
            detail="Invoices can only be marked Paid after Solana Devnet verification.",
        )
    invoice.status = status
    session.add(invoice)
    session.commit()
    session.refresh(invoice)
    return invoice


@app.post("/invoices/{invoice_id}/verify-solana")
def verify_solana_payment(
    invoice_id: int,
    payload: VerifySolanaRequest,
    session: Session = Depends(get_session),
):
    """Verifies a Devnet USDC payment via Solana RPC before marking the invoice Paid."""
    invoice = session.get(Invoice, invoice_id)
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")

    if _normalize_invoice_defaults(invoice):
        session.add(invoice)
        session.commit()
        session.refresh(invoice)

    target_wallet = (invoice.freelancer_wallet or payload.freelancer_wallet or "").strip()
    if not is_valid_solana_address(target_wallet):
        raise HTTPException(
            status_code=400,
            detail="A valid freelancer Solana wallet address is required to verify payment.",
        )

    expected_usdc = (
        invoice.usdc_amount
        if invoice.usdc_amount is not None
        else compute_usdc_amount(invoice.amount, invoice.currency)
    )

    if (
        invoice.status.lower() == "paid"
        and invoice.solana_tx_signature
        and (not payload.tx_signature or payload.tx_signature.strip() == invoice.solana_tx_signature)
    ):
        return {
            "verified": True,
            "signature": invoice.solana_tx_signature,
            "amount_received": expected_usdc,
            "explorer_url": get_explorer_tx_url(invoice.solana_tx_signature),
            "block_time": None,
            "message": "Invoice is already verified and Paid on Solana Devnet.",
            "invoice": invoice,
        }

    verification = verify_usdc_invoice_payment(
        freelancer_wallet=target_wallet,
        expected_usdc_amount=expected_usdc,
        tx_signature=payload.tx_signature,
        solana_reference=invoice.solana_reference,
    )

    if verification.get("verified"):
        invoice.status = "Paid"
        invoice.solana_tx_signature = verification.get("signature")
        if not invoice.freelancer_wallet:
            invoice.freelancer_wallet = target_wallet
        session.add(invoice)
        session.commit()
        session.refresh(invoice)

    return {
        **verification,
        "invoice": invoice,
    }


@app.post("/invoices/{invoice_id}/escrow-sync")
def sync_escrow_state(
    invoice_id: int,
    payload: EscrowSyncRequest,
    session: Session = Depends(get_session),
):
    """Verifies an Anchor escrow transaction on Solana Devnet and updates invoice escrow state."""
    invoice = session.get(Invoice, invoice_id)
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")

    verification = verify_escrow_transaction(
        tx_signature=payload.tx_signature,
        escrow_pda=payload.escrow_pda,
        program_id=payload.program_id,
    )
    if not verification.get("verified"):
        raise HTTPException(
            status_code=400,
            detail=verification.get("message") or "Failed to verify escrow transaction on Solana Devnet.",
        )

    invoice.payment_mode = "escrow"
    invoice.escrow_pda = payload.escrow_pda.strip()
    if payload.client_wallet and is_valid_solana_address(payload.client_wallet.strip()):
        invoice.escrow_client_wallet = payload.client_wallet.strip()

    if payload.action == "funded":
        invoice.escrow_fund_tx = payload.tx_signature.strip()
        invoice.escrow_status = "Funded"
        if invoice.status.lower() != "paid":
            invoice.status = "Escrowed"
    elif payload.action == "released":
        invoice.escrow_release_tx = payload.tx_signature.strip()
        invoice.solana_tx_signature = payload.tx_signature.strip()
        invoice.escrow_status = "Released"
        invoice.status = "Paid"
    elif payload.action == "cancelled":
        invoice.escrow_status = "Cancelled"
        if invoice.status.lower() != "paid":
            invoice.status = "Unpaid"

    session.add(invoice)
    session.commit()
    session.refresh(invoice)

    return {
        **verification,
        "invoice": invoice,
    }


# --- DASHBOARD SUMMARY ENDPOINT ---
@app.get("/dashboard/summary")
def get_dashboard_summary(
    owner_email: Optional[str] = None,
    session: Session = Depends(get_session),
):
    invoice_query = select(Invoice)
    client_query = select(Client)
    if owner_email:
        invoice_query = invoice_query.where(Invoice.owner_email == owner_email)
        client_query = client_query.where(Client.owner_email == owner_email)

    invoices = session.exec(invoice_query).all()
    clients = session.exec(client_query).all()

    def inv_usdc(inv: Invoice) -> float:
        return inv.usdc_amount if inv.usdc_amount is not None else compute_usdc_amount(inv.amount, inv.currency)

    total_paid = sum(inv.amount for inv in invoices if inv.status.lower() == "paid")
    total_outstanding = sum(inv.amount for inv in invoices if inv.status.lower() in ["unpaid", "pending", "overdue"])
    total_overdue = sum(inv.amount for inv in invoices if inv.status.lower() == "overdue")

    total_paid_usdc = round(sum(inv_usdc(inv) for inv in invoices if inv.status.lower() == "paid"), 2)
    total_outstanding_usdc = round(
        sum(inv_usdc(inv) for inv in invoices if inv.status.lower() in ["unpaid", "pending", "overdue"]),
        2,
    )
    total_overdue_usdc = round(sum(inv_usdc(inv) for inv in invoices if inv.status.lower() == "overdue"), 2)
    total_escrowed = round(sum(inv_usdc(inv) for inv in invoices if inv.status.lower() == "escrowed"), 2)

    draft_count = sum(1 for inv in invoices if inv.status.lower() == "draft")
    pending_count = sum(1 for inv in invoices if inv.status.lower() in ["unpaid", "pending"])
    overdue_count = sum(1 for inv in invoices if inv.status.lower() == "overdue")
    escrowed_count = sum(1 for inv in invoices if inv.status.lower() == "escrowed")

    return {
        "total_invoices": len(invoices),
        "total_clients": len(clients),
        "active_clients": sum(1 for c in clients if c.status.lower() == "active"),
        "total_paid": total_paid,
        "total_outstanding": total_outstanding,
        "total_overdue": total_overdue,
        "total_paid_usdc": total_paid_usdc,
        "total_outstanding_usdc": total_outstanding_usdc,
        "total_overdue_usdc": total_overdue_usdc,
        "total_escrowed": total_escrowed,
        "draft_count": draft_count,
        "pending_count": pending_count,
        "overdue_count": overdue_count,
        "escrowed_count": escrowed_count,
    }
