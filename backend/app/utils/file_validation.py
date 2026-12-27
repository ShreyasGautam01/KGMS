import os
import re
from pathlib import Path
from typing import Iterable, Optional, Set, Tuple

UPLOAD_URL_RE = re.compile(r"/uploads/([A-Za-z0-9._-]+)")
MAX_IMAGE_BYTES = 10 * 1024 * 1024
ALLOWED_EXTENSIONS = {".png", ".jpg", ".jpeg", ".gif", ".webp"}


def detect_image_format(data: bytes) -> Optional[str]:
    if not data or len(data) < 12:
        return None
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def validate_uploaded_image(filename: Optional[str], data: bytes) -> Tuple[bool, str, Optional[str]]:
    if not filename or "." not in filename:
        return False, "Invalid image file format (missing file extension).", None
    if os.path.splitext(filename)[1].lower() not in ALLOWED_EXTENSIONS:
        return False, "Invalid image file format. Supported: PNG, JPG, JPEG, WEBP, GIF.", None
    if len(data) > MAX_IMAGE_BYTES:
        return False, "File too large. Maximum size is 10MB.", None
    detected = detect_image_format(data)
    if not detected:
        return False, "File contents are not a valid PNG, JPEG, GIF, or WEBP image.", None
    return True, ".jpg" if detected == "jpeg" else f".{detected}", detected


def extract_upload_filenames(raw_content: Optional[str] = None, images: Optional[Iterable[str]] = None) -> Set[str]:
    found: Set[str] = set(UPLOAD_URL_RE.findall(raw_content or ""))
    for url in images or ():
        if isinstance(url, str):
            found.update(UPLOAD_URL_RE.findall(url))
    return found


def safe_delete_upload(filename: str, upload_dir: str) -> bool:
    if not filename or "/" in filename or "\\" in filename or ".." in filename:
        return False
    base = Path(upload_dir).resolve()
    target = (base / filename).resolve()
    if target.parent == base and target.is_file():
        target.unlink()
        return True
    return False
