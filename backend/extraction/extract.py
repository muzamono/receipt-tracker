import os
import io
import json
from pathlib import Path
from typing import List, Optional, Literal
from dotenv import load_dotenv
from PIL import Image, ImageOps, UnidentifiedImageError
import pillow_heif
from pydantic import BaseModel, Field
from google import genai
from google.genai import types

# Register HEIC image format support for PIL
pillow_heif.register_heif_opener()

# Explicitly load .env from the root receipt-tracker/ directory
ENV_PATH = Path(__file__).resolve().parent.parent.parent / ".env"
load_dotenv(ENV_PATH)

API_KEY = os.getenv("GEMINI_API_KEY")
if not API_KEY:
    raise ValueError(f"GEMINI_API_KEY not found in environment or at {ENV_PATH}")

# Model name can be overridden in .env with GEMINI_MODEL
MODEL_NAME = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")

# Pinned so the result does not depend on the installed SDK's default version
API_VERSION = "v1beta"

# Errors that mean the API could not be reached. httpx is optional here, so a
# missing install can never break extraction.
NETWORK_ERRORS: tuple = (ConnectionError, TimeoutError)
try:
    import httpx
    NETWORK_ERRORS += (httpx.ConnectError, httpx.TimeoutException)
except ImportError:
    pass


