import os
import sqlite3
import tempfile
import uuid
from pathlib import Path

# Use an isolated temporary SQLite DB for tests so backend/sapi.db is never polluted
_TEST_DB_FD, _TEST_DB_PATH = tempfile.mkstemp(prefix="sapi_test_", suffix=".db")
os.close(_TEST_DB_FD)
os.environ["SAPI_DB_PATH"] = _TEST_DB_PATH

from fastapi.testclient import TestClient  # noqa: E402
from sqlmodel import SQLModel, create_engine  # noqa: E402

import app.database as db_module  # noqa: E402
from app import solana_service  # noqa: E402
from app.main import app  # noqa: E402

VALID_WALLET_A = "vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg"
VALID_WALLET_B = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
SAMPLE_PROGRAM_ID = "11111111111111111111111111111111"


def test_health_reports_solana_devnet():
    with TestClient(app) as client:
        res = client.get("/health")
        assert res.status_code == 200
        data = res.json()
        assert data["status"] == "healthy"
        assert data["solana_network"] == "devnet"
        assert data["usdc_mint"] == solana_service.DEVNET_USDC_MINT
        assert data["escrow_program_id"] == "HUF8LNnmUhGffSVi5n32ge5wXQmPGPSSSTb9UHRwc44p"
        assert "rpc_url" in data


def test_solana_address_validation_and_reference_generation():
    ref1 = solana_service.generate_solana_reference()
    ref2 = solana_service.generate_solana_reference()
    assert ref1 != ref2
    assert solana_service.is_valid_solana_address(ref1)
    assert solana_service.is_valid_solana_address(ref2)
    # Legacy Stellar G... address must be rejected
    assert not solana_service.is_valid_solana_address(
        "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"
    )
    assert not solana_service.is_valid_solana_address("not-a-wallet")


def test_create_invoice_defaults_and_computes_usdc_amount():
    with TestClient(app) as client:
        inv_usdc_num = f"INV-USDC-{uuid.uuid4().hex[:6].upper()}"
        res_usdc = client.post(
            "/invoices",
            json={
                "invoice_number": inv_usdc_num,
                "client_name": "Solana Labs Client",
                "sender_name": "Kofi Creative",
                "sender_email": "kofi@studio.dev",
                "freelancer_wallet": VALID_WALLET_A,
                "amount": 15.5,
                "currency": "USDC",
            },
        )
        assert res_usdc.status_code == 200
        usdc_data = res_usdc.json()
        assert usdc_data["currency"] == "USDC"
        assert usdc_data["usdc_amount"] == 15.5
        assert usdc_data["sender_name"] == "Kofi Creative"
        assert usdc_data["freelancer_wallet"] == VALID_WALLET_A
        assert solana_service.is_valid_solana_address(usdc_data["solana_reference"])

        inv_ngn_num = f"INV-NGN-{uuid.uuid4().hex[:6].upper()}"
        res_ngn = client.post(
            "/invoices",
            json={
                "invoice_number": inv_ngn_num,
                "client_name": "Lagos Client",
                "freelancer_wallet": "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
                "amount": 13620.0,
                "currency": "NGN",
            },
        )
        assert res_ngn.status_code == 200
        ngn_data = res_ngn.json()
        assert ngn_data["currency"] == "NGN"
        assert ngn_data["usdc_amount"] == 10.0
        # Legacy Stellar wallet is cleanly stripped rather than stored
        assert ngn_data["freelancer_wallet"] is None
        assert solana_service.is_valid_solana_address(ngn_data["solana_reference"])


