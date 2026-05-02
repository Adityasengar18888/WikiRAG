"""
Pydantic Models / Schemas
Request and response models for the WikiRAG API.
"""

from typing import Optional
from pydantic import BaseModel, Field


class QueryRequest(BaseModel):
    """Request body for the /api/query endpoint."""
    query: str = Field(..., min_length=1, max_length=1000, description="User's question")
    session_id: Optional[str] = Field(None, description="Session ID for conversation continuity")
    temperature: Optional[float] = Field(0.0, ge=0.0, le=1.0, description="LLM temperature")
    top_k: Optional[int] = Field(5, ge=1, le=10, description="Number of chunks to retrieve")
    title: Optional[str] = Field(None, description="Specific article title (for disambiguation)")


class Source(BaseModel):
    """A source citation from a Wikipedia article."""
    chunk_id: str
    title: str
    section: str = ""
    url: str
    snippet: str
    relevance_score: float = 0.0


class QueryResponse(BaseModel):
    """Full response for the /api/query endpoint (non-streaming)."""
    answer: str
    sources: list[Source] = []
    citations: dict = {}
    session_id: str
    fallback_used: bool = False
    latency_ms: int = 0


class SuggestResponse(BaseModel):
    """Response for the /api/suggest endpoint."""
    suggestions: list[str] = []


class DisambiguationOption(BaseModel):
    """A single disambiguation option."""
    title: str
    description: str = ""


class HealthResponse(BaseModel):
    """Response for the /api/health endpoint."""
    status: str = "ok"
    vector_store_chunks: int = 0
    active_sessions: int = 0
