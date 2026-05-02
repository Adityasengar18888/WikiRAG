/**
 * WikiRAG — History Manager
 * Advanced chat history: full storage, topic grouping, search, delete, offline cache.
 */

const HistoryManager = (() => {
    const STORAGE_KEY = 'wikirag_history_v2';
    const OFFLINE_CACHE_KEY = 'wikirag_offline_cache';
    const MAX_ENTRIES = 50;
    const MAX_OFFLINE = 5;

    let allChats = [];
    let filteredChats = [];
    let filterText = '';
    let expandedGroups = new Set();

    // ── Topic keywords for auto-grouping ──────────────────
    const TOPIC_KEYWORDS = {
        'Sports': ['cricket', 'football', 'soccer', 'basketball', 'tennis', 'ipl', 'nba', 'nfl', 'olympics', 'hockey', 'baseball', 'kohli', 'dhoni', 'messi', 'ronaldo', 'athlete', 'goal', 'match', 'tournament', 'championship', 'world cup', 'league', 'batting', 'bowling', 'runs', 'wicket'],
        'Science': ['physics', 'chemistry', 'biology', 'quantum', 'relativity', 'atom', 'molecule', 'evolution', 'dna', 'gene', 'cell', 'experiment', 'theory', 'photon', 'electron', 'entropy', 'gravity', 'force', 'energy', 'thermodynamics', 'particles'],
        'History': ['war', 'revolution', 'empire', 'ancient', 'medieval', 'colonial', 'independence', 'dynasty', 'battle', 'century', 'civilization', 'kingdom', 'treaty', 'napoleon', 'roman', 'greek', 'renaissance'],
        'Technology': ['computer', 'programming', 'algorithm', 'software', 'hardware', 'internet', 'artificial intelligence', 'ai', 'machine learning', 'robotics', 'blockchain', 'crypto', 'digital', 'silicon', 'chip', 'processor'],
        'Geography': ['country', 'continent', 'ocean', 'mountain', 'river', 'climate', 'population', 'capital', 'island', 'desert', 'forest', 'equator', 'hemisphere'],
        'People': ['born', 'died', 'biography', 'life', 'career', 'president', 'prime minister', 'king', 'queen', 'scientist', 'artist', 'inventor', 'curie', 'einstein', 'tesla', 'gandhi', 'nobel'],
        'Arts & Culture': ['music', 'film', 'movie', 'painting', 'sculpture', 'literature', 'novel', 'poetry', 'theatre', 'dance', 'opera', 'symphony', 'album', 'song', 'artist'],
        'Math': ['equation', 'theorem', 'calculus', 'algebra', 'geometry', 'probability', 'statistics', 'number', 'proof', 'mathematical', 'fibonacci', 'prime'],
    };

    function init() {
        allChats = _load();
        expandedGroups = new Set(Object.keys(TOPIC_KEYWORDS));
        expandedGroups.add('Other');
    }

    // ── CRUD Operations ──────────────────────────────────

    /**
     * Save a Q&A pair to history with full content.
     */
    function save(chatId, query, answer, sources = []) {
        const entry = {
            id: chatId,
            query,
            answer,
            answerPreview: answer.substring(0, 200),
            sources: sources.map(s => ({
                title: s.title,
                url: s.url,
                snippet: (s.snippet || '').substring(0, 150),
                relevance_score: s.relevance_score,
            })),
            topic: _detectTopic(query + ' ' + answer),
            timestamp: Date.now(),
        };

        // Update or add
        const idx = allChats.findIndex(h => h.id === chatId);
        if (idx >= 0) {
            allChats[idx] = { ...allChats[idx], ...entry };
        } else {
            allChats.unshift(entry);
        }

        // Cap size
        allChats = allChats.slice(0, MAX_ENTRIES);
        _persist();
        _updateOfflineCache();
    }

    /**
     * Delete a single history entry.
     */
    function deleteEntry(chatId) {
        allChats = allChats.filter(h => h.id !== chatId);
        _persist();
    }

    /**
     * Delete all history.
     */
    function clearAll() {
        allChats = [];
        _persist();
        localStorage.removeItem(OFFLINE_CACHE_KEY);
    }

    /**
     * Get all chats, optionally filtered.
     */
    function getAll(filter = '') {
        filterText = filter.toLowerCase().trim();
        if (!filterText) return allChats;
        return allChats.filter(h =>
            h.query.toLowerCase().includes(filterText) ||
            (h.topic || '').toLowerCase().includes(filterText) ||
            (h.answerPreview || '').toLowerCase().includes(filterText)
        );
    }

    /**
     * Get a specific chat by ID.
     */
    function getById(chatId) {
        return allChats.find(h => h.id === chatId) || null;
    }

    /**
     * Get chats grouped by topic.
     */
    function getGrouped(filter = '') {
        const chats = getAll(filter);
        const groups = {};

        for (const chat of chats) {
            const topic = chat.topic || 'Other';
            if (!groups[topic]) groups[topic] = [];
            groups[topic].push(chat);
        }

        // Sort groups by most recent entry
        const sorted = Object.entries(groups).sort((a, b) => {
            const aTime = Math.max(...a[1].map(c => c.timestamp));
            const bTime = Math.max(...b[1].map(c => c.timestamp));
            return bTime - aTime;
        });

        return sorted;
    }

    function toggleGroup(topic) {
        if (expandedGroups.has(topic)) {
            expandedGroups.delete(topic);
        } else {
            expandedGroups.add(topic);
        }
    }

    function isGroupExpanded(topic) {
        return expandedGroups.has(topic);
    }

    /**
     * Get offline-cached Q&A pairs (last 5).
     */
    function getOfflineCache() {
        try {
            return JSON.parse(localStorage.getItem(OFFLINE_CACHE_KEY) || '[]');
        } catch {
            return [];
        }
    }

    // ── Rendering ────────────────────────────────────────

    /**
     * Render the grouped history sidebar.
     * @param {HTMLElement} container - The sidebar-chats container
     * @param {string} currentChatId - Currently active chat ID
     * @param {Function} onSelect - Callback when a chat is clicked
     * @param {Function} onDelete - Callback when delete is clicked
     */
    function render(container, currentChatId, onSelect, onDelete) {
        if (!container) return;

        const grouped = getGrouped(filterText);

        if (grouped.length === 0 && allChats.length === 0) {
            container.innerHTML = `
                <div class="history-empty">
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
                    </svg>
                    <p>No chat history yet.<br>Start by asking a question!</p>
                </div>`;
            return;
        }

        if (grouped.length === 0 && filterText) {
            container.innerHTML = `
                <div class="history-empty">
                    <p>No results for "${_escapeHtml(filterText)}"</p>
                </div>`;
            return;
        }

        container.innerHTML = grouped.map(([topic, chats]) => {
            const isExpanded = isGroupExpanded(topic);
            const chevron = isExpanded
                ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>'
                : '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>';

            const items = isExpanded ? chats.map(h => {
                const time = _formatTime(h.timestamp);
                const active = h.id === currentChatId ? 'active' : '';
                return `
                    <div class="chat-history-item ${active}" data-chat-id="${h.id}">
                        <div class="chat-history-icon">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
                            </svg>
                        </div>
                        <div class="chat-history-content">
                            <div class="chat-history-title">${_escapeHtml(h.query)}</div>
                            <div class="chat-history-time">${time}</div>
                        </div>
                        <button class="chat-history-delete" data-delete-id="${h.id}" aria-label="Delete chat" title="Delete">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
                            </svg>
                        </button>
                    </div>`;
            }).join('') : '';

            return `
                <div class="history-group">
                    <div class="history-group-header" data-topic="${_escapeHtml(topic)}">
                        ${chevron}
                        <span class="history-group-name">${_escapeHtml(topic)}</span>
                        <span class="history-group-count">${chats.length}</span>
                    </div>
                    <div class="history-group-items ${isExpanded ? 'expanded' : ''}">${items}</div>
                </div>`;
        }).join('');

        // Bind events
        container.querySelectorAll('.history-group-header').forEach(header => {
            header.addEventListener('click', () => {
                const topic = header.getAttribute('data-topic');
                toggleGroup(topic);
                render(container, currentChatId, onSelect, onDelete);
            });
        });

        container.querySelectorAll('.chat-history-item').forEach(item => {
            item.addEventListener('click', (e) => {
                if (e.target.closest('.chat-history-delete')) return;
                const chatId = item.getAttribute('data-chat-id');
                if (onSelect) onSelect(chatId);
            });
        });

        container.querySelectorAll('.chat-history-delete').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const chatId = btn.getAttribute('data-delete-id');
                if (onDelete) onDelete(chatId);
            });
        });
    }

    // ── Topic Detection ──────────────────────────────────

    function _detectTopic(text) {
        const lower = text.toLowerCase();
        let bestTopic = 'Other';
        let bestScore = 0;

        for (const [topic, keywords] of Object.entries(TOPIC_KEYWORDS)) {
            let score = 0;
            for (const kw of keywords) {
                if (lower.includes(kw)) score++;
            }
            if (score > bestScore) {
                bestScore = score;
                bestTopic = topic;
            }
        }

        return bestScore >= 1 ? bestTopic : 'Other';
    }

    // ── Persistence ──────────────────────────────────────

    function _load() {
        try {
            // Try v2 first, then fall back to v1
            const v2 = localStorage.getItem(STORAGE_KEY);
            if (v2) return JSON.parse(v2);

            const v1 = localStorage.getItem('wikirag_history');
            if (v1) {
                const parsed = JSON.parse(v1);
                // Migrate v1 entries
                return parsed.map(h => ({
                    ...h,
                    answerPreview: h.answer || '',
                    answer: h.answer || '',
                    topic: _detectTopic(h.query || ''),
                    sources: [],
                }));
            }
            return [];
        } catch {
            return [];
        }
    }

    function _persist() {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(allChats));
        // Also update v1 key for backward compat
        localStorage.setItem('wikirag_history', JSON.stringify(
            allChats.map(h => ({
                id: h.id,
                query: h.query,
                answer: h.answerPreview || h.answer?.substring(0, 200) || '',
                timestamp: h.timestamp,
            }))
        ));
    }

    function _updateOfflineCache() {
        const cached = allChats.slice(0, MAX_OFFLINE).map(h => ({
            query: h.query,
            answer: h.answer,
            sources: h.sources,
            timestamp: h.timestamp,
        }));
        localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(cached));
    }

    // ── Helpers ──────────────────────────────────────────

    function _formatTime(ts) {
        const now = Date.now();
        const diff = now - ts;
        if (diff < 60000) return 'Just now';
        if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
        if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
        return new Date(ts).toLocaleDateString();
    }

    function _escapeHtml(str) {
        if (!str) return '';
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    return {
        init,
        save,
        deleteEntry,
        clearAll,
        getAll,
        getById,
        getGrouped,
        toggleGroup,
        isGroupExpanded,
        getOfflineCache,
        render,
    };
})();
