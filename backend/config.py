"""
WikiRAG Configuration
Centralized settings for the entire backend.
"""

import os
from dotenv import load_dotenv

load_dotenv()

# ── Gemini API ──────────────────────────────────────────────
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
GEMINI_EMBEDDING_MODEL = "gemini-embedding-001"
GEMINI_GENERATION_MODEL = "gemini-2.0-flash"
GEMINI_TEMPERATURE = 0.0  # Zero temperature for factual accuracy

# ── Chunking ────────────────────────────────────────────────
CHUNK_SIZE = 512          # Target tokens per chunk
CHUNK_OVERLAP = 50        # Overlapping tokens between chunks
CHAR_PER_TOKEN = 4        # Approximate characters per token
CHUNK_SIZE_CHARS = CHUNK_SIZE * CHAR_PER_TOKEN      # ~2048 chars
CHUNK_OVERLAP_CHARS = CHUNK_OVERLAP * CHAR_PER_TOKEN  # ~200 chars

# ── Retrieval ───────────────────────────────────────────────
TOP_K = 6                 # Number of chunks to retrieve
SIMILARITY_THRESHOLD = 0.55  # Minimum cosine similarity (Gemini embeddings scale)

# ── Wikipedia API ───────────────────────────────────────────
WIKIPEDIA_API_URL = "https://en.wikipedia.org/w/api.php"
WIKIPEDIA_BASE_URL = "https://en.wikipedia.org/wiki/"
WIKIPEDIA_USER_AGENT = "WikiRAG/1.0 (https://github.com/wikirag; wikirag@example.com)"
WIKIPEDIA_RATE_LIMIT = 200  # Max requests per second

# ── Caching ─────────────────────────────────────────────────
CACHE_TTL_SECONDS = 86400  # 24 hours
CACHE_MAX_SIZE = 500       # Max cached articles

# ── Session ─────────────────────────────────────────────────
SESSION_MAX_HISTORY = 3    # Last N Q&A pairs to keep
SESSION_TTL_SECONDS = 3600  # 1 hour inactivity timeout

# ── ChromaDB ────────────────────────────────────────────────
CHROMA_PERSIST_DIR = os.path.join(os.path.dirname(__file__), "chroma_data")
CHROMA_COLLECTION_NAME = "wikipedia_chunks"

# ── Rate Limiting ───────────────────────────────────────────
USER_RATE_LIMIT = 30       # Queries per minute per user

# ── Server ──────────────────────────────────────────────────
HOST = "0.0.0.0"
PORT = 8000
FRONTEND_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "frontend")
