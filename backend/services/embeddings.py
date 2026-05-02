"""
Embedding Service
Generates embeddings using Google Gemini embedding model.
"""

import logging
from typing import Optional
from google import genai

import config

logger = logging.getLogger(__name__)

# ── Gemini Client (lazy init) ───────────────────────────────
_client: Optional[genai.Client] = None


def _get_client() -> genai.Client:
    """Get or initialize the Gemini client."""
    global _client
    if _client is None:
        if not config.GEMINI_API_KEY:
            raise ValueError(
                "GEMINI_API_KEY is not set. "
                "Get a free key from https://aistudio.google.com/apikey "
                "and add it to backend/.env"
            )
        _client = genai.Client(api_key=config.GEMINI_API_KEY)
        logger.info("Gemini client initialized for embeddings")
    return _client


def embed_texts(texts: list, task_type: str = "RETRIEVAL_DOCUMENT") -> list:
    """
    Generate embeddings for a list of texts (for storing documents).

    Args:
        texts: List of strings to embed
        task_type: Either "RETRIEVAL_DOCUMENT" or "RETRIEVAL_QUERY"

    Returns:
        List of embedding vectors (list of floats)
    """
    if not texts:
        return []

    client = _get_client()
    embeddings = []

    # Process in batches of 100 (Gemini limit)
    batch_size = 100
    for i in range(0, len(texts), batch_size):
        batch = texts[i:i + batch_size]

        try:
            result = client.models.embed_content(
                model=config.GEMINI_EMBEDDING_MODEL,
                contents=batch,
                config={
                    "task_type": task_type,
                }
            )

            for embedding in result.embeddings:
                embeddings.append(embedding.values)

        except Exception as e:
            logger.error(f"Error embedding batch {i // batch_size}: {e}")
            # Return zero vectors as fallback for this batch
            for _ in batch:
                embeddings.append([0.0] * 768)

    logger.info(f"Generated {len(embeddings)} embeddings (task_type={task_type})")
    return embeddings


def embed_query(query: str) -> list:
    """
    Generate an embedding for a user query (uses RETRIEVAL_QUERY task type
    for better search accuracy).

    Args:
        query: User's search query

    Returns:
        Embedding vector (list of floats)
    """
    client = _get_client()

    try:
        result = client.models.embed_content(
            model=config.GEMINI_EMBEDDING_MODEL,
            contents=[query],
            config={
                "task_type": "RETRIEVAL_QUERY",
            }
        )

        if result.embeddings:
            return result.embeddings[0].values

    except Exception as e:
        logger.error(f"Error embedding query: {e}")

    return [0.0] * 768  # Fallback zero vector
