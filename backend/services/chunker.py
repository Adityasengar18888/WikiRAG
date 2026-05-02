"""
Article Chunking Service
Splits Wikipedia articles into overlapping chunks with metadata preservation.
"""

import re
import uuid
import logging
from typing import Optional

import config

logger = logging.getLogger(__name__)


def chunk_article(raw_text: str, title: str, url: str) -> list:
    """
    Split a Wikipedia article into overlapping chunks.
    Each chunk preserves its section header as metadata.

    Args:
        raw_text: Full plaintext of the Wikipedia article
        title: Article title
        url: Article URL

    Returns:
        List of chunk dicts with: chunk_id, article_title, section_title, text, url, start_char
    """
    if not raw_text or not raw_text.strip():
        logger.warning(f"Empty text for article: {title}")
        return []

    # Parse sections from the raw text
    sections = _parse_sections(raw_text)

    chunks = []

    for section_title, section_text in sections:
        if not section_text.strip():
            continue

        # If section is short enough, keep as single chunk
        if len(section_text) <= config.CHUNK_SIZE_CHARS:
            chunk_text = section_text.strip()
            if len(chunk_text) > 20:  # Skip very tiny chunks
                chunks.append(_make_chunk(chunk_text, title, section_title, url, 0))
        else:
            # Split into overlapping chunks
            section_chunks = _split_with_overlap(
                section_text,
                config.CHUNK_SIZE_CHARS,
                config.CHUNK_OVERLAP_CHARS,
            )
            for i, (chunk_text, start_char) in enumerate(section_chunks):
                if len(chunk_text.strip()) > 20:
                    chunks.append(_make_chunk(
                        chunk_text.strip(), title, section_title, url, start_char
                    ))

    # Handle edge case: article is a stub (very short)
    if not chunks and raw_text.strip():
        logger.info(f"Article '{title}' is very short, using as single chunk")
        chunks.append(_make_chunk(raw_text.strip(), title, "Introduction", url, 0))

    logger.info(f"Chunked '{title}' into {len(chunks)} chunks")
    return chunks


def _parse_sections(text: str) -> list:
    """
    Parse Wikipedia plaintext into sections based on == headings ==.
    Returns list of (section_title, section_text) tuples.
    """
    # Wikipedia API plaintext uses == Section == format
    section_pattern = re.compile(r'^(={2,})\s*(.+?)\s*\1\s*$', re.MULTILINE)

    sections = []
    last_end = 0
    last_title = "Introduction"

    for match in section_pattern.finditer(text):
        # Text before this heading belongs to the previous section
        section_text = text[last_end:match.start()]
        if section_text.strip():
            sections.append((last_title, section_text))

        last_title = match.group(2).strip()
        last_end = match.end()

    # Don't forget the last section
    remaining = text[last_end:]
    if remaining.strip():
        sections.append((last_title, remaining))

    # If no sections found, treat entire text as Introduction
    if not sections:
        sections.append(("Introduction", text))

    return sections


def _split_with_overlap(text: str, chunk_size: int, overlap: int) -> list:
    """
    Split text into chunks of approximately chunk_size characters
    with overlap characters overlapping between consecutive chunks.
    Tries to split at sentence boundaries for cleaner chunks.

    Returns list of (chunk_text, start_char) tuples.
    """
    chunks = []
    start = 0
    text_len = len(text)

    while start < text_len:
        end = min(start + chunk_size, text_len)

        # Try to find a sentence boundary near the end
        if end < text_len:
            # Look for sentence-ending punctuation followed by space
            boundary = _find_sentence_boundary(text, end - 100, end + 50)
            if boundary > start + (chunk_size // 2):
                end = boundary

        chunk_text = text[start:end]
        chunks.append((chunk_text, start))

        # Move start forward by (chunk_size - overlap)
        start = end - overlap
        if start <= chunks[-1][1]:
            start = end  # Prevent infinite loops

    return chunks


def _find_sentence_boundary(text: str, search_start: int, search_end: int) -> int:
    """
    Find the best sentence boundary between search_start and search_end.
    Returns the character index of the best split point.
    """
    search_start = max(0, search_start)
    search_end = min(len(text), search_end)

    snippet = text[search_start:search_end]

    # Look for sentence-ending patterns: ". ", "! ", "? ", or newline
    best = -1
    for pattern in ['. ', '! ', '? ', '.\n', '!\n', '?\n', '\n\n']:
        idx = snippet.rfind(pattern)
        if idx > best:
            best = idx

    if best >= 0:
        return search_start + best + 2  # +2 to include the period and space

    # Fallback: split at last space
    space_idx = snippet.rfind(' ')
    if space_idx >= 0:
        return search_start + space_idx + 1

    return search_end


def _make_chunk(text: str, article_title: str, section_title: str,
                url: str, start_char: int) -> dict:
    """Create a chunk dictionary with all required metadata."""
    return {
        "chunk_id": str(uuid.uuid4()),
        "article_title": article_title,
        "section_title": section_title,
        "text": text,
        "url": url,
        "start_char": start_char,
    }
