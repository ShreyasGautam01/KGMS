import hashlib
import logging
import math
import httpx
from app.config import settings

logger = logging.getLogger("kgms.embedding")


def generate_hashing_embedding(text: str, dim: int = 1024) -> list[float]:
    vec = [0.0] * dim
    words = text.lower().split()
    if not words:
        return vec
    for word in words:
        for seed in range(3):
            val = int(hashlib.sha256(f"{word}_{seed}".encode()).hexdigest(), 16)
            vec[val % dim] += 1 if (val >> 8) % 2 == 1 else -1
    norm = math.sqrt(sum(x * x for x in vec))
    return [x / norm for x in vec] if norm > 0 else vec


async def get_embedding(text: str, input_type: str = "search_document") -> list[float]:
    if not (text or "").strip():
        return [0.0] * 1024
    if not settings.COHERE_API_KEY:
        return generate_hashing_embedding(text)

    payload = {
        "texts": [text],
        "model": "embed-english-v3.0",
        "input_type": input_type if input_type in ("search_document", "search_query") else "search_document",
        "embedding_types": ["float"],
    }
    headers = {"Authorization": f"Bearer {settings.COHERE_API_KEY}", "Content-Type": "application/json", "Request-Source": "sandbox-kgms"}
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post("https://api.cohere.com/v1/embed", json=payload, headers=headers)
            if resp.status_code == 200:
                embs = resp.json().get("embeddings", {}).get("float", [])
                if embs:
                    return embs[0]
            logger.warning("Cohere status %s: %s", resp.status_code, resp.text)
    except Exception as e:
        logger.error("Cohere embedding error: %s", e)

    return generate_hashing_embedding(text)
