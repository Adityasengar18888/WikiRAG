"""
WikiRAG — Main FastAPI Application
Wikipedia RAG System with streaming responses and citation support.
"""

import json
import re
import time
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import StreamingResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware

import config
from models.schemas import QueryRequest, HealthResponse, SuggestResponse
from services import retriever, generator, session, vector_store, wikipedia_api

# ── Logging Setup ───────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("wikirag")


# ── Lifespan (startup/shutdown) ─────────────────────────────
@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application startup and shutdown events."""
    logger.info("=" * 60)
    logger.info("🚀 WikiRAG starting up...")
    logger.info(f"   LLM Model: {config.GEMINI_GENERATION_MODEL}")
    logger.info(f"   Embedding Model: {config.GEMINI_EMBEDDING_MODEL}")
    logger.info(f"   Vector Store: {config.CHROMA_PERSIST_DIR}")

    # Initialize vector store to check health
    stats = vector_store.get_stats()
    logger.info(f"   Stored Chunks: {stats['total_chunks']}")
    logger.info("=" * 60)

    yield  # App runs here

    logger.info("WikiRAG shutting down...")
    session.cleanup_expired()


# ── FastAPI App ─────────────────────────────────────────────
app = FastAPI(
    title="WikiRAG",
    description="Wikipedia RAG System — Get cited, factual answers from Wikipedia",
    version="1.0.0",
    lifespan=lifespan,
)

# CORS (allow frontend)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ── API Endpoints ──────────────────────────────────────────

@app.post("/api/query")
async def query_endpoint(request: QueryRequest):
    """
    Main RAG query endpoint with Server-Sent Events streaming.
    Returns SSE stream with: token, sources, disambiguation, done, error events.
    """
    start_time = time.time()

    # Get or create session
    session_id = session.get_or_create_session(request.session_id)
    history = session.get_history(session_id)

    logger.info(f"Query: {request.query[:80]}... (session={session_id[:8]})")

    async def event_stream():
        try:
            # Step 1: Retrieve relevant chunks
            if request.title:
                # User selected a specific article (after disambiguation)
                retrieval = retriever.retrieve_for_title(
                    request.title, request.query, top_k=request.top_k
                )
            else:
                retrieval = retriever.retrieve(
                    request.query, top_k=request.top_k
                )

            chunks = retrieval["chunks"]
            disambiguation = retrieval.get("disambiguation")

            # Handle disambiguation
            if disambiguation:
                yield _sse_event("disambiguation", {
                    "options": disambiguation,
                    "message": "Your query is ambiguous. Please select a specific topic:",
                })
                yield _sse_event("done", {"session_id": session_id})
                return

            # No chunks found
            if not chunks:
                yield _sse_event("token", {
                    "text": "I couldn't find any relevant Wikipedia articles for your question. "
                            "Please try rephrasing your query or being more specific."
                })
                yield _sse_event("done", {"session_id": session_id})
                return

            # Step 2: Send sources
            sources = []
            for i, chunk in enumerate(chunks):
                metadata = chunk.get("metadata", {})
                sources.append({
                    "id": i + 1,
                    "chunk_id": chunk.get("chunk_id", ""),
                    "title": metadata.get("article_title", "Unknown"),
                    "section": metadata.get("section_title", ""),
                    "url": metadata.get("url", ""),
                    "snippet": chunk.get("text", "")[:300],
                    "relevance_score": chunk.get("similarity", 0),
                })

            yield _sse_event("sources", sources)

            # Step 3: Stream LLM response
            full_answer = []
            for text_chunk in generator.generate_answer_stream(
                request.query, chunks, history
            ):
                full_answer.append(text_chunk)
                yield _sse_event("token", {"text": text_chunk})

            answer_text = "".join(full_answer)

            # Step 4: Extract citations
            citations = generator.extract_citations(answer_text, chunks)

            # Step 5: Save to session history
            session.add_exchange(session_id, request.query, answer_text)

            # Step 6: Generate follow-up suggestions
            followups = _generate_followups(chunks)

            # Step 7: Calculate latency and send done event
            latency_ms = int((time.time() - start_time) * 1000)
            logger.info(f"Response generated in {latency_ms}ms")

            yield _sse_event("done", {
                "session_id": session_id,
                "citations": citations,
                "latency_ms": latency_ms,
                "fallback_used": retrieval.get("fallback_used", False),
                "suggested_followups": followups,
            })

        except Exception as e:
            logger.error(f"Error in query pipeline: {e}", exc_info=True)
            error_msg = str(e)
            retry_after = _extract_retry_seconds(error_msg)
            yield _sse_event("error", {
                "message": f"An error occurred: {error_msg}",
                "retry_after": retry_after,
            })

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/suggest")
async def suggest_endpoint(prefix: str = ""):
    """Get Wikipedia article title suggestions for autocomplete."""
    if not prefix or len(prefix) < 2:
        return SuggestResponse(suggestions=[])

    suggestions = wikipedia_api.get_suggestions(prefix, limit=8)
    return SuggestResponse(suggestions=suggestions)


@app.get("/api/health")
async def health_endpoint():
    """Health check with system statistics."""
    stats = vector_store.get_stats()
    return HealthResponse(
        status="ok",
        vector_store_chunks=stats["total_chunks"],
        active_sessions=session.get_session_count(),
    )


@app.get("/api/sources/{chunk_id}")
async def source_detail_endpoint(chunk_id: str):
    """Get full details of a specific source chunk."""
    chunk = vector_store.get_chunk_by_id(chunk_id)
    if not chunk:
        raise HTTPException(status_code=404, detail="Chunk not found")
    return chunk


@app.post("/api/feedback")
async def feedback_endpoint(request: Request):
    """Record user feedback (thumbs up/down) for an answer."""
    body = await request.json()
    query = body.get("query", "")
    feedback = body.get("feedback", "")  # "up" or "down"
    comment = body.get("comment", "")

    logger.info(f"Feedback: {feedback} for query: {query[:50]}... comment: {comment}")

    # In production, this would go to a database
    return {"status": "recorded"}


# ── Helpers ─────────────────────────────────────────────────

def _sse_event(event_type: str, data) -> str:
    """Format a Server-Sent Event string."""
    json_data = json.dumps(data, ensure_ascii=False)
    return f"event: {event_type}\ndata: {json_data}\n\n"


def _extract_retry_seconds(error_text: str):
    """Extract retry delay seconds from error text."""
    match = re.search(r"retryDelay['\"]?\s*:\s*['\"](\d+(?:\.\d+)?)s['\"]", error_text)
    if match:
        try:
            return int(float(match.group(1)))
        except ValueError:
            pass
    match2 = re.search(r"(\d+)\s*seconds?", error_text)
    if match2:
        return int(match2.group(1))
    return None


def _generate_followups(chunks: list) -> list:
    """Generate follow-up question suggestions from source chunk metadata."""
    titles = set()
    sections = set()
    for chunk in chunks:
        meta = chunk.get("metadata", {})
        t = meta.get("article_title", "")
        s = meta.get("section_title", "")
        if t:
            titles.add(t)
        if s and s.lower() not in ("introduction", "overview", "summary", ""):
            sections.add(s)

    followups = []
    title_list = list(titles)[:3]
    section_list = list(sections)[:3]

    if title_list:
        followups.append(f"Tell me more about {title_list[0]}")
    if section_list:
        followups.append(f"What about the {section_list[0]} aspect?")
    if len(title_list) > 1:
        followups.append(f"How does {title_list[1]} relate to this?")

    return followups[:3]


# ── Static Files (Frontend) ────────────────────────────────
import os
if os.path.isdir(config.FRONTEND_DIR):
    from fastapi.responses import FileResponse

    @app.get("/")
    async def serve_frontend():
        return FileResponse(os.path.join(config.FRONTEND_DIR, "index.html"))

    app.mount("/", StaticFiles(directory=config.FRONTEND_DIR), name="frontend")


# ── Run ─────────────────────────────────────────────────────
if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "main:app",
        host=config.HOST,
        port=config.PORT,
        reload=True,
    )
