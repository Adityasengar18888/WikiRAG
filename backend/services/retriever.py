"""
Retriever Service
Orchestrates semantic search with Wikipedia fallback.
"""

import logging
import re

import config
from services import wikipedia_api, chunker, embeddings, vector_store

logger = logging.getLogger(__name__)


def retrieve(query: str, top_k: int = None) -> dict:
    """
    Full retrieval pipeline:
    1. Embed the user query
    2. Search vector DB for relevant chunks
    3. If results below threshold → fallback to Wikipedia search
    4. Return ranked chunks with metadata

    Args:
        query: User's question
        top_k: Override for number of results

    Returns:
        dict with:
          - chunks: list of relevant chunk results
          - disambiguation: list of options if query is ambiguous (or None)
          - fallback_used: whether Wikipedia fallback was triggered
    """
    if top_k is None:
        top_k = config.TOP_K

    # Step 1: Embed the query
    logger.info(f"Retrieving for query: {query[:80]}...")
    query_embedding = embeddings.embed_query(query)

    # Step 2: Search vector store
    results = vector_store.search(query_embedding, top_k=top_k)

    # Filter by similarity threshold AND require at least some lexical overlap
    # to prevent stale cached articles from poisoning unrelated queries.
    query_terms = _keyword_terms(query)
    relevant = []
    for r in results:
        if r["similarity"] < config.SIMILARITY_THRESHOLD:
            continue
        overlap = _keyword_overlap_score(query_terms, r)
        if overlap <= 0:
            # No query keywords present in chunk → off-topic, skip.
            continue
        # Blend: semantic is primary, lexical is a quality boost.
        r["similarity"] = round((0.7 * r["similarity"]) + (0.3 * overlap), 4)
        relevant.append(r)

    # Step 3: If not enough relevant results, try Wikipedia fallback
    fallback_used = False
    disambiguation = None

    fallback_titles = []
    if len(relevant) < 2:
        logger.info("Not enough relevant chunks, triggering Wikipedia fallback")
        fallback_used = True

        # Search Wikipedia for relevant articles
        wiki_results = wikipedia_api.search_articles(query, limit=3)
        fallback_titles = [w.get("title", "").strip() for w in wiki_results if w.get("title")]

        if not wiki_results:
            logger.warning("Wikipedia search returned no results")
            return {
                "chunks": [],
                "disambiguation": None,
                "fallback_used": True,
            }

        # Check first result for disambiguation
        first_title = wiki_results[0]["title"]
        disambig_options = wikipedia_api.check_disambiguation(first_title)
        if disambig_options:
            logger.info(f"Disambiguation detected for '{first_title}'")
            return {
                "chunks": relevant,
                "disambiguation": disambig_options,
                "fallback_used": True,
            }

        # Fetch, chunk, embed, and store new articles
        new_articles_processed = 0
        for wiki_result in wiki_results:
            title = wiki_result["title"]

            # Skip if already in vector store
            if vector_store.has_article(title):
                logger.info(f"Article '{title}' already in store, skipping")
                continue

            article = wikipedia_api.fetch_article(title)
            if not article or not article.get("raw_text"):
                continue

            # Chunk the article
            chunks = chunker.chunk_article(
                article["raw_text"],
                article["title"],
                article["url"],
            )

            if not chunks:
                continue

            # Embed the chunks
            chunk_texts = [c["text"] for c in chunks]
            chunk_embeddings = embeddings.embed_texts(chunk_texts)

            # Store in vector DB
            vector_store.add_chunks(chunks, chunk_embeddings)
            new_articles_processed += 1

        # Prefer chunks from fallback article titles, ranked by lexical overlap.
        title_ranked = _get_title_ranked_chunks(query, wiki_results, top_k)
        if title_ranked:
            relevant = title_ranked
        elif new_articles_processed > 0:
            # Re-run vector search only if title-based ranking produced nothing.
            results = vector_store.search(query_embedding, top_k=top_k)
            relevant = [r for r in results if r["similarity"] >= config.SIMILARITY_THRESHOLD]

            # If still nothing above threshold, return best results anyway
            if not relevant and results:
                relevant = results[:top_k]

    # Final safety gate: if fallback was active, keep only chunks from fallback titles.
    if fallback_used and fallback_titles:
        allowed = {t.lower() for t in fallback_titles}
        relevant = [
            c for c in relevant
            if c.get("metadata", {}).get("article_title", "").lower() in allowed
        ]

    logger.info(f"Retrieval complete: {len(relevant)} relevant chunks (fallback={fallback_used})")

    return {
        "chunks": relevant,
        "disambiguation": disambiguation,
        "fallback_used": fallback_used,
    }


