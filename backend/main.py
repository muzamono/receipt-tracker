import asyncio
import csv
import io
import logging
import re
from uuid import uuid4
from pathlib import Path
from typing import List, Optional
from datetime import date
from decimal import Decimal

from fastapi import FastAPI, Depends, HTTPException, UploadFile, File, Request
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import StreamingResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from sqlalchemy import extract
from sqlalchemy.orm import Session
from PIL import Image
import pillow_heif

from database import get_db
from duplicates import (
    find_duplicate, duplicate_detail, normalise_merchant,
    file_sha256, find_expense_by_photo,
)
from models import Expense, Category, Receipt, PaymentType, ExpenseItem, User
import rates
import auth
from schemas import (
    UserRegister, UserLogin,
    ExpenseCreate, ExpenseResponse,
    CategoryResponse, CategoryCreate,
    PaymentTypeResponse, PaymentTypeCreate,
    ReceiptResponse, UserUpdate
)

pillow_heif.register_heif_opener()

logger = logging.getLogger("uvicorn.error")

UPLOAD_DIR = Path(__file__).parent.parent / "data" / "receipts"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

FRONTEND_DIR = Path(__file__).parent.parent / "frontend" / "dist"


class SPAStaticFiles(StaticFiles):
    """Serve built frontend files; unknown paths without a file extension get index.html."""

    async def get_response(self, path, scope):
        try:
            return await super().get_response(path, scope)
        except StarletteHTTPException as ex:
            if ex.status_code == 404 and "." not in Path(path).name:
                return await super().get_response("index.html", scope)
            raise


# All API routes live on this sub-app, mounted at /api
api = FastAPI(title="Receipt Tracker API")
api.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

api.mount("/receipt-images", StaticFiles(directory=str(UPLOAD_DIR)), name="receipt-images")


bearer_scheme = HTTPBearer(auto_error=False)


def get_current_user(request: Request, db: Session = Depends(get_db)):
    """Resolve the acting user. Raises 401 when no valid credential is present."""
    token = request.headers.get("authorization", "")[7:] if request.headers.get(
        "authorization", ""
    ).lower().startswith("bearer ") else None
    user = auth.resolve_user(db, f"Bearer {token}" if token else None)
    if user is None:
        raise HTTPException(status_code=401, detail="Not authenticated")
    return user