def test_verify_solana_direct_signature_and_ata_creation(monkeypatch):
    def fake_rpc_call(method, params, rpc_url=None, timeout=15.0):
        assert method == "getTransaction"
        return {
            "blockTime": 1700000000,
            "meta": {
                "err": None,
                # No preTokenBalances entry (simulates newly created recipient ATA)
                "preTokenBalances": [],
                "postTokenBalances": [
                    {
                        "accountIndex": 2,
                        "mint": solana_service.DEVNET_USDC_MINT,
                        "owner": VALID_WALLET_A,
                        "uiTokenAmount": {"amount": "10000000", "decimals": 6},
                    }
                ],
            },
            "transaction": {"message": {"accountKeys": [VALID_WALLET_A]}},
        }

    monkeypatch.setattr(solana_service, "_rpc_call", fake_rpc_call)

    with TestClient(app) as client:
        inv_num = f"INV-SOL-{uuid.uuid4().hex[:6].upper()}"
        created = client.post(
            "/invoices",
            json={
                "invoice_number": inv_num,
                "client_name": "Dev3pack Judge",
                "freelancer_wallet": VALID_WALLET_A,
                "amount": 10.0,
                "currency": "USDC",
            },
        ).json()

        # Cannot mark Paid via PATCH /status without verified signature
        patch_res = client.patch(f"/invoices/{created['id']}/status?status=Paid")
        assert patch_res.status_code == 400

        verify_res = client.post(
            f"/invoices/{created['id']}/verify-solana",
            json={"tx_signature": "5TestSolanaSignature11111111111111111111111111"},
        )
        assert verify_res.status_code == 200
        body = verify_res.json()
        assert body["verified"] is True
        assert body["amount_received"] == 10.0
        assert body["invoice"]["status"] == "Paid"
        assert (
            body["invoice"]["solana_tx_signature"]
            == "5TestSolanaSignature11111111111111111111111111"
        )
        assert "cluster=devnet" in body["explorer_url"]


def test_verify_solana_qr_reference_lookup_and_rejects_underpayment(monkeypatch):
    def fake_rpc_underpaid(method, params, rpc_url=None, timeout=15.0):
        if method == "getSignaturesForAddress":
            return [
                {"signature": "FailedSig", "err": {"InstructionError": [0, "Custom"]}},
                {"signature": "ValidQrSig999", "err": None},
            ]
        if method == "getTransaction":
            assert params[0] == "ValidQrSig999"
            return {
                "blockTime": 1700000100,
                "meta": {
                    "err": None,
                    "preTokenBalances": [
                        {
                            "accountIndex": 1,
                            "mint": solana_service.DEVNET_USDC_MINT,
                            "owner": VALID_WALLET_A,
                            "uiTokenAmount": {"amount": "5000000", "decimals": 6},
                        }
                    ],
                    "postTokenBalances": [
                        {
                            "accountIndex": 1,
                            "mint": solana_service.DEVNET_USDC_MINT,
                            "owner": VALID_WALLET_A,
                            "uiTokenAmount": {"amount": "7000000", "decimals": 6},
                        }
                    ],
                },
                "transaction": {"message": {"accountKeys": [VALID_WALLET_A]}},
            }
        raise AssertionError(f"Unexpected RPC method {method}")

    monkeypatch.setattr(solana_service, "_rpc_call", fake_rpc_underpaid)

    with TestClient(app) as client:
        inv_num = f"INV-QR-{uuid.uuid4().hex[:6].upper()}"
        created = client.post(
            "/invoices",
            json={
                "invoice_number": inv_num,
                "client_name": "QR Pay Client",
                "freelancer_wallet": VALID_WALLET_A,
                "amount": 5.0,
                "currency": "USDC",
            },
        ).json()

        # Only 2.0 USDC net received -> must NOT mark Paid
        res_fail = client.post(f"/invoices/{created['id']}/verify-solana", json={})
        assert res_fail.status_code == 200
        fail_body = res_fail.json()
        assert fail_body["verified"] is False
        assert fail_body["amount_received"] == 2.0
        assert fail_body["invoice"]["status"] == "Unpaid"


