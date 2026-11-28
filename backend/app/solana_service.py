import os
import time
from typing import Any, Optional

import httpx
from nacl.signing import SigningKey

DEVNET_USDC_MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU"
DEFAULT_SOLANA_RPC_URL = "https://api.devnet.solana.com"
USDC_DECIMALS = 6
AMOUNT_TOLERANCE = 0.0001

_B58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
_B58_INDEX = {ch: idx for idx, ch in enumerate(_B58_ALPHABET)}


def get_solana_rpc_url() -> str:
    """Returns the configured Solana RPC URL, defaulting to Solana Devnet."""
    return (os.getenv("SOLANA_RPC_URL") or DEFAULT_SOLANA_RPC_URL).strip()


def get_explorer_tx_url(signature: str) -> str:
    """Builds a Solana Explorer Devnet transaction URL."""
    return f"https://explorer.solana.com/tx/{signature}?cluster=devnet"


def b58encode(data: bytes) -> str:
    """Encodes raw bytes into a Bitcoin/Solana Base58 string."""
    num = int.from_bytes(data, "big")
    chars: list[str] = []
    while num > 0:
        num, rem = divmod(num, 58)
        chars.append(_B58_ALPHABET[rem])
    leading_zeros = len(data) - len(data.lstrip(b"\x00"))
    return ("1" * leading_zeros) + "".join(reversed(chars))


def b58decode(value: str) -> bytes:
    """Decodes a Base58 string into raw bytes, raising ValueError on invalid characters."""
    if not value or not isinstance(value, str):
        raise ValueError("Empty Base58 value")
    num = 0
    for ch in value:
        idx = _B58_INDEX.get(ch)
        if idx is None:
            raise ValueError(f"Invalid Base58 character: {ch!r}")
        num = num * 58 + idx

    raw = num.to_bytes((num.bit_length() + 7) // 8, "big") if num > 0 else b""
    leading_zeros = len(value) - len(value.lstrip("1"))
    return (b"\x00" * leading_zeros) + raw


def is_valid_solana_address(address: Optional[str]) -> bool:
    """Validates that an address is a Base58-encoded 32-byte Solana public key."""
    if not address or not isinstance(address, str):
        return False
    cleaned = address.strip()
    if not (32 <= len(cleaned) <= 44):
        return False
    try:
        decoded = b58decode(cleaned)
        return len(decoded) == 32
    except ValueError:
        return False


def generate_solana_reference() -> str:
    """Generates a unique Ed25519 public key (Base58) for Solana Pay reference tracking."""
    signing_key = SigningKey.generate()
    return b58encode(bytes(signing_key.verify_key))


def _rpc_call(
    method: str,
    params: list[Any],
    rpc_url: Optional[str] = None,
    timeout: float = 15.0,
) -> Any:
    """Executes a synchronous JSON-RPC call against Solana RPC."""
    url = rpc_url or get_solana_rpc_url()
    payload = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": method,
        "params": params,
    }
    with httpx.Client(timeout=timeout) as client:
        response = client.post(url, json=payload)
        response.raise_for_status()
        body = response.json()

    if isinstance(body, dict) and body.get("error"):
        err = body["error"]
        msg = err.get("message") if isinstance(err, dict) else str(err)
        raise RuntimeError(f"Solana RPC error ({method}): {msg}")

    return body.get("result") if isinstance(body, dict) else None


def _get_transaction_with_retries(
    tx_signature: str,
    rpc_url: Optional[str] = None,
    max_retries: int = 5,
    retry_delay: float = 1.5,
) -> Optional[dict[str, Any]]:
    """Fetches a confirmed jsonParsed transaction with retries for Devnet RPC indexing lag."""
    params = [
        tx_signature,
        {
            "encoding": "jsonParsed",
            "commitment": "confirmed",
            "maxSupportedTransactionVersion": 0,
        },
    ]
    last_error: Optional[Exception] = None
    attempts = max(1, max_retries)
    for attempt in range(attempts):
        try:
            result = _rpc_call("getTransaction", params, rpc_url=rpc_url)
            if result is not None:
                return result
        except Exception as exc:
            last_error = exc

        if attempt < attempts - 1 and retry_delay > 0:
            time.sleep(retry_delay)

    if last_error is not None:
        raise last_error
    return None


