import os
import re
from pathlib import Path
from typing import Iterable, Optional, Set, Tuple

UPLOAD_URL_RE = re.compile(r"/uploads/([A-Za-z0-9._-]+)")
MAX_IMAGE_BYTES = 10 * 1024 * 1024  # 10 MB

# Map canonical format name -> allowed extensions
IMAGE_EXTENSIONS: dict[str, tuple[str, ...]] = {
    "png": (".png",),
    "jpeg": (".jpg", ".jpeg"),
    "gif": (".gif",),
    "webp": (".webp",),
}


def detect_image_format(data: bytes) -> Optional[str]:
    """
    Validates image binary content via magic-byte headers rather than filename alone.
    Returns 'png' | 'jpeg' | 'gif' | 'webp' or None if unrecognized/invalid.
    """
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
    """
    Validates extension, size (<= 10MB), and magic-byte signature of an uploaded image.
    Returns (is_valid, canonical_extension_or_error_msg, detected_format).
    """
    if not filename or "." not in filename:
        return False, "Invalid image file format (missing file extension).", None

    ext = os.path.splitext(filename)[1].lower()
    allowed_exts = {e for exts in IMAGE_EXTENSIONS.values() for e in exts}
    if ext not in allowed_exts:
        return False, "Invalid image file format. Supported: PNG, JPG, JPEG, WEBP, GIF.", None

    if len(data) > MAX_IMAGE_BYTES:
        return False, "File too large. Maximum size is 10MB.", None

    detected = detect_image_format(data)
    if not detected:
        return False, "File contents are not a valid PNG, JPEG, GIF, or WEBP image.", None

    canonical_ext = ".jpg" if detected == "jpeg" else f".{detected}"
    return True, canonical_ext, detected


def extract_upload_filenames(raw_content: Optional[str] = None, images: Optional[Iterable[str]] = None) -> Set[str]:
    """Collects all referenced `/uploads/<filename>` basenames from note HTML and image list."""
    found: Set[str] = set()
    if raw_content:
        found.update(UPLOAD_URL_RE.findall(raw_content))
    if images:
        for url in images:
            if isinstance(url, str):
                found.update(UPLOAD_URL_RE.findall(url))
    return found


def safe_delete_upload(filename: str, upload_dir: str) -> bool:
    """
    Deletes a single upload file only if its resolved path stays strictly inside upload_dir.
    """
    if not filename or "/" in filename or "\\" in filename or ".." in filename:
        return False
    base = Path(upload_dir).resolve()
    target = (base / filename).resolve()
    if target.parent != base:
        return False
    if target.is_file():
        target.unlink()
        return True
    return False
