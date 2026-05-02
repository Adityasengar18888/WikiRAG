"""
Session Service
Manages conversation memory for follow-up questions.
"""

import time
import uuid
import logging
from typing import Optional

import config

logger = logging.getLogger(__name__)

# ── In-Memory Session Store ─────────────────────────────────
# session_id → { history: [{query, answer}], last_active: timestamp }
_sessions: dict = {}


def get_or_create_session(session_id: Optional[str] = None) -> str:
    """
    Get an existing session or create a new one.
    Returns the session_id.
    """
    if session_id and session_id in _sessions:
        _sessions[session_id]["last_active"] = time.time()
        return session_id

    # Create new session
    new_id = session_id or str(uuid.uuid4())
    _sessions[new_id] = {
        "history": [],
        "last_active": time.time(),
    }
    logger.info(f"Created new session: {new_id}")
    return new_id


def get_history(session_id: str) -> list:
    """
    Get conversation history for a session.
    Returns the last N Q&A pairs (configured by SESSION_MAX_HISTORY).
    """
    if session_id not in _sessions:
        return []

    history = _sessions[session_id]["history"]
    return history[-config.SESSION_MAX_HISTORY:]


def add_exchange(session_id: str, query: str, answer: str):
    """
    Add a Q&A exchange to the session history.
    """
    if session_id not in _sessions:
        get_or_create_session(session_id)

    _sessions[session_id]["history"].append({
        "query": query,
        "answer": answer,
    })
    _sessions[session_id]["last_active"] = time.time()

    # Trim to max history * 2 (keep some buffer)
    max_keep = config.SESSION_MAX_HISTORY * 2
    if len(_sessions[session_id]["history"]) > max_keep:
        _sessions[session_id]["history"] = _sessions[session_id]["history"][-max_keep:]


def cleanup_expired():
    """
    Remove sessions that have been inactive beyond the TTL.
    Should be called periodically.
    """
    now = time.time()
    expired = [
        sid for sid, data in _sessions.items()
        if now - data["last_active"] > config.SESSION_TTL_SECONDS
    ]

    for sid in expired:
        del _sessions[sid]

    if expired:
        logger.info(f"Cleaned up {len(expired)} expired sessions")

    return len(expired)


def get_session_count() -> int:
    """Get the number of active sessions."""
    return len(_sessions)
