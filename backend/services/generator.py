"""
Generator Service
Constructs prompts and generates cited answers using Gemini LLM with streaming.
"""

import re
import logging
import time
from typing import Optional
from google import genai
from google.genai import types

import config

logger = logging.getLogger(__name__)

# ── Gemini Client (lazy init) ───────────────────────────────
_client: Optional[genai.Client] = None

# ── System Prompt ───────────────────────────────────────────
SYSTEM_PROMPT = """You are WikiRAG, a helpful assistant that answers questions STRICTLY using the provided Wikipedia excerpts.

RULES:
1. ONLY use information from the provided excerpts to answer. Do NOT use any external knowledge.
2. If the answer is not found in the excerpts, say: "I don't have enough information from Wikipedia to answer this question."
3. Cite your sources using bracketed numbers like [1], [2], etc., matching the excerpt index.
4. Be concise but thorough. Provide context where helpful.
5. If excerpts contain contradictory information, acknowledge both perspectives.
6. Format your response using markdown for readability (bold, lists, etc.).
7. Never fabricate or hallucinate information not present in the excerpts."""


def _get_client() -> genai.Client:
    """Get or initialize the Gemini client."""
    global _client
    if _client is None:
        if not config.GEMINI_API_KEY:
            raise ValueError("GEMINI_API_KEY is not set.")
        _client = genai.Client(api_key=config.GEMINI_API_KEY)
        logger.info("Gemini client initialized for generation")
    return _client


def build_prompt(query: str, chunks: list, history: list = None) -> str:
    """
    Build the full user prompt with numbered excerpts and conversation history.

    Args:
        query: User's question
        chunks: List of retrieved chunk results from retriever
        history: Optional list of previous Q&A pairs

    Returns:
        Formatted prompt string
    """
    parts = []

    # Add conversation history for context
    if history:
        parts.append("=== Previous Conversation ===")
        for h in history:
            parts.append(f"User: {h['query']}")
            parts.append(f"Assistant: {h['answer'][:500]}...")
        parts.append("")

    # Add numbered excerpts
    parts.append("=== Wikipedia Excerpts ===")
    for i, chunk in enumerate(chunks, 1):
        metadata = chunk.get("metadata", {})
        title = metadata.get("article_title", "Unknown")
        section = metadata.get("section_title", "")
        url = metadata.get("url", "")
        similarity = chunk.get("similarity", 0)

        header = f'Excerpt {i} (from "{title}"'
        if section:
            header += f' > {section}'
        header += f' — {url})'
        header += f' [relevance: {similarity:.0%}]'

        parts.append(header)
        parts.append(chunk.get("text", ""))
        parts.append("")

    parts.append(f"=== Question ===")
    parts.append(query)
    parts.append("")
    parts.append("Answer (with [n] citations):")

    return "\n".join(parts)


def generate_answer_stream(query: str, chunks: list, history: list = None):
    """
    Generate a streaming answer using Gemini.
    Yields text chunks as they are generated.

    Args:
        query: User's question
        chunks: Retrieved chunk results
        history: Optional conversation history

    Yields:
        Text strings (tokens/chunks from the LLM)
    """
    client = _get_client()
    prompt = build_prompt(query, chunks, history)

    logger.info(f"Generating answer for: {query[:80]}...")

    max_attempts = 2
    for attempt in range(max_attempts):
        try:
            response_stream = client.models.generate_content_stream(
                model=config.GEMINI_GENERATION_MODEL,
                contents=prompt,
                config=types.GenerateContentConfig(
                    system_instruction=SYSTEM_PROMPT,
                    temperature=config.GEMINI_TEMPERATURE,
                    max_output_tokens=2048,
                ),
            )

            for chunk in response_stream:
                if chunk.text:
                    yield chunk.text
            return

        except Exception as e:
            error_text = str(e)
            logger.error(
                f"Error generating answer (attempt {attempt + 1}/{max_attempts}): {error_text}"
            )

            # Handle retryable quota/rate-limit responses once.
            if "RESOURCE_EXHAUSTED" in error_text and attempt < max_attempts - 1:
                retry_seconds = _extract_retry_seconds(error_text)
                if retry_seconds and retry_seconds <= 8:
                    logger.info(f"Retrying generation after {retry_seconds:.1f}s")
                    time.sleep(retry_seconds)
                    continue

            yield _friendly_generation_error(error_text, query, chunks)
            return