def _extract_ui_amount(balance_entry: dict[str, Any]) -> float:
    """Extracts token amount in human-readable USDC units from a tokenBalance entry."""
    ui_tok = balance_entry.get("uiTokenAmount") or {}
    raw_amount = ui_tok.get("amount")
    if raw_amount is not None:
        decimals = int(ui_tok.get("decimals", USDC_DECIMALS))
        return int(raw_amount) / (10**decimals)
    if ui_tok.get("uiAmountString") is not None:
        return float(ui_tok["uiAmountString"])
    if ui_tok.get("uiAmount") is not None:
        return float(ui_tok["uiAmount"])
    return 0.0


def _extract_account_keys(tx_data: dict[str, Any]) -> set[str]:
    """Collects all static and address-lookup-table account keys from a transaction."""
    keys: set[str] = set()
    tx_obj = tx_data.get("transaction") or {}
    message = tx_obj.get("message") or {}
    for item in message.get("accountKeys") or []:
        if isinstance(item, str):
            keys.add(item)
        elif isinstance(item, dict) and item.get("pubkey"):
            keys.add(str(item["pubkey"]))

    meta = tx_data.get("meta") or {}
    loaded = meta.get("loadedAddresses") or {}
    for bucket in ("writable", "readonly"):
        for item in loaded.get(bucket) or []:
            if isinstance(item, str):
                keys.add(item)
            elif isinstance(item, dict) and item.get("pubkey"):
                keys.add(str(item["pubkey"]))

    return keys


def verify_usdc_invoice_payment(
    freelancer_wallet: str,
    expected_usdc_amount: float,
    tx_signature: Optional[str] = None,
    solana_reference: Optional[str] = None,
    *,
    rpc_url: Optional[str] = None,
    max_retries: int = 5,
    retry_delay: float = 1.5,
) -> dict[str, Any]:
    """Verifies a Devnet USDC SPL token transfer to the freelancer wallet via Solana RPC."""
    wallet = (freelancer_wallet or "").strip()
    if not is_valid_solana_address(wallet):
        return {
            "verified": False,
            "signature": tx_signature,
            "amount_received": 0.0,
            "explorer_url": None,
            "block_time": None,
            "message": "Invalid or missing freelancer Solana wallet address.",
        }

    expected = float(expected_usdc_amount or 0.0)
    if expected <= 0:
        return {
            "verified": False,
            "signature": tx_signature,
            "amount_received": 0.0,
            "explorer_url": None,
            "block_time": None,
            "message": "Invoice USDC amount must be greater than zero.",
        }

    sig = (tx_signature or "").strip() or None
    if not sig:
        ref = (solana_reference or "").strip()
        if not is_valid_solana_address(ref):
            return {
                "verified": False,
                "signature": None,
                "amount_received": 0.0,
                "explorer_url": None,
                "block_time": None,
                "message": "Missing transaction signature and valid Solana Pay reference.",
            }

        try:
            sig_entries = _rpc_call(
                "getSignaturesForAddress",
                [ref, {"limit": 10, "commitment": "confirmed"}],
                rpc_url=rpc_url,
            )
        except Exception as exc:
            return {
                "verified": False,
                "signature": None,
                "amount_received": 0.0,
                "explorer_url": None,
                "block_time": None,
                "message": f"Failed to query Solana Devnet RPC: {exc}",
            }

        if isinstance(sig_entries, list):
            for entry in sig_entries:
                if isinstance(entry, dict) and entry.get("err") is None and entry.get("signature"):
                    sig = str(entry["signature"])
                    break

        if not sig:
            return {
                "verified": False,
                "signature": None,
                "amount_received": 0.0,
                "explorer_url": None,
                "block_time": None,
                "message": "No confirmed payment found on Solana Devnet for this invoice reference yet.",
            }

    try:
        tx_data = _get_transaction_with_retries(
            sig,
            rpc_url=rpc_url,
            max_retries=max_retries,
            retry_delay=retry_delay,
        )
    except Exception as exc:
        return {
            "verified": False,
            "signature": sig,
            "amount_received": 0.0,
            "explorer_url": get_explorer_tx_url(sig),
            "block_time": None,
            "message": f"Error fetching transaction from Solana Devnet RPC: {exc}",
        }

    if not tx_data:
        return {
            "verified": False,
            "signature": sig,
            "amount_received": 0.0,
            "explorer_url": get_explorer_tx_url(sig),
            "block_time": None,
            "message": "Transaction not found or not yet confirmed on Solana Devnet.",
        }

    meta = tx_data.get("meta") or {}
    block_time = tx_data.get("blockTime")
    explorer_url = get_explorer_tx_url(sig)

    if meta.get("err") is not None:
        return {
            "verified": False,
            "signature": sig,
            "amount_received": 0.0,
            "explorer_url": explorer_url,
            "block_time": block_time,
            "message": f"On-chain transaction failed: {meta.get('err')}",
        }

    pre_balances = meta.get("preTokenBalances") or []
    post_balances = meta.get("postTokenBalances") or []

    matching_post = [
        entry
        for entry in post_balances
        if isinstance(entry, dict)
        and entry.get("mint") == DEVNET_USDC_MINT
        and entry.get("owner") == wallet
    ]
    matching_indices = {
        entry.get("accountIndex")
        for entry in matching_post
        if entry.get("accountIndex") is not None
    }

    matching_pre = [
        entry
        for entry in pre_balances
        if isinstance(entry, dict)
        and entry.get("mint") == DEVNET_USDC_MINT
        and (
            entry.get("owner") == wallet
            or (
                entry.get("accountIndex") is not None
                and entry.get("accountIndex") in matching_indices
            )
        )
    ]

    post_total = sum(_extract_ui_amount(entry) for entry in matching_post)
    pre_total = sum(_extract_ui_amount(entry) for entry in matching_pre)
    received = round(post_total - pre_total, USDC_DECIMALS)

    if received <= 0:
        return {
            "verified": False,
            "signature": sig,
            "amount_received": max(0.0, received),
            "explorer_url": explorer_url,
            "block_time": block_time,
            "message": "No Devnet USDC increase detected for the freelancer wallet in this transaction.",
        }

    if received + AMOUNT_TOLERANCE < expected:
        return {
            "verified": False,
            "signature": sig,
            "amount_received": received,
            "explorer_url": explorer_url,
            "block_time": block_time,
            "message": (
                f"Insufficient USDC received: expected {expected:.2f} USDC, "
                f"received {received:.6f} USDC."
            ),
        }

    return {
        "verified": True,
        "signature": sig,
        "amount_received": received,
        "explorer_url": explorer_url,
        "block_time": block_time,
        "message": f"Verified {received:.2f} Devnet USDC settled on-chain.",
    }