def test_verify_solana_qr_reference_success(monkeypatch):
    def fake_rpc_qr_ok(method, params, rpc_url=None, timeout=15.0):
        if method == "getSignaturesForAddress":
            return [{"signature": "QrSuccessSig123", "err": None}]
        if method == "getTransaction":
            return {
                "blockTime": 1700000200,
                "meta": {
                    "err": None,
                    "preTokenBalances": [
                        {
                            "accountIndex": 1,
                            "mint": solana_service.DEVNET_USDC_MINT,
                            "owner": VALID_WALLET_A,
                            "uiTokenAmount": {"amount": "2000000", "decimals": 6},
                        }
                    ],
                    "postTokenBalances": [
                        {
                            "accountIndex": 1,
                            "mint": solana_service.DEVNET_USDC_MINT,
                            "owner": VALID_WALLET_A,
                            "uiTokenAmount": {"amount": "7000000", "decimals": 6},
                        }
                    ],
                },
            }
        raise AssertionError(f"Unexpected RPC method {method}")

    monkeypatch.setattr(solana_service, "_rpc_call", fake_rpc_qr_ok)

    with TestClient(app) as client:
        inv_num = f"INV-QROK-{uuid.uuid4().hex[:6].upper()}"
        created = client.post(
            "/invoices",
            json={
                "invoice_number": inv_num,
                "client_name": "QR Success Client",
                "freelancer_wallet": VALID_WALLET_A,
                "amount": 5.0,
                "currency": "USDC",
            },
        ).json()

        res = client.post(f"/invoices/{created['id']}/verify-solana", json={})
        assert res.status_code == 200
        data = res.json()
        assert data["verified"] is True
        assert data["signature"] == "QrSuccessSig123"
        assert data["amount_received"] == 5.0
        assert data["invoice"]["status"] == "Paid"


def test_escrow_sync_verifies_program_and_pda(monkeypatch):
    escrow_pda = solana_service.generate_solana_reference()

    def fake_rpc_escrow(method, params, rpc_url=None, timeout=15.0):
        assert method == "getTransaction"
        return {
            "blockTime": 1700000300,
            "meta": {
                "err": None,
                "loadedAddresses": {
                    "writable": [escrow_pda],
                    "readonly": [],
                },
            },
            "transaction": {
                "message": {
                    "accountKeys": [{"pubkey": SAMPLE_PROGRAM_ID, "signer": False, "writable": False}]
                }
            },
        }

    monkeypatch.setattr(solana_service, "_rpc_call", fake_rpc_escrow)

    with TestClient(app) as client:
        inv_num = f"INV-ESC-{uuid.uuid4().hex[:6].upper()}"
        created = client.post(
            "/invoices",
            json={
                "invoice_number": inv_num,
                "client_name": "Escrow Client",
                "freelancer_wallet": VALID_WALLET_A,
                "amount": 25.0,
                "currency": "USDC",
            },
        ).json()

        fund_res = client.post(
            f"/invoices/{created['id']}/escrow-sync",
            json={
                "action": "funded",
                "tx_signature": "EscrowFundSig111",
                "escrow_pda": escrow_pda,
                "program_id": SAMPLE_PROGRAM_ID,
                "client_wallet": VALID_WALLET_B,
            },
        )
        assert fund_res.status_code == 200
        fund_data = fund_res.json()
        assert fund_data["verified"] is True
        assert fund_data["invoice"]["payment_mode"] == "escrow"
        assert fund_data["invoice"]["escrow_status"] == "Funded"
        assert fund_data["invoice"]["status"] == "Escrowed"
        assert fund_data["invoice"]["escrow_fund_tx"] == "EscrowFundSig111"

        summary_res = client.get("/dashboard/summary")
        assert summary_res.status_code == 200
        summary_data = summary_res.json()
        assert summary_data["escrowed_count"] >= 1
        assert summary_data["total_escrowed"] >= 25.0

        rel_res = client.post(
            f"/invoices/{created['id']}/escrow-sync",
            json={
                "action": "released",
                "tx_signature": "EscrowRelSig222",
                "escrow_pda": escrow_pda,
                "program_id": SAMPLE_PROGRAM_ID,
            },
        )
        assert rel_res.status_code == 200
        rel_data = rel_res.json()
        assert rel_data["invoice"]["escrow_status"] == "Released"
        assert rel_data["invoice"]["status"] == "Paid"
        assert rel_data["invoice"]["escrow_release_tx"] == "EscrowRelSig222"


