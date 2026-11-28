from datetime import datetime, timezone
from typing import Optional
from sqlmodel import Field, SQLModel


class User(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    email: Optional[str] = Field(default=None, unique=True, index=True)
    password_hash: Optional[str] = None
    full_name: str = Field(default="")
    wallet_address: Optional[str] = Field(default=None, unique=True, index=True)
    created_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc)
    )


class Client(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(index=True)
    email: str
    phone: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    country: Optional[str] = Field(default="Nigeria")
    status: str = Field(default="Active")  # Active, Inactive
    owner_email: str = Field(default="default@sapi.com", index=True)
    created_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc)
    )


class Invoice(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    invoice_number: str = Field(unique=True, index=True)
    client_id: Optional[int] = Field(default=None, foreign_key="client.id")
    client_name: str
    client_email: Optional[str] = None
    sender_name: Optional[str] = Field(default="Sapi Studio")
    sender_email: Optional[str] = None
    freelancer_wallet: Optional[str] = None
    service_summary: Optional[str] = Field(default="Design Services")
    issue_date: str = Field(default="10 May 2026")
    due_date: Optional[str] = Field(default="24 May 2026")
    amount: float
    usdc_amount: Optional[float] = None
    currency: str = Field(default="USDC")
    status: str = Field(default="Unpaid")  # Paid, Unpaid, Overdue, Draft, Pending
    line_items_json: str = Field(default="[]")
    notes: Optional[str] = None
    solana_reference: Optional[str] = Field(default=None, index=True)
    solana_tx_signature: Optional[str] = None
    payment_mode: str = Field(default="direct")  # "direct" or "escrow"
    escrow_pda: Optional[str] = None
    escrow_status: Optional[str] = None
    escrow_client_wallet: Optional[str] = None
    escrow_fund_tx: Optional[str] = None
    escrow_release_tx: Optional[str] = None
    owner_email: str = Field(default="default@sapi.com", index=True)
    created_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc)
    )