def verify_escrow_transaction(
    tx_signature: str,
    escrow_pda: str,
    program_id: str,
    *,
    rpc_url: Optional[str] = None,
    max_retries: int = 5,
    retry_delay: float = 1.5,
) -> dict[str, Any]:
    """Verifies a confirmed Anchor escrow transaction referencing both program_id and escrow_pda."""
    sig = (tx_signature or "").strip()
    if not sig:
        return {
            "verified": False,
            "signature": None,
            "explorer_url": None,
            "block_time": None,
            "message": "Transaction signature is required.",
        }

    if not is_valid_solana_address(escrow_pda) or not is_valid_solana_address(program_id):
        return {
            "verified": False,
            "signature": sig,
            "explorer_url": get_explorer_tx_url(sig),
            "block_time": None,
            "message": "Invalid escrow PDA or program ID.",
        }

    try:
        tx_data = _get_transaction_with_retries(
            sig,
            rpc_url=rpc_url,
            max_retries=max_retries,
            retry_delay=retry_delay,
        )
    except Exception as exc:
        return {
            "verified": False,
            "signature": sig,
            "explorer_url": get_explorer_tx_url(sig),
            "block_time": None,
            "message": f"Error fetching escrow transaction: {exc}",
        }

    if not tx_data:
        return {
            "verified": False,
            "signature": sig,
            "explorer_url": get_explorer_tx_url(sig),
            "block_time": None,
            "message": "Escrow transaction not found or not yet confirmed on Solana Devnet.",
        }

    meta = tx_data.get("meta") or {}
    block_time = tx_data.get("blockTime")
    explorer_url = get_explorer_tx_url(sig)

    if meta.get("err") is not None:
        return {
            "verified": False,
            "signature": sig,
            "explorer_url": explorer_url,
            "block_time": block_time,
            "message": f"Escrow transaction failed on-chain: {meta.get('err')}",
        }

    keys = _extract_account_keys(tx_data)
    if program_id.strip() not in keys or escrow_pda.strip() not in keys:
        return {
            "verified": False,
            "signature": sig,
            "explorer_url": explorer_url,
            "block_time": block_time,
            "message": "Transaction does not involve the specified escrow program and PDA.",
        }

    return {
        "verified": True,
        "signature": sig,
        "explorer_url": explorer_url,
        "block_time": block_time,
        "message": "Verified Anchor escrow transaction on Solana Devnet.",
    }