def retrieve_for_title(title: str, query: str, top_k: int = None) -> dict:
    """
    Retrieve chunks for a specific Wikipedia article title.
    Used after user disambiguation selection.

    Args:
        title: Specific Wikipedia article title
        query: Original user query
        top_k: Number of results

    Returns:
        Same format as retrieve()
    """
    if top_k is None:
        top_k = config.TOP_K

    # Ensure the article is in the vector store
    if not vector_store.has_article(title):
        article = wikipedia_api.fetch_article(title)
        if article and article.get("raw_text"):
            chunks = chunker.chunk_article(
                article["raw_text"],
                article["title"],
                article["url"],
            )
            if chunks:
                chunk_texts = [c["text"] for c in chunks]
                chunk_embeddings = embeddings.embed_texts(chunk_texts)
                vector_store.add_chunks(chunks, chunk_embeddings)

    # Strictly search within the requested article title using semantic ranking.
    query_embedding = embeddings.embed_query(query)
    article_chunks = vector_store.get_chunks_by_article(title, limit=max(30, top_k * 6))

    if not article_chunks:
        return {"chunks": [], "disambiguation": None, "fallback_used": False}

    # Re-score each chunk with semantic similarity from vector store search
    # (get_chunks_by_article doesn't return similarity, so we use keyword fallback
    # blended with a semantic search within the full store filtered post-hoc)
    semantic_results = vector_store.search(query_embedding, top_k=max(top_k * 4, 20))
    title_lower = title.lower()
    semantic_map = {
        r["chunk_id"]: r["similarity"]
        for r in semantic_results
        if r.get("metadata", {}).get("article_title", "").lower() == title_lower
    }

    query_terms = _keyword_terms(query)
    scored = []
    for chunk in article_chunks:
        sem_score = semantic_map.get(chunk["chunk_id"], 0.0)
        lex_score = _keyword_overlap_score(query_terms, chunk)
        # Primary: semantic, secondary: lexical boost
        combined = (0.7 * sem_score) + (0.3 * lex_score)
        chunk["similarity"] = round(combined, 4)
        scored.append((combined, chunk))

    scored.sort(key=lambda x: x[0], reverse=True)
    results = [chunk for _, chunk in scored[:top_k] if chunk["similarity"] > 0]

    # If still nothing, return first chunks from the article
    if not results:
        results = article_chunks[:top_k]

    return {
        "chunks": results,
        "disambiguation": None,
        "fallback_used": False,
    }


def _get_title_ranked_chunks(query: str, wiki_results: list, top_k: int) -> list:
    """
    Pull chunks from candidate Wikipedia titles and rank them by query keyword overlap.
    This keeps fallback retrieval aligned with the user's topic even when vector scores are noisy.
    """
    query_terms = _keyword_terms(query)
    if not query_terms:
        return []

    candidates = []
    seen_ids = set()

    for item in wiki_results:
        title = item.get("title", "").strip()
        if not title:
            continue
        for chunk in vector_store.get_chunks_by_article(title, limit=18):
            chunk_id = chunk.get("chunk_id")
            if not chunk_id or chunk_id in seen_ids:
                continue
            seen_ids.add(chunk_id)
            score = _keyword_overlap_score(query_terms, chunk)
            if score > 0:
                chunk["similarity"] = max(chunk.get("similarity", 0.0), min(0.99, score))
                candidates.append((score, chunk))

    candidates.sort(key=lambda x: x[0], reverse=True)
    return [chunk for _, chunk in candidates[:top_k]]


def _keyword_terms(text: str) -> set:
    tokens = re.findall(r"\b[a-zA-Z0-9]{3,}\b", text.lower())
    stopwords = {
        "about", "after", "also", "among", "been", "being", "from", "have", "into",
        "just", "many", "most", "over", "than", "that", "their", "there", "these",
        "this", "those", "what", "when", "where", "which", "who", "with", "would",
        "your", "tell", "main", "please", "explain", "give",
    }
    return {t for t in tokens if t not in stopwords}


def _keyword_overlap_score(query_terms: set, chunk: dict) -> float:
    text = chunk.get("text", "")
    title = chunk.get("metadata", {}).get("article_title", "")
    haystack = f"{title} {text}".lower()
    if not haystack:
        return 0.0
    matches = sum(1 for t in query_terms if t in haystack)
    if matches == 0:
        return 0.0
    return matches / max(1, len(query_terms))