@api.post("/auth/register", status_code=201)
def register(body: UserRegister, db: Session = Depends(get_db)):
    if not body.email or "@" not in body.email:
        raise HTTPException(status_code=400, detail="Invalid email")
    if len(body.password or "") < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters")
    existing = db.query(User).filter(User.email == body.email.lower()).first()
    if existing:
        raise HTTPException(status_code=409, detail="Email already registered")
    user = User(
        email=body.email.lower(),
        password_hash=auth.hash_password(body.password),
        display_name=body.display_name,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return {"token": auth.create_token(user.id), "user": {"id": user.id, "email": user.email}}


@api.post("/auth/login")
def login(body: UserLogin, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == (body.email or "").lower()).first()
    if not user or not auth.verify_password(body.password or "", user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    return {"token": auth.create_token(user.id), "user": {"id": user.id, "email": user.email}}


@api.get("/auth/me")
def me(user: User = Depends(get_current_user)):
    return {
        "id": user.id,
        "email": user.email,
        "display_name": user.display_name,
        "currency": user.currency or "MYR",
        "language": user.language or "en",
        "theme": user.theme or "system",
    }


def category_id_from_name(db: Session, name: Optional[str], user: User) -> Optional[int]:
    """Map a category name from extraction to one of the user's categories (case-insensitive)."""
    if not name:
        return None
    category = db.query(Category).filter(
        Category.name.ilike(name), Category.user_id == user.id
    ).first()
    return category.id if category else None


def remove_receipt(db: Session, receipt: Receipt) -> None:
    """Delete a receipt row, then its photo file. Caller checks that it is not in use."""
    file_path = receipt.file_path
    db.delete(receipt)
    db.commit()
    if file_path:
        (UPLOAD_DIR / file_path).unlink(missing_ok=True)


def run_extraction(source) -> dict:
    """Run receipt extraction. Failures become HTTP errors whose detail is a readable reason."""
    try:
        from extraction.extract import extract_receipt, ExtractionError
    except Exception:
        logger.exception("Could not load the extraction module")
        raise HTTPException(
            status_code=500,
            detail="The extraction service could not start. Check the Gemini API key in .env and the backend logs.",
        )

    try:
        return extract_receipt(source)
    except ExtractionError as exc:
        logger.warning("Extraction failed: %s", exc.reason, exc_info=True)
        raise HTTPException(status_code=422, detail=exc.reason)
    except Exception:
        logger.exception("Unexpected extraction error")
        raise HTTPException(
            status_code=500,
            detail="Unexpected error during extraction. Check the backend logs.",
        )


@api.get("/health")
def health():
    return {"status": "running"}


@api.patch("/users/me")
def update_me(body: UserUpdate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Update the acting user's preferences (display currency for now)."""
    if body.currency:
        code = body.currency.strip().upper()
        if len(code) != 3 or not code.isalpha():
            raise HTTPException(status_code=400, detail="Currency must be a 3-letter ISO code")
        user.currency = code
    if body.display_name is not None:
        user.display_name = body.display_name.strip() or None
    if body.language is not None:
        lang = body.language.strip().lower()
        if lang not in ("en", "ms", "zh"):
            raise HTTPException(400, detail="Unsupported language")
        user.language = lang

    if body.theme is not None:
        theme = body.theme.strip().lower()
        if theme not in ("light", "dark", "system"):
            raise HTTPException(status_code=400, detail="Theme must be light, dark or system")
        user.theme = theme
    db.commit()
    return {
        "id": user.id,
        "email": user.email,
        "currency": user.currency,
        "display_name": user.display_name,
        "language": user.language or "en",
        "theme": user.theme,
    }


@api.get("/categories", response_model=List[CategoryResponse])
def get_categories(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return db.query(Category).filter(Category.user_id == user.id).all()


@api.post("/categories", response_model=CategoryResponse)
def create_category(category: CategoryCreate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    record = Category(name=category.name, color=category.color, user_id=user.id)
    db.add(record)
    db.commit()
    db.refresh(record)
    return record


@api.put("/categories/{category_id}", response_model=CategoryResponse)
def update_category(category_id: int, category: CategoryCreate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    record = db.query(Category).filter(Category.id == category_id, Category.user_id == user.id).first()
    if not record:
        raise HTTPException(status_code=404, detail="Category not found")
    record.name = category.name
    record.color = category.color
    db.commit()
    db.refresh(record)
    return record


@api.delete("/categories/{category_id}")
def delete_category(category_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    record = db.query(Category).filter(Category.id == category_id, Category.user_id == user.id).first()
    if not record:
        raise HTTPException(status_code=404, detail="Category not found")
    db.delete(record)
    db.commit()
    return {"deleted": category_id}


@api.get("/payment-types", response_model=List[PaymentTypeResponse])
def get_payment_types(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return db.query(PaymentType).filter(PaymentType.user_id == user.id).all()


@api.post("/payment-types", response_model=PaymentTypeResponse)
def create_payment_type(payment_type: PaymentTypeCreate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    record = PaymentType(name=payment_type.name, user_id=user.id)
    db.add(record)
    db.commit()
    db.refresh(record)
    return record


@api.put("/payment-types/{payment_type_id}", response_model=PaymentTypeResponse)
def update_payment_type(payment_type_id: int, payment_type: PaymentTypeCreate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    record = db.query(PaymentType).filter(PaymentType.id == payment_type_id, PaymentType.user_id == user.id).first()
    if not record:
        raise HTTPException(status_code=404, detail="Payment type not found")
    record.name = payment_type.name
    db.commit()
    db.refresh(record)
    return record


@api.delete("/payment-types/{payment_type_id}")
def delete_payment_type(payment_type_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    record = db.query(PaymentType).filter(PaymentType.id == payment_type_id, PaymentType.user_id == user.id).first()
    if not record:
        raise HTTPException(status_code=404, detail="Payment type not found")
    db.delete(record)
    db.commit()
    return {"deleted": payment_type_id}


def save_photo_file(file_bytes: bytes, original_name: str) -> str:
    """Write the photo to disk (HEIC becomes JPEG) and return the stored file name."""
    ext = Path(original_name).suffix.lower()
    file_id = str(uuid4())

    if ext == ".heic":
        image = Image.open(io.BytesIO(file_bytes))
        filename = f"{file_id}.jpg"
        image.save(UPLOAD_DIR / filename, "JPEG")
    else:
        filename = f"{file_id}{ext}"
        with open(UPLOAD_DIR / filename, "wb") as buffer:
            buffer.write(file_bytes)
    return filename


def check_photo_duplicate(db: Session, file_hash: str, user_id: Optional[int] = None) -> None:
    """Raise 409 if these exact photo bytes are already attached to one of the user's expenses."""
    duplicate = find_expense_by_photo(db, file_hash, user_id=user_id)
    if duplicate:
        raise HTTPException(
            status_code=409,
            detail=duplicate_detail(duplicate, code="duplicate_photo"),
        )


@api.post("/receipts/upload", response_model=ReceiptResponse)
async def upload_receipt(
    file: UploadFile = File(...),
    allow_duplicate: bool = False,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    file_bytes = await file.read()

    # Hash the original bytes, before any HEIC conversion
    file_hash = file_sha256(file_bytes)
    if not allow_duplicate:
        check_photo_duplicate(db, file_hash, user_id=user.id)

    filename = save_photo_file(file_bytes, file.filename)

    try:
        record = Receipt(
            file_name=file.filename,
            file_path=filename,
            status="pending",
            file_hash=file_hash,
            user_id=user.id,
        )
        db.add(record)
        db.commit()
        db.refresh(record)
    except Exception:
        db.rollback()
        (UPLOAD_DIR / filename).unlink(missing_ok=True)
        raise
    return record


@api.post("/receipts/extract")
async def extract_receipt_endpoint(
    file: UploadFile = File(...),
    allow_duplicate: bool = False,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    file_bytes = await file.read()

    # Cheap check first: if this exact photo is already saved, skip the Gemini call
    file_hash = file_sha256(file_bytes)
    if not allow_duplicate:
        check_photo_duplicate(db, file_hash, user_id=user.id)

    # Run Gemini extraction in a worker thread: this endpoint is async, and
    # calling the blocking SDK directly freezes uvicorn's event loop (every
    # other request stalls, DB pool starves).
    extracted = await asyncio.to_thread(run_extraction, file_bytes)

    filename = save_photo_file(file_bytes, file.filename)

    # Create receipt record. If this fails, remove the file that was just written.
    try:
        receipt = Receipt(
            file_name=file.filename,
            file_path=filename,
            status="processed",
            raw_ai_response=extracted,
            file_hash=file_hash,
            user_id=user.id,
        )
        db.add(receipt)
        db.commit()
        db.refresh(receipt)
    except Exception:
        db.rollback()
        (UPLOAD_DIR / filename).unlink(missing_ok=True)
        raise

    return {
        "receipt_id": receipt.id,
        "extracted": {
            **extracted,
            "category_id": category_id_from_name(db, extracted.get("category"), user),
        }
    }


@api.post("/receipts/{receipt_id}/extract")
def rerun_extraction(receipt_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Run extraction again on a photo that is already saved."""
    receipt = db.query(Receipt).filter(Receipt.id == receipt_id, Receipt.user_id == user.id).first()
    if not receipt:
        raise HTTPException(status_code=404, detail="Receipt not found")
    if not receipt.file_path:
        raise HTTPException(status_code=404, detail="Receipt has no saved file")

    file_path = UPLOAD_DIR / receipt.file_path
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Saved photo file not found")

    extracted = run_extraction(file_path)

    receipt.raw_ai_response = extracted
    receipt.status = "processed"
    db.commit()

    return {
        "receipt_id": receipt.id,
        "extracted": {
            **extracted,
            "category_id": category_id_from_name(db, extracted.get("category"), user),
        }
    }


@api.delete("/receipts/{receipt_id}")
def delete_receipt(receipt_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Delete a receipt and its photo. Refused if any expense still uses it."""
    receipt = db.query(Receipt).filter(Receipt.id == receipt_id, Receipt.user_id == user.id).first()
    if not receipt:
        raise HTTPException(status_code=404, detail="Receipt not found")

    in_use = db.query(Expense).filter(Expense.receipt_id == receipt_id, Expense.user_id == user.id).first()
    if in_use:
        raise HTTPException(status_code=409, detail="Receipt is used by an expense")

    remove_receipt(db, receipt)
    return {"deleted": receipt_id}


@api.post("/expenses", response_model=ExpenseResponse)
def create_expense(
    expense: ExpenseCreate,
    confirm_duplicate: bool = False,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not confirm_duplicate:
        duplicate = find_duplicate(
            db, expense.merchant, expense.expense_date, expense.total_amount,
            user_id=user.id,
        )
        if duplicate:
            raise HTTPException(status_code=409, detail=duplicate_detail(duplicate))

    record = Expense(**expense.model_dump(), user_id=user.id)

    # Snapshot the exchange rate at entry so historical totals never drift
    # when rates change later. Failure here is non-fatal: NULL means the
    # frontend falls back to plain arithmetic or skips conversion.
    if record.currency and record.currency != user.currency:
        try:
            rate, _stale = rates.get_rate(db, record.currency, user.currency)
            record.rate_snapshot = rate
        except Exception:
            record.rate_snapshot = None

    db.add(record)
    db.commit()
    db.refresh(record)
    return record


@api.get("/expenses", response_model=List[ExpenseResponse])
def get_expenses(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return db.query(Expense).filter(Expense.user_id == user.id).order_by(Expense.expense_date.desc()).all()


@api.get("/expenses/export/csv")
def export_expenses_csv(year: Optional[int] = None, month: Optional[int] = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    query = db.query(Expense).filter(Expense.user_id == user.id)

    if year is not None and month is not None:
        query = query.filter(
            extract('year', Expense.expense_date) == year,
            extract('month', Expense.expense_date) == month + 1
        )
        month_name = date(year, month + 1, 1).strftime("%B")
        filename = f"{month_name}-{year}-expenses.csv"
    else:
        filename = "receipt-tracker-expenses.csv"

    expenses = query.order_by(Expense.expense_date.desc()).all()
    categories = {c.id: c.name for c in db.query(Category).all()}
    payment_types = {p.id: p.name for p in db.query(PaymentType).all()}

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Date", "Merchant", "Category", "Payment Type", "Amount", "Currency", "Notes"])

    for e in expenses:
        writer.writerow([
            e.expense_date,
            e.merchant or "",
            categories.get(e.category_id, ""),
            payment_types.get(e.payment_type_id, ""),
            e.total_amount,
            e.currency,
            e.notes or ""
        ])

    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"}
    )


@api.get("/expenses/{expense_id}", response_model=ExpenseResponse)
def get_expense(expense_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    record = db.query(Expense).filter(Expense.id == expense_id, Expense.user_id == user.id).first()
    if not record:
        raise HTTPException(status_code=404, detail="Expense not found")
    return record


@api.delete("/expenses/{expense_id}")
def delete_expense(expense_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    record = db.query(Expense).filter(Expense.id == expense_id, Expense.user_id == user.id).first()
    if not record:
        raise HTTPException(status_code=404, detail="Expense not found")

    receipt_id = record.receipt_id
    db.delete(record)
    db.commit()

    # Remove the receipt photo too, unless another expense still uses it
    if receipt_id:
        still_used = db.query(Expense).filter(Expense.receipt_id == receipt_id, Expense.user_id == user.id).first()
        if not still_used:
            receipt = db.query(Receipt).filter(Receipt.id == receipt_id).first()
            if receipt:
                remove_receipt(db, receipt)

    return {"deleted": expense_id}


@api.put("/expenses/{expense_id}", response_model=ExpenseResponse)
def update_expense(
    expense_id: int,
    expense: ExpenseCreate,
    confirm_duplicate: bool = False,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    record = db.query(Expense).filter(Expense.id == expense_id, Expense.user_id == user.id).first()
    if not record:
        raise HTTPException(status_code=404, detail="Expense not found")

    # Only check when a field the duplicate rule depends on has changed
    key_changed = (
        record.expense_date != expense.expense_date
        or Decimal(str(record.total_amount)) != Decimal(str(expense.total_amount)).quantize(Decimal("0.01"))
        or normalise_merchant(record.merchant) != normalise_merchant(expense.merchant)
    )
    if key_changed and not confirm_duplicate:
        duplicate = find_duplicate(
            db, expense.merchant, expense.expense_date, expense.total_amount,
            user_id=user.id,
            exclude_id=expense_id,
        )
        if duplicate:
            raise HTTPException(status_code=409, detail=duplicate_detail(duplicate))

    for key, value in expense.model_dump().items():
        setattr(record, key, value)

    # Re-snapshot the exchange rate whenever the currency changes; an edit
    # that keeps MYR clears it so totals never apply a stale rate.
    if record.currency and record.currency != user.currency:
        try:
            _rate, _stale = rates.get_rate(db, record.currency, user.currency)
            record.rate_snapshot = _rate
        except Exception:
            pass
    else:
        record.rate_snapshot = None

    db.commit()
    db.refresh(record)
    return record


@api.get("/items")
def search_items(
    name: str,
    year: Optional[int] = None,
    month: Optional[int] = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Find expense items whose name has a word starting with the search text
    (case-insensitive). When year and month are given, only that month is
    searched. month is 0-indexed, the same as the CSV export.
    """
    term = name.strip()
    items = []

    if term:
        # Match at the start of a word, so "rice" finds "Jasmine Rice" but not "Bestprice".
        # If the search starts with a symbol, a word boundary cannot apply, so skip it.
        pattern = (r"\m" if term[0].isalnum() else "") + re.escape(term)

        query = (
            db.query(ExpenseItem, Expense)
            .join(Expense, ExpenseItem.expense_id == Expense.id)
            .filter(Expense.user_id == user.id)
            .filter(ExpenseItem.name.op("~*")(pattern))
        )

        if year is not None and month is not None:
            query = query.filter(
                extract("year", Expense.expense_date) == year,
                extract("month", Expense.expense_date) == month + 1,
            )

        rows = query.order_by(Expense.expense_date.desc(), ExpenseItem.id).all()

        items = [
            {
                "id": item.id,
                "expense_id": expense.id,
                "name": item.name,
                "quantity": float(item.quantity),
                "unit_price": float(item.unit_price) if item.unit_price is not None else None,
                "total": float(item.total),
                "expense_date": expense.expense_date.isoformat() if expense.expense_date else None,
                "merchant": expense.merchant,
                "currency": expense.currency,
            }
            for item, expense in rows
        ]

    return {
        "name": term,
        "count": len(items),
        "total_quantity": round(sum(i["quantity"] for i in items), 3),
        "total_spent": round(sum(i["total"] for i in items), 2),
        "items": items,
    }


@api.get("/rates")
def get_rates_endpoint(to: Optional[str] = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Rates for converting currencies into the user's display currency.

    Returns each requested currency's value expressed as rate-to-display-currency
    plus whether values are live or cached fallbacks. MYR-to-MYR is always 1.
    """
    display = user.currency or "MYR"
    targets = [t for t in (to or []).split(",") if t] if to else []
    result = {"display_currency": display, "rates": {}, "stale": False}
    for code in targets:
        rate, stale = rates.get_rate(db, code, display)
        result["rates"][code] = rate
        result["stale"] = result["stale"] or bool(stale)
    return result


# Root app: API under /api, then the built frontend for everything else (must be last)
app = FastAPI(title="Receipt Tracker")
app.mount("/api", api)

if FRONTEND_DIR.exists():
    app.mount("/", SPAStaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")
