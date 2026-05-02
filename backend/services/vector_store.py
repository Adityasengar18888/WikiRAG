"""
Vector Store Service
ChromaDB operations for storing and searching Wikipedia chunk embeddings.
"""

import logging
from typing import Optional
import chromadb

import config

logger = logging.getLogger(__name__)

# ── ChromaDB Client (lazy init) ─────────────────────────────
_client: Optional[chromadb.PersistentClient] = None
_collection = None


def _get_collection():
    """Get or initialize the ChromaDB collection."""
    global _client, _collection

    if _collection is None:
        _client = chromadb.PersistentClient(path=config.CHROMA_PERSIST_DIR)
        _collection = _client.get_or_create_collection(
            name=config.CHROMA_COLLECTION_NAME,
            metadata={"hnsw:space": "cosine"},
        )
        logger.info(
            f"ChromaDB collection '{config.CHROMA_COLLECTION_NAME}' ready "
            f"({_collection.count()} chunks stored)"
        )

    return _collection


def add_chunks(chunks: list, embeddings: list) -> int:
    """
    Upsert chunks with their embeddings into the vector store.

    Args:
        chunks: List of chunk dicts (from chunker.py)
        embeddings: Corresponding list of embedding vectors

    Returns:
        Number of chunks added
    """
    if not chunks or not embeddings:
        return 0

    collection = _get_collection()

    ids = [chunk["chunk_id"] for chunk in chunks]
    documents = [chunk["text"] for chunk in chunks]
    metadatas = [
        {
            "article_title": chunk["article_title"],
            "section_title": chunk["section_title"],
            "url": chunk["url"],
            "start_char": chunk["start_char"],
        }
        for chunk in chunks
    ]

    try:
        collection.upsert(
            ids=ids,
            documents=documents,
            embeddings=embeddings,
            metadatas=metadatas,
        )
        logger.info(f"Upserted {len(chunks)} chunks into vector store")
        return len(chunks)
    except Exception as e:
        logger.error(f"Error adding chunks to vector store: {e}")
        return 0


def search(query_embedding: list, top_k: int = None) -> list:
    """
    Search for the most similar chunks to a query embedding.

    Args:
        query_embedding: Query embedding vector
        top_k: Number of results to return (default from config)

    Returns:
        List of result dicts with: chunk_id, text, metadata, distance, similarity
    """
    if top_k is None:
        top_k = config.TOP_K

    collection = _get_collection()

    if collection.count() == 0:
        logger.info("Vector store is empty, no results")
        return []

    try:
        results = collection.query(
            query_embeddings=[query_embedding],
            n_results=min(top_k, collection.count()),
            include=["documents", "metadatas", "distances"],
        )

        search_results = []
        if results and results["ids"] and results["ids"][0]:
            for i in range(len(results["ids"][0])):
                # ChromaDB cosine distance: 0 = identical, 2 = opposite
                # Convert to similarity: 1 - (distance / 2)
                distance = results["distances"][0][i]
                similarity = 1 - (distance / 2)

                search_results.append({
                    "chunk_id": results["ids"][0][i],
                    "text": results["documents"][0][i],
                    "metadata": results["metadatas"][0][i],
                    "distance": distance,
                    "similarity": round(similarity, 4),
                })

        logger.info(f"Vector search returned {len(search_results)} results")
        return search_results

    except Exception as e:
        logger.error(f"Error searching vector store: {e}")
        return []


def has_article(title: str) -> bool:
    """Check if an article's chunks are already in the vector store."""
    collection = _get_collection()

    try:
        results = collection.get(
            where={"article_title": title},
            limit=1,
        )
        return bool(results and results["ids"])
    except Exception as e:
        logger.error(f"Error checking article existence: {e}")
        return False


def delete_article(title: str) -> int:
    """
    Delete all chunks belonging to a specific article.
    Useful for cache invalidation/refresh.
    Returns number of chunks deleted.
    """
    collection = _get_collection()

    try:
        # First get the IDs
        results = collection.get(
            where={"article_title": title},
        )
        if results and results["ids"]:
            collection.delete(ids=results["ids"])
            logger.info(f"Deleted {len(results['ids'])} chunks for article '{title}'")
            return len(results["ids"])
    except Exception as e:
        logger.error(f"Error deleting article chunks: {e}")

    return 0


def get_chunk_by_id(chunk_id: str) -> Optional[dict]:
    """Retrieve a specific chunk by its ID."""
    collection = _get_collection()

    try:
        results = collection.get(
            ids=[chunk_id],
            include=["documents", "metadatas"],
        )
        if results and results["ids"]:
            return {
                "chunk_id": results["ids"][0],
                "text": results["documents"][0],
                "metadata": results["metadatas"][0],
            }
    except Exception as e:
        logger.error(f"Error retrieving chunk {chunk_id}: {e}")

    return None


def get_chunks_by_article(title: str, limit: int = 20) -> list:
    """Retrieve chunks for a specific article title."""
    collection = _get_collection()

    try:
        results = collection.get(
            where={"article_title": title},
            include=["documents", "metadatas"],
        )
        if not results or not results.get("ids"):
            return []

        chunks = []
        total = min(limit, len(results["ids"]))
        for i in range(total):
            chunks.append({
                "chunk_id": results["ids"][i],
                "text": results["documents"][i],
                "metadata": results["metadatas"][i],
                "distance": 1.0,
                "similarity": 0.5,
            })
        return chunks
    except Exception as e:
        logger.error(f"Error retrieving chunks for article '{title}': {e}")
        return []


def get_stats() -> dict:
    """Get vector store statistics."""
    collection = _get_collection()
    return {
        "total_chunks": collection.count(),
        "collection_name": config.CHROMA_COLLECTION_NAME,
        "persist_dir": config.CHROMA_PERSIST_DIR,
    }
