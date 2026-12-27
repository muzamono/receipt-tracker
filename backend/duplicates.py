import hashlib
import re
from datetime import date
from decimal import Decimal
from difflib import SequenceMatcher
from typing import Optional

from sqlalchemy.orm import Session

from models import Expense, Receipt

# Company words that say nothing about which shop it is
COMPANY_WORDS = {
    "sdn", "bhd", "berhad", "plt", "enterprise", "enterprises", "trading",
    "ltd", "limited", "co", "corp", "inc", "llp", "the",
}

SIMILARITY_THRESHOLD = 0.85


def normalise_merchant(name: Optional[str]) -> list:
    """Lowercase, strip punctuation and company words. Returns a list of tokens."""
    if not name:
        return []
    cleaned = re.sub(r"[^\w\s]", " ", name.lower())
    tokens = cleaned.split()
    kept = [t for t in tokens if t not in COMPANY_WORDS]
    # A name made only of company words is better kept as it is than emptied
    return kept or tokens


def merchants_match(a: Optional[str], b: Optional[str]) -> bool:
    """True if two merchant names probably refer to the same shop."""
    tokens_a = normalise_merchant(a)
    tokens_b = normalise_merchant(b)

    # No merchant on one side: date and total alone are enough to ask
    if not tokens_a or not tokens_b:
        return True

    set_a, set_b = set(tokens_a), set(tokens_b)

    # One name contains all the words of the other ("giant" in "giant bayan baru")
    if set_a <= set_b or set_b <= set_a:
        return True

    # Same first word ("giant bayan baru" vs "giant hypermarket")
    if tokens_a[0] == tokens_b[0]:
        return True

    # Typos and OCR noise ("kopi corner" vs "kopi comer")
    ratio = SequenceMatcher(None, " ".join(tokens_a), " ".join(tokens_b)).ratio()
    return ratio >= SIMILARITY_THRESHOLD


def find_duplicate(
    db: Session,
    merchant: Optional[str],
    expense_date: Optional[date],
    total_amount,
    user_id: Optional[int] = None,
    exclude_id: Optional[int] = None,
) -> Optional[Expense]:
    """Find a saved expense with the same date and total and a matching merchant."""
    if expense_date is None or total_amount is None:
        return None

    amount = Decimal(str(total_amount)).quantize(Decimal("0.01"))
    query = db.query(Expense).filter(
        Expense.expense_date == expense_date,
        Expense.total_amount == amount,
    )
    if user_id is not None:
        query = query.filter(Expense.user_id == user_id)
    if exclude_id is not None:
        query = query.filter(Expense.id != exclude_id)

    for candidate in query.all():
        if merchants_match(merchant, candidate.merchant):
            return candidate
    return None


def duplicate_detail(record: Expense, code: str = "possible_duplicate") -> dict:
    """The 409 body the frontend uses to build its prompt."""
    return {
        "code": code,
        "expense": {
            "id": record.id,
            "merchant": record.merchant,
            "expense_date": record.expense_date.isoformat() if record.expense_date else None,
            "total_amount": float(record.total_amount),
        },
    }


def file_sha256(file_bytes: bytes) -> str:
    """Hash of the uploaded bytes. Takes a few milliseconds for a phone photo."""
    return hashlib.sha256(file_bytes).hexdigest()


def find_expense_by_photo(db: Session, file_hash: str, user_id: Optional[int] = None) -> Optional[Expense]:
    """Find a saved expense whose receipt photo has exactly these bytes."""
    query = (
        db.query(Expense)
        .join(Receipt, Expense.receipt_id == Receipt.id)
        .filter(Receipt.file_hash == file_hash)
    )
    if user_id is not None:
        query = query.filter(Expense.user_id == user_id)
    return query.first()
