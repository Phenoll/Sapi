import os
from sqlalchemy import inspect
from sqlmodel import Session, SQLModel, create_engine, text

_sapi_db_path = os.getenv("SAPI_DB_PATH")
_default_db_url = f"sqlite:///{_sapi_db_path}" if _sapi_db_path else "sqlite:///./sapi.db"
DATABASE_URL = os.getenv("DATABASE_URL", _default_db_url)
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql://", 1)

if DATABASE_URL.startswith("sqlite"):
    # connect_args={"check_same_thread": False} is required for SQLite + FastAPI
    engine = create_engine(
        DATABASE_URL,
        connect_args={"check_same_thread": False},
    )
else:
    engine = create_engine(
        DATABASE_URL,
        pool_pre_ping=True,
    )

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
    """Creates User, Client, and Invoice tables and safely migrates existing schemas."""
    import app.models  # noqa: F401 - ensure all SQLModel tables are registered

    SQLModel.metadata.create_all(engine)
    with engine.connect() as conn:
        inspector = inspect(conn)
        is_postgres = conn.dialect.name == "postgresql"
        for table, columns in _MIGRATIONS.items():
            if not inspector.has_table(table):
                continue
            existing_cols = {col["name"] for col in inspector.get_columns(table)}
            quoted_table = conn.dialect.identifier_preparer.quote(table)
            for col_name, col_def in columns:
                if col_name not in existing_cols:
                    ddl_def = (
                        col_def.replace("FLOAT", "DOUBLE PRECISION")
                        if is_postgres
                        else col_def
                    )
                    conn.execute(
                        text(f"ALTER TABLE {quoted_table} ADD COLUMN {col_name} {ddl_def}")
                    )
        conn.commit()


def get_session():
    """Provides a clean database session for each API request."""
    with Session(engine) as session:
        yield session
