/**
 * WikiRAG — API Client
 * Handles all communication with the backend.
 * Supports AbortController for cancellation and deep search mode.
 */

const WikiAPI = (() => {
    const BASE_URL = window.location.origin;

    // Session management
    let sessionId = localStorage.getItem('wikirag_session_id') || null;

    // Active request abort controller
    let _abortController = null;

    function getSessionId() {
        return sessionId;
    }

    function setSessionId(id) {
        sessionId = id;
        localStorage.setItem('wikirag_session_id', id);
    }

    function newSession() {
        sessionId = null;
        localStorage.removeItem('wikirag_session_id');
    }

    /**
     * Send a query and return an SSE stream reader.
     * @param {string} queryText - The question
     * @param {Object} options - { title, temperature, topK, deepSearch }
     * @returns {Response}
     */
    async function query(queryText, options = {}) {
        // Cancel any previous in-flight request
        abort();

        _abortController = new AbortController();

        const body = {
            query: queryText,
            session_id: sessionId,
            temperature: options.temperature || 0.0,
            top_k: options.deepSearch ? 10 : (options.topK || 5),
        };

        if (options.title) {
            body.title = options.title;
        }

        const response = await fetch(`${BASE_URL}/api/query`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: _abortController.signal,
        });

        if (!response.ok) {
            throw new Error(`API Error: ${response.status} ${response.statusText}`);
        }

        return response;
    }

    /**
     * Abort the current in-flight query request.
     */
    function abort() {
        if (_abortController) {
            _abortController.abort();
            _abortController = null;
        }
    }

    /**
     * Check if there's an active request that can be aborted.
     */
    function isRequestActive() {
        return _abortController !== null && !_abortController.signal.aborted;
    }

    /**
     * Get autocomplete suggestions.
     */
    async function suggest(prefix) {
        if (!prefix || prefix.length < 2) return [];

        try {
            const response = await fetch(`${BASE_URL}/api/suggest?prefix=${encodeURIComponent(prefix)}`);
            if (!response.ok) return [];
            const data = await response.json();
            return data.suggestions || [];
        } catch (e) {
            console.warn('Suggest error:', e);
            return [];
        }
    }

    /**
     * Send user feedback for an answer.
     */
    async function sendFeedback(queryText, feedback, comment = '') {
        try {
            await fetch(`${BASE_URL}/api/feedback`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ query: queryText, feedback, comment }),
            });
        } catch (e) {
            console.warn('Feedback error:', e);
        }
    }

    /**
     * Health check.
     */
    async function healthCheck() {
        try {
            const response = await fetch(`${BASE_URL}/api/health`);
            return await response.json();
        } catch (e) {
            return { status: 'error', message: e.message };
        }
    }

    return {
        getSessionId,
        setSessionId,
        newSession,
        query,
        abort,
        isRequestActive,
        suggest,
        sendFeedback,
        healthCheck,
    };
})();