def test_sqlite_legacy_migration_upgrades_cleanly(tmp_path: Path, monkeypatch):
    legacy_db = tmp_path / "legacy_sapi.db"
    conn = sqlite3.connect(legacy_db)
    conn.execute(
        """
        CREATE TABLE client (
            id INTEGER PRIMARY KEY,
            name VARCHAR NOT NULL,
            email VARCHAR NOT NULL,
            status VARCHAR NOT NULL DEFAULT 'Active'
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE invoice (
            id INTEGER PRIMARY KEY,
            invoice_number VARCHAR NOT NULL,
            client_name VARCHAR NOT NULL,
            amount FLOAT NOT NULL,
            currency VARCHAR NOT NULL DEFAULT 'NGN',
            status VARCHAR NOT NULL DEFAULT 'Unpaid',
            line_items_json VARCHAR NOT NULL DEFAULT '[]',
            stellar_memo VARCHAR,
            stellar_tx_hash VARCHAR
        )
        """
    )
    conn.execute(
        "INSERT INTO invoice (invoice_number, client_name, amount, currency, status) VALUES ('INV-0001', 'Old Client', 15000.0, 'NGN', 'Unpaid')"
    )
    conn.commit()
    conn.close()

    legacy_engine = create_engine(f"sqlite:///{legacy_db}", connect_args={"check_same_thread": False})
    monkeypatch.setattr(db_module, "engine", legacy_engine)
    db_module.create_db_and_tables()

    conn = sqlite3.connect(legacy_db)
    cols = {row[1] for row in conn.execute("PRAGMA table_info(invoice)").fetchall()}
    conn.close()
    assert "solana_reference" in cols
    assert "usdc_amount" in cols
    assert "freelancer_wallet" in cols
    assert "escrow_pda" in cols
    assert "sender_name" in cols


def test_email_auth_register_login_and_me():
    with TestClient(app) as client:
        email = f"creator-{uuid.uuid4().hex[:6]}@sapi.studio"
        reg_res = client.post(
            "/auth/register",
            json={
                "email": email,
                "password": "supersecretpassword",
                "full_name": "Adaeze Okonkwo",
            },
        )
        assert reg_res.status_code == 200
        reg_body = reg_res.json()
        assert reg_body["token"]
        assert reg_body["user"]["email"] == email
        assert reg_body["user"]["full_name"] == "Adaeze Okonkwo"
        assert "password_hash" not in reg_body["user"]

        # Duplicate email -> 409
        dup_res = client.post(
            "/auth/register",
            json={
                "email": email.upper(),
                "password": "anotherpassword",
                "full_name": "Duplicate",
            },
        )
        assert dup_res.status_code == 409

        # Wrong password -> 401
        bad_login = client.post(
            "/auth/login",
            json={"email": email, "password": "wrongpassword"},
        )
        assert bad_login.status_code == 401

        # Valid login -> 200
        ok_login = client.post(
            "/auth/login",
            json={"email": email, "password": "supersecretpassword"},
        )
        assert ok_login.status_code == 200
        token = ok_login.json()["token"]

        # /auth/me with Bearer token
        me_res = client.get("/auth/me", headers={"Authorization": f"Bearer {token}"})
        assert me_res.status_code == 200
        assert me_res.json()["user"]["email"] == email

        # /auth/me without token -> 401
        unauth = client.get("/auth/me")
        assert unauth.status_code == 401


def test_solana_wallet_nonce_and_ed25519_signin():
    import base64
    from nacl.signing import SigningKey

    signing_key = SigningKey.generate()
    wallet_address = solana_service.b58encode(bytes(signing_key.verify_key))

    with TestClient(app) as client:
        nonce_res = client.post("/auth/wallet/nonce", json={"wallet_address": wallet_address})
        assert nonce_res.status_code == 200
        nonce_data = nonce_res.json()
        message = nonce_data["message"]
        assert wallet_address in message

        signed = signing_key.sign(message.encode("utf-8"))
        sig_b64 = base64.b64encode(signed.signature).decode("ascii")

        verify_res = client.post(
            "/auth/wallet/verify",
            json={
                "wallet_address": wallet_address,
                "message": message,
                "signature": sig_b64,
            },
        )
        assert verify_res.status_code == 200
        body = verify_res.json()
        assert body["token"]
        assert body["user"]["wallet_address"] == wallet_address
        assert body["user"]["email"] == f"{wallet_address[:8].lower()}@wallet.sapi.app"

        # Replay attack with same nonce/signature must fail with 401
        replay_res = client.post(
            "/auth/wallet/verify",
            json={
                "wallet_address": wallet_address,
                "message": message,
                "signature": sig_b64,
            },
        )
        assert replay_res.status_code == 401

        # /auth/me works with wallet session token
        me_res = client.get("/auth/me", headers={"Authorization": f"Bearer {body['token']}"})
        assert me_res.status_code == 200
        assert me_res.json()["user"]["wallet_address"] == wallet_address