def generate_answer(query: str, chunks: list, history: list = None) -> str:
    """
    Generate a complete (non-streaming) answer. Used for testing.

    Returns:
        Complete answer string
    """
    parts = []
    for text in generate_answer_stream(query, chunks, history):
        parts.append(text)
    return "".join(parts)


def extract_citations(answer: str, chunks: list) -> dict:
    """
    Extract citation references from the answer and map them to source chunks.

    Args:
        answer: Generated answer text
        chunks: Retrieved chunks used for generation

    Returns:
        Dict mapping citation number (str) to source info
    """
    citations = {}

    # Find all [n] patterns in the answer
    citation_pattern = re.compile(r'\[(\d+)\]')
    found_citations = set(citation_pattern.findall(answer))

    for num_str in found_citations:
        idx = int(num_str) - 1  # Convert to 0-indexed
        if 0 <= idx < len(chunks):
            chunk = chunks[idx]
            metadata = chunk.get("metadata", {})
            citations[num_str] = {
                "chunk_id": chunk.get("chunk_id", ""),
                "title": metadata.get("article_title", "Unknown"),
                "section": metadata.get("section_title", ""),
                "url": metadata.get("url", ""),
                "snippet": chunk.get("text", "")[:200] + "...",
                "similarity": chunk.get("similarity", 0),
            }

    return citations


def validate_answer(answer: str, chunks: list) -> bool:
    """
    Basic validation: check that the answer doesn't appear to hallucinate.
    Verifies that cited numbers correspond to actual chunks.

    Returns:
        True if answer appears valid, False if suspicious
    """
    citation_pattern = re.compile(r'\[(\d+)\]')
    found = citation_pattern.findall(answer)

    for num_str in found:
        idx = int(num_str) - 1
        if idx < 0 or idx >= len(chunks):
            logger.warning(f"Invalid citation [{num_str}] - no corresponding chunk")
            return False

    return True


def _extract_retry_seconds(error_text: str) -> Optional[float]:
    """Extract retry delay seconds from Gemini error text, if present."""
    # Matches values like "retryDelay': '52s'" or '"retryDelay": "52.4s"'
    match = re.search(r"retryDelay['\"]?\s*:\s*['\"](\d+(?:\.\d+)?)s['\"]", error_text)
    if not match:
        return None
    try:
        return float(match.group(1))
    except ValueError:
        return None


def _friendly_generation_error(error_text: str, query: str, chunks: list) -> str:
    """Convert raw provider exceptions into concise user-facing messages."""
    if "RESOURCE_EXHAUSTED" in error_text or "quota" in error_text.lower():
        retry_seconds = _extract_retry_seconds(error_text)
        retry_note = ""
        if retry_seconds:
            retry_note = f" Please retry in about {int(round(retry_seconds))} seconds."
        fallback = _build_extractive_fallback(query, chunks)
        return (
            "\n\n⚠️ I found relevant sources, but answer generation is temporarily unavailable "
            "because the Gemini API quota/rate limit was exceeded."
            f"{retry_note}\n\n"
            "Here is a best-effort fallback from the retrieved excerpts:\n\n"
            f"{fallback}"
        )

    return (
        "\n\n⚠️ I found relevant sources, but an unexpected error occurred while generating "
        "the final answer. Please try again."
    )


def _build_extractive_fallback(query: str, chunks: list) -> str:
    """
    Build a simple extractive fallback response from top retrieved chunks.
    This keeps the app useful when the LLM is unavailable.
    """
    if not chunks:
        return "I could not build a fallback answer because no source excerpts were retrieved."

    lines = [f"Question: {query}", ""]
    max_items = min(3, len(chunks))
    for i in range(max_items):
        text = chunks[i].get("text", "").strip()
        if not text:
            continue
        compact = " ".join(text.split())
        snippet = compact[:420]
        if len(compact) > 420:
            snippet += "..."
        lines.append(f"- {snippet} [{i + 1}]")

    if len(lines) <= 2:
        return "I could not build a fallback answer from the retrieved excerpts."

    lines.append("")
    lines.append(
        "Tip: once quota is available, retry for a cleaner synthesized answer with full reasoning."
    )
    return "\n".join(lines)
