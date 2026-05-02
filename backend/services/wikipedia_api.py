"""
Wikipedia API Service
Handles fetching, searching, and caching of Wikipedia articles.
"""

import re
import time
import logging
import requests
from typing import Optional
from cachetools import TTLCache

import config

logger = logging.getLogger(__name__)

# ── Article Cache (TTL = 24 hours) ──────────────────────────
_article_cache = TTLCache(maxsize=config.CACHE_MAX_SIZE, ttl=config.CACHE_TTL_SECONDS)

# Default request headers
_HEADERS = {
    "User-Agent": config.WIKIPEDIA_USER_AGENT
}


def fetch_article(title: str) -> Optional[dict]:
    """
    Fetch a Wikipedia article's full plaintext extract.
    Returns dict with: title, url, last_modified, raw_text, or None if not found.
    Uses TTL cache to avoid redundant API calls.
    """
    cache_key = title.lower().strip()

    # Check cache first
    if cache_key in _article_cache:
        logger.info(f"Cache hit for article: {title}")
        return _article_cache[cache_key]

    logger.info(f"Fetching article from Wikipedia: {title}")

    params = {
        "action": "query",
        "format": "json",
        "titles": title,
        "prop": "extracts|info",
        "explaintext": True,
        "inprop": "url",
        "redirects": 1,
    }

    try:
        response = _make_request(params)
        if not response:
            return None

        data = response.json()
        pages = data.get("query", {}).get("pages", {})

        for page_id, page in pages.items():
            # Page not found
            if page_id == "-1":
                logger.warning(f"Article not found: {title}")
                return None

            extract = page.get("extract", "")
            if not extract or len(extract.strip()) < 50:
                logger.warning(f"Article is a stub or empty: {title}")

            article = {
                "title": page.get("title", title),
                "url": page.get("fullurl", f"{config.WIKIPEDIA_BASE_URL}{title.replace(' ', '_')}"),
                "last_modified": page.get("touched", ""),
                "raw_text": extract,
                "page_id": page_id,
            }

            # Cache it
            _article_cache[cache_key] = article
            return article

    except Exception as e:
        logger.error(f"Error fetching article '{title}': {e}")
        return None

    return None


def search_articles(query: str, limit: int = 5) -> list:
    """
    Search Wikipedia for article titles matching a query.
    Uses the opensearch API for fast title suggestions.
    Returns list of dicts: [{title, url, description}]
    """
    normalized_query = _normalize_query(query)
    search_terms = [query]
    if normalized_query and normalized_query.lower() != query.lower():
        search_terms.append(normalized_query)

    aggregated = []
    seen_titles = set()

    for term in search_terms:
        # Strategy 1: OpenSearch (fast title lookup)
        opensearch_results = _search_opensearch(term, limit=limit)
        for item in opensearch_results:
            key = item["title"].strip().lower()
            if key and key not in seen_titles:
                seen_titles.add(key)
                aggregated.append(item)
                if len(aggregated) >= limit:
                    return aggregated

        # Strategy 2: MediaWiki full-text search (handles natural language better)
        fulltext_results = _search_fulltext(term, limit=limit)
        for item in fulltext_results:
            key = item["title"].strip().lower()
            if key and key not in seen_titles:
                seen_titles.add(key)
                aggregated.append(item)
                if len(aggregated) >= limit:
                    return aggregated

    return aggregated


def get_suggestions(prefix: str, limit: int = 8) -> list:
    """
    Get autocomplete suggestions for a search prefix.
    Returns list of title strings.
    """
    params = {
        "action": "opensearch",
        "format": "json",
        "search": prefix,
        "limit": limit,
        "namespace": 0,
    }

    try:
        response = _make_request(params)
        if not response:
            return []

        data = response.json()
        if len(data) >= 2:
            return data[1]
    except Exception as e:
        logger.error(f"Error getting suggestions for '{prefix}': {e}")

    return []


