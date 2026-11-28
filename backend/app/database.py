import os
from sqlmodel import Session, SQLModel, create_engine, text

sqlite_file_name = os.getenv("SAPI_DB_PATH", "sapi.db")
sqlite_url = f"sqlite:///{sqlite_file_name}"

# connect_args={"check_same_thread": False} is required for SQLite + FastAPI
engine = create_engine(sqlite_url, connect_args={"check_same_thread": False})

_MIGRATIONS: dict[str, list[tuple[str, str]]] = {
    "user": [
        ("email", "VARCHAR"),
        ("password_hash", "VARCHAR"),
        ("full_name", "VARCHAR DEFAULT ''"),
        ("wallet_address", "VARCHAR"),
    ],
    "client": [
        ("owner_email", "VARCHAR DEFAULT 'default@sapi.com'"),
    ],
    "invoice": [
        ("owner_email", "VARCHAR DEFAULT 'default@sapi.com'"),
        ("sender_name", "VARCHAR DEFAULT 'Sapi Studio'"),
        ("sender_email", "VARCHAR"),
        ("freelancer_wallet", "VARCHAR"),
        ("usdc_amount", "FLOAT"),
        ("solana_reference", "VARCHAR"),
        ("solana_tx_signature", "VARCHAR"),
        ("payment_mode", "VARCHAR DEFAULT 'direct'"),
        ("escrow_pda", "VARCHAR"),
        ("escrow_status", "VARCHAR"),
        ("escrow_client_wallet", "VARCHAR"),
        ("escrow_fund_tx", "VARCHAR"),
        ("escrow_release_tx", "VARCHAR"),
    ],
}


def create_db_and_tables():
    """Creates User, Client, and Invoice tables and safely migrates existing SQLite schemas."""
    import app.models  # noqa: F401 - ensure all SQLModel tables are registered

    SQLModel.metadata.create_all(engine)
    with engine.connect() as conn:
        for table, columns in _MIGRATIONS.items():
            existing_rows = conn.execute(text(f"PRAGMA table_info({table})")).fetchall()
            existing_cols = {row[1] for row in existing_rows}
            for col_name, col_def in columns:
                if col_name not in existing_cols:
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {col_name} {col_def}"))
        conn.commit()


def get_session():
    """Provides a clean database session for each API request."""
    with Session(engine) as session:
        yield session
