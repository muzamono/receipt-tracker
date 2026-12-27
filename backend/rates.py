"""Exchange-rate lookup with caching and graceful degradation.

Primary source is open.er-api.com: free, no API key, ~160 currencies
(including MYR), refreshed daily. Results are cached in the
exchange_rates table so the app keeps working offline or during an
outage by falling back to the most recent known rate. Every response
reports whether the rate came live or from cache ("stale").
"""

import time
from datetime import datetime, timezone

import httpx
from sqlalchemy.orm import Session

from models import ExchangeRate

API_URL = "https://open.er-api.com/v6/latest/{base}"
CACHE_TTL_SECONDS = 24 * 3600  # refresh a cached pair at most once a day
TIMEOUT_SECONDS = 5

MYR = "MYR"


def _fetch_live(base: str):
    """Return {code: rate} for the given base, or None on any failure."""
    try:
        resp = httpx.get(API_URL.format(base=base), timeout=TIMEOUT_SECONDS)
        data = resp.json()
        if data.get("result") == "success" and isinstance(data.get("rates"), dict):
            return data["rates"]
    except Exception:
        pass
    return None


def _cache_is_fresh(row, max_age_seconds) -> bool:
    if row is None or row.fetched_at is None:
        return False
    fetched = row.fetched_at.replace(tzinfo=timezone.utc)
    age = (datetime.now(timezone.utc) - fetched).total_seconds()
    return age < max_age_seconds


def get_rates(db: Session, base: str):
    """All rates for one base currency.

    Returns (rates_dict, stale). stale is True when the values came from
    cache rather than a live fetch.
    """
    row = db.query(ExchangeRate).filter(ExchangeRate.base_currency == base).first()
    if _cache_is_fresh(row, CACHE_TTL_SECONDS):
        rates = dict(row.rates or {})
        if rates:
            return rates, True

    live = _fetch_live(base)
    if live:
        if row is None:
            row = ExchangeRate(base_currency=base)
            db.add(row)
        row.rates = live
        row.fetched_at = datetime.now(timezone.utc)
        db.commit()
        return live, False

    # Live fetch failed: serve the last known cache if we have one.
    rates = dict(row.rates or {}) if row else {}
    if rates:
        return rates, True
    return {}, True


def get_rate(db: Session, from_code: str, to_code: str):
    """Rate for 1 unit of from_code in to_code. Returns (rate, stale).

    Same-currency requests always return exactly 1 and never hit the API.
    If nothing can be resolved, returns (None, True) so the caller can
    store no snapshot instead of a wrong number.
    """
    if from_code == to_code:
        return 1.0, False

    rates, stale = get_rates(db, MYR)
    if not rates:
        return None, True

    # Cached rates are "units of X per 1 MYR" (base is always MYR).
    # To convert 1 unit of from_code into to_code: val(to) / val(from),
    # where val(MYR) is defined as 1.
    def value(code):
        if code == MYR:
            return 1.0
        return float(rates[code])

    try:
        converted = value(to_code) / value(from_code)
    except (KeyError, ValueError, ZeroDivisionError):
        return None, True

    return round(converted, 6), stale