def check_disambiguation(title: str) -> Optional[list]:
    """
    Check if a title leads to a disambiguation page.
    If so, return a list of possible article titles.
    Returns None if it's not a disambiguation page.
    """
    params = {
        "action": "query",
        "format": "json",
        "titles": title,
        "prop": "categories|extracts",
        "cllimit": 50,
        "explaintext": True,
        "redirects": 1,
    }

    try:
        response = _make_request(params)
        if not response:
            return None

        data = response.json()
        pages = data.get("query", {}).get("pages", {})

        for page_id, page in pages.items():
            if page_id == "-1":
                return None

            categories = page.get("categories", [])
            cat_titles = [c.get("title", "").lower() for c in categories]

            # Check if it's a disambiguation page
            is_disambig = any("disambiguation" in ct for ct in cat_titles)

            if is_disambig:
                extract = page.get("extract", "")
                # Parse the disambiguation text to extract linked titles
                options = _parse_disambiguation_options(extract)
                return options

    except Exception as e:
        logger.error(f"Error checking disambiguation for '{title}': {e}")

    return None


def _parse_disambiguation_options(text: str) -> list:
    """
    Parse disambiguation page text to extract possible article options.
    Looks for lines that seem like article references.
    """
    options = []
    lines = text.split("\n")

    for line in lines:
        line = line.strip()
        if not line or line.startswith("=="):
            continue
        # Disambiguation pages typically list items as short descriptions
        if len(line) > 10 and len(line) < 300:
            # Extract what looks like an article title (text before comma or dash)
            match = re.match(r'^([^,\-–—]+)', line)
            if match:
                option = match.group(1).strip()
                if len(option) > 2 and option not in options:
                    options.append(option)

    return options[:10]  # Limit to 10 options


def _search_opensearch(query: str, limit: int = 5) -> list:
    """Search Wikipedia using the OpenSearch endpoint."""
    params = {
        "action": "opensearch",
        "format": "json",
        "search": query,
        "limit": limit,
        "namespace": 0,
    }

    try:
        response = _make_request(params)
        if not response:
            return []

        data = response.json()
        if len(data) < 4:
            return []

        titles = data[1]
        descriptions = data[2]
        urls = data[3]
        results = []
        for i in range(len(titles)):
            results.append({
                "title": titles[i],
                "description": descriptions[i] if i < len(descriptions) else "",
                "url": urls[i] if i < len(urls) else "",
            })
        return results
    except Exception as e:
        logger.error(f"OpenSearch failed for '{query}': {e}")
        return []


def _search_fulltext(query: str, limit: int = 5) -> list:
    """Search Wikipedia using MediaWiki's full-text search."""
    params = {
        "action": "query",
        "format": "json",
        "list": "search",
        "srsearch": query,
        "srlimit": limit,
        "srnamespace": 0,
    }

    try:
        response = _make_request(params)
        if not response:
            return []

        data = response.json()
        search_results = data.get("query", {}).get("search", [])
        results = []
        for item in search_results:
            title = item.get("title", "").strip()
            if not title:
                continue
            results.append({
                "title": title,
                "description": re.sub(r"<.*?>", "", item.get("snippet", "")),
                "url": f"{config.WIKIPEDIA_BASE_URL}{title.replace(' ', '_')}",
            })
        return results
    except Exception as e:
        logger.error(f"Full-text search failed for '{query}': {e}")
        return []


def _normalize_query(query: str) -> str:
    """
    Convert natural-language questions into cleaner search terms.
    Example: 'Who was Marie Curie and what did she discover?'
    -> 'marie curie discover'
    """
    cleaned = re.sub(r"[^\w\s]", " ", query.lower())
    tokens = [t for t in cleaned.split() if t]
    if not tokens:
        return query.strip()

    stopwords = {
        "a", "an", "and", "are", "did", "does", "do", "for", "from", "how",
        "in", "is", "it", "of", "on", "or", "that", "the", "to", "was",
        "were", "what", "when", "where", "which", "who", "why", "with",
    }
    filtered = [t for t in tokens if t not in stopwords]
    if not filtered:
        return query.strip()

    # Keep terms concise for better title matching
    return " ".join(filtered[:8])


def _make_request(params: dict, max_retries: int = 3) -> Optional[requests.Response]:
    """
    Make a request to the Wikipedia API with retry and exponential backoff.
    """
    for attempt in range(max_retries):
        try:
            response = requests.get(
                config.WIKIPEDIA_API_URL,
                params=params,
                headers=_HEADERS,
                timeout=10,
            )
            response.raise_for_status()
            return response
        except requests.exceptions.RequestException as e:
            wait_time = 2 ** attempt
            logger.warning(f"Wikipedia API request failed (attempt {attempt + 1}/{max_retries}): {e}")
            if attempt < max_retries - 1:
                time.sleep(wait_time)
            else:
                logger.error(f"All retries exhausted for Wikipedia API request")
                return None
    return None
