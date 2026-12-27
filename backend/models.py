from decimal import Decimal

from sqlalchemy import Column, Integer, Text, Numeric, Date, ForeignKey, TIMESTAMP, CheckConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from database import Base


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True)
    email = Column(Text, nullable=False, unique=True)
    password_hash = Column(Text, nullable=True)  # None for dev-seed accounts
    display_name = Column(Text)
    currency = Column(Text, default="MYR")
    language = Column(Text, default="en")
    theme = Column(Text, default="system")
    created_at = Column(TIMESTAMP, server_default=func.now())


def _to_decimal(value):
    if value is None or value == "":
        return None
    return Decimal(str(value))


class Category(Base):
    __tablename__ = "categories"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), index=True, nullable=True)
    name = Column(Text, nullable=False, unique=True)
    created_at = Column(TIMESTAMP, server_default=func.now())
    color = Column(Text, default="#8A8780")


class PaymentType(Base):
    __tablename__ = "payment_types"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), index=True, nullable=True)
    name = Column(Text, nullable=False, unique=True)
    created_at = Column(TIMESTAMP, server_default=func.now())


class Receipt(Base):
    __tablename__ = "receipts"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), index=True, nullable=True)
    uploaded_at = Column(TIMESTAMP, server_default=func.now())
    file_name = Column(Text)
    file_path = Column(Text)
    raw_ai_response = Column(JSONB)
    status = Column(Text, default="pending")
    file_hash = Column(Text, index=True)


class Expense(Base):
    __tablename__ = "expenses"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), index=True, nullable=True)
    receipt_id = Column(Integer, ForeignKey("receipts.id", ondelete="SET NULL"), nullable=True)
    merchant = Column(Text)
    expense_date = Column(Date)
    total_amount = Column(Numeric(10, 2), nullable=False)
    currency = Column(Text, default="MYR")
    # Exchange rate to the user's display currency at entry time (NULL for same-currency).
    rate_snapshot = Column(Numeric(14, 6), nullable=True)
    category_id = Column(Integer, ForeignKey("categories.id"))
    payment_type_id = Column(Integer, ForeignKey("payment_types.id"))
    notes = Column(Text)
    created_at = Column(TIMESTAMP, server_default=func.now())

    receipt = relationship("Receipt")
    items = relationship(
        "ExpenseItem",
        cascade="all, delete-orphan",
        order_by="ExpenseItem.position",
        lazy="selectin",
    )

    @property
    def line_items(self):
        """Items as a list of dicts, the shape the API and frontend already use."""
        if not self.items:
            return None
        return [
            {
                "name": item.name,
                "quantity": float(item.quantity),
                "unit_price": float(item.unit_price) if item.unit_price is not None else None,
                "total": float(item.total),
            }
            for item in self.items
        ]

    @line_items.setter
    def line_items(self, value):
        """Replace this expense's item rows from a list of dicts (or None)."""
        new_items = []
        for raw in value or []:
            if not isinstance(raw, dict):
                continue

            name = (raw.get("name") or "").strip()
            if not name:
                continue

            quantity = _to_decimal(raw.get("quantity")) or Decimal(1)
            unit_price = _to_decimal(raw.get("unit_price"))
            total = _to_decimal(raw.get("total"))
            if total is None and unit_price is not None:
                total = unit_price * quantity
            if total is None:
                continue

            new_items.append(ExpenseItem(
                name=name,
                quantity=quantity,
                unit_price=unit_price,
                total=total,
                position=len(new_items),
            ))

        self.items = new_items


class ExpenseItem(Base):
    __tablename__ = "expense_items"

    id = Column(Integer, primary_key=True)
    expense_id = Column(Integer, ForeignKey("expenses.id", ondelete="CASCADE"), nullable=False)
    name = Column(Text, nullable=False)
    quantity = Column(Numeric(10, 3), nullable=False, default=1)
    unit_price = Column(Numeric(10, 2))
    total = Column(Numeric(10, 2), nullable=False)
    position = Column(Integer, nullable=False, default=0)


class ExchangeRate(Base):
    """Cached exchange rates: one row per base currency, refreshed at most daily."""
    __tablename__ = "exchange_rates"

    id = Column(Integer, primary_key=True)
    base_currency = Column(Text, nullable=False, unique=True)
    rates = Column(JSONB)  # {code: rate-to-MYR} for that base; MYR itself is always 1
    fetched_at = Column(TIMESTAMP, server_default=func.now())
