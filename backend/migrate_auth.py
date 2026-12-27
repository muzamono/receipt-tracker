"""One-time migration: create the users table and add user_id columns.

Idempotent: safe to run more than once. Existing rows are left with
user_id = NULL; assign an owner afterwards, e.g.:

    UPDATE expenses SET user_id = 1;   (repeat per table)
"""
import sys
sys.path.insert(0, '.')
from database import engine
from sqlalchemy import text

DDL = [
    """CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT,
        display_name TEXT,
        currency TEXT DEFAULT 'MYR',
        language TEXT DEFAULT 'en',
        theme TEXT DEFAULT 'system',
        created_at TIMESTAMP DEFAULT now()
    )""",
]

ADD_USER_ID = [
    "ALTER TABLE {t} ADD COLUMN IF NOT EXISTS user_id INTEGER",
    "CREATE INDEX IF NOT EXISTS ix_{t}_user_id ON {t}(user_id)",
]

def main():
    with engine.begin() as conn:
        for stmt in DDL:
            conn.execute(text(stmt))
        for t in ("expenses", "receipts", "categories", "payment_types"):
            for tmpl in ADD_USER_ID:
                conn.execute(text(tmpl.format(t=t)))
    print("migration complete")

if __name__ == "__main__":
    main()
