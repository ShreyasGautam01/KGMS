import logging
import hashlib
import math
import httpx
from app.config import settings

logger = logging.getLogger("kgms.embedding")

def generate_hashing_embedding(text: str, dim: int = 1024) -> list[float]:
    """
    A zero-dependency, deterministic feature hashing vectorizer.
    Serves as an instant offline fallback that doesn't require PyTorch / local models downloads.
    """
    vec = [0.0] * dim
    words = text.lower().split()
    if not words:
        return [0.0] * dim
        
    for word in words:
        for seed in range(3):  # Hash each word to 3 indices
            h = hashlib.sha256(f"{word}_{seed}".encode()).hexdigest()
            val = int(h, 16)
            idx = val % dim
            sign = 1 if (val >> 8) % 2 == 1 else -1
            vec[idx] += sign

    # Normalize vector to unit length
    sq_sum = sum(x*x for x in vec)
    norm = math.sqrt(sq_sum)
    if norm > 0:
        vec = [x / norm for x in vec]
    return vec

async def get_embedding(text: str, input_type: str = "search_document") -> list[float]:
    """
    Generates a 1024-dimensional embedding for text.
    Uses Cohere API (primary) or deterministic hashing fallback if key is missing.
    input_type should be 'search_document' for indexing or 'search_query' for semantic search.
    """
    if not (text or "").strip():
        return [0.0] * 1024

    if not settings.COHERE_API_KEY:
        logger.warning("Cohere API key is missing. Falling back to deterministic hashing embedding.")
        return generate_hashing_embedding(text)

    # Try Cohere embedding API
    url = "https://api.cohere.com/v1/embed"
    headers = {
        "Authorization": f"Bearer {settings.COHERE_API_KEY}",
        "Content-Type": "application/json",
        "Request-Source": "sandbox-kgms"
    }
    payload = {
        "texts": [text],
        "model": "embed-english-v3.0",
        "input_type": input_type if input_type in ("search_document", "search_query") else "search_document",
        "embedding_types": ["float"]
    }

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.post(url, json=payload, headers=headers)
            if response.status_code == 200:
                data = response.json()
                # embed-english-v3.0 returns a dictionary with 'embeddings' containing 'float'
                embeddings = data.get("embeddings", {}).get("float", [])
                if embeddings and len(embeddings) > 0:
                    return embeddings[0]
            
            logger.warning(f"Cohere embedding API returned status {response.status_code}: {response.text}")
    except Exception as e:
        logger.error(f"Error calling Cohere embedding API: {e}")

    logger.warning("Cohere embedding failed. Falling back to deterministic hashing embedding.")
    return generate_hashing_embedding(text)