# ------------------------------------------------------------------
# 0. Errors that carry a reason that is safe to show to the user
# ------------------------------------------------------------------
class ExtractionError(Exception):
    """Extraction failed for a reason that can be shown to the user."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


def describe_api_error(exc: Exception) -> str:
    """Turn an error from the Gemini call into a short, specific reason."""
    if isinstance(exc, NETWORK_ERRORS):
        return "Could not reach the extraction service. Check the internet connection and try again."

    code = getattr(exc, "code", None)
    text = str(exc).lower()

    if code in (401, 403) or "api key" in text:
        return "The extraction service rejected the API key. Check GEMINI_API_KEY in .env."
    if code == 404:
        return "The configured Gemini model was not found. Check GEMINI_MODEL in .env."
    if code == 429:
        return "The extraction service rate limit or daily quota was reached. Try again later."
    if code == 400:
        return "The extraction service could not process this file. It may be too large or in an unsupported format."
    if isinstance(code, int) and code >= 500:
        return "The extraction service is temporarily overloaded or down. Try again in a minute."

    return "The extraction service returned an unexpected error."


# ------------------------------------------------------------------
# 1. Output Schema Definition (Pydantic)
# ------------------------------------------------------------------
class LineItem(BaseModel):
    name: str = Field(description="Item name or description")
    quantity: Optional[float] = Field(default=1.0, description="Quantity purchased")
    unit_price: Optional[float] = Field(default=None, description="Price per individual unit")
    total: Optional[float] = Field(
        default=None, description="Total price for this line item. Null if it cannot be read."
    )


class ReceiptData(BaseModel):
    is_receipt: bool = Field(
        default=True, description="False if the image is not a receipt or invoice"
    )
    merchant: Optional[str] = Field(default=None, description="Store or restaurant name")
    date: Optional[str] = Field(default=None, description="Transaction date in YYYY-MM-DD format")
    total_amount: Optional[float] = Field(
        default=None, description="Final total amount paid. Null if it cannot be read."
    )
    currency: str = Field(default="MYR", description="3-letter currency code (e.g. MYR, USD)")
    category: str = Field(
        description="One of: Food, Groceries, Transport, Shopping, Utilities, Healthcare, Other"
    )
    line_items: List[LineItem] = Field(default=[], description="List of purchased items")
    extraction_confidence: Literal["high", "medium", "low"] = Field(
        default="high", description="Confidence level of the extracted data"
    )
    issues: List[str] = Field(
        default=[],
        description=(
            "Up to 3 short, specific problems that affected reading the receipt, "
            "for example 'Total amount is cut off' or 'Item prices are blurry'. "
            "Empty if everything was clear."
        ),
    )


# ------------------------------------------------------------------
# 2. Image Pre-processing Helper
# ------------------------------------------------------------------
def prepare_image(image_input: str | Path | bytes | Image.Image, max_dim: int = 1536) -> Image.Image:
    """Loads, corrects EXIF rotation, resizes, and compresses image in memory."""
    if isinstance(image_input, Image.Image):
        img = image_input
    elif isinstance(image_input, (str, Path)):
        img = Image.open(image_input)
    elif isinstance(image_input, bytes):
        img = Image.open(io.BytesIO(image_input))
    else:
        raise ValueError("Unsupported image input type")

    # Correct phone camera EXIF orientation
    img = ImageOps.exif_transpose(img)

    # Convert to RGB mode (handles PNG alpha channel / HEIC palettes)
    if img.mode in ("RGBA", "P", "LA"):
        img = img.convert("RGB")

    # Rescale down to 1536 max dimension preserving aspect ratio
    img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)

    # Save compressed JPEG to BytesIO stream
    buffer = io.BytesIO()
    img.save(buffer, format="JPEG", quality=85, optimize=True)
    buffer.seek(0)

    return Image.open(buffer)


# ------------------------------------------------------------------
# 3. Main Extraction Service
# ------------------------------------------------------------------
def extract_receipt(image_input: str | Path | bytes | Image.Image) -> dict:
    client = genai.Client(
        api_key=API_KEY,
        http_options=types.HttpOptions(api_version=API_VERSION),
    )

    prompt = """
    Analyze this receipt and extract the requested fields.
    - Return ONLY valid information found on the receipt.
    - Do not guess. If a value cannot be read, leave it null.
    - Normalize dates to YYYY-MM-DD.
    - Detect the currency from the receipt (currency symbol, code, or wording),
      e.g. RM/Ringgit -> MYR, $ with Singapore context -> SGD, US$ or USD -> USD.
      Use standard 3-letter ISO codes (MYR, SGD, USD, etc.).
      Only use MYR as a last resort when the currency is genuinely ambiguous.
    - Set is_receipt to false if the image is not a receipt or invoice.
    - In issues, list up to 3 short, specific problems that affected reading
      (for example "Total amount is cut off", "Item prices are blurry",
      "Date not visible"). Leave issues empty if everything was clear.
    """

    # Detect PDF by magic bytes or file extension
    is_pdf = False
    if isinstance(image_input, (str, Path)):
        is_pdf = str(image_input).lower().endswith('.pdf')
    elif isinstance(image_input, bytes):
        is_pdf = image_input[:4] == b'%PDF'

    try:
        if is_pdf:
            pdf_bytes = image_input if isinstance(image_input, bytes) else Path(image_input).read_bytes()
            content_part = types.Part.from_bytes(data=pdf_bytes, mime_type="application/pdf")
        else:
            content_part = prepare_image(image_input)
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise ExtractionError(
            "The file could not be opened as an image or PDF. "
            "It may be corrupted or an unsupported format."
        ) from exc

    try:
        response = client.models.generate_content(
            model=MODEL_NAME,
            contents=[content_part, prompt],
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=ReceiptData,
                temperature=0.1,
            ),
        )
    except Exception as exc:
        raise ExtractionError(describe_api_error(exc)) from exc

    parsed: Optional[ReceiptData] = response.parsed
    if parsed is None:
        raise ExtractionError(
            "The extraction service returned a response that could not be read. "
            "Try again or use a clearer photo."
        )

    data = parsed.model_dump()
    issues = [i.strip() for i in (data.get("issues") or []) if i and i.strip()][:3]
    data["issues"] = issues

    if not parsed.is_receipt:
        raise ExtractionError("The image does not look like a receipt or invoice.")

    if parsed.total_amount is None:
        notes = f" Notes: {'; '.join(issues[:2])}" if issues else ""
        raise ExtractionError(f"The total amount could not be found on the receipt.{notes}")

    return data

# ------------------------------------------------------------------
# 4. Command Line Interface Execution
# ------------------------------------------------------------------
if __name__ == "__main__":
    import sys

    if len(sys.argv) < 2:
        print("Usage: python backend/extraction/extract.py <path_to_receipt_image>")
        sys.exit(1)

    image_path = sys.argv[1]
    try:
        result = extract_receipt(image_path)
    except ExtractionError as exc:
        print(f"Extraction failed: {exc.reason}")
        sys.exit(1)
    print(json.dumps(result, indent=2))