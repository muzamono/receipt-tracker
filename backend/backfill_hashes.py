"""One-off: fill receipts.file_hash for photos saved before the column existed.

Run from the backend folder:  python backfill_hashes.py
Safe to run more than once. It only touches rows where file_hash is empty.
"""
import hashlib
from pathlib import Path

from database import get_db
from models import Receipt

UPLOAD_DIR = Path(__file__).parent.parent / "data" / "receipts"


def main() -> None:
    db = next(get_db())
    rows = db.query(Receipt).filter(Receipt.file_hash.is_(None)).all()

    done = 0
    missing = 0
    for receipt in rows:
        path = UPLOAD_DIR / receipt.file_path if receipt.file_path else None
        if not path or not path.exists():
            missing += 1
            continue
        receipt.file_hash = hashlib.sha256(path.read_bytes()).hexdigest()
        done += 1

    db.commit()
    print(f"Hashed {done} receipt(s). Skipped {missing} with no file on disk.")


if __name__ == "__main__":
    main()
