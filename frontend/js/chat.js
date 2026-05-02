/**
 * WikiRAG — Chat Interface Manager
 * Handles message rendering, streaming, disambiguation, chat history,
 * copy/regenerate, citation tooltips, stop generating, and follow-ups.
 */

const ChatManager = (() => {
    let isStreaming = false;
    let currentQuery = '';
    let currentChatId = null;
    let currentSources = [];
    let deepSearchEnabled = false;

    const elements = {};

    function init() {
        elements.welcomeScreen = document.getElementById('welcome-screen');
        elements.messagesContainer = document.getElementById('messages-container');
        elements.queryInput = document.getElementById('query-input');
        elements.sendBtn = document.getElementById('send-btn');
        elements.stopBtn = document.getElementById('stop-btn');
        elements.charCount = document.getElementById('char-count');
        elements.statusDot = document.querySelector('.status-dot');
        elements.statusText = document.querySelector('.status-text');
        elements.sidebarChats = document.getElementById('sidebar-chats');
        elements.disambiguationModal = document.getElementById('disambiguation-modal');
        elements.modalOptions = document.getElementById('modal-options');
        elements.modalClose = document.getElementById('modal-close');
        elements.modalDescription = document.getElementById('modal-description');
        elements.suggestionsDropdown = document.getElementById('suggestions-dropdown');
        elements.historySearch = document.getElementById('history-search');
        elements.deepSearchToggle = document.getElementById('deep-search-toggle');

        // Input handlers
        elements.queryInput.addEventListener('input', onInputChange);
        elements.queryInput.addEventListener('keydown', onInputKeydown);
        elements.queryInput.addEventListener('input', autoResizeTextarea);
        elements.sendBtn.addEventListener('click', () => submitQuery());

        // Stop generating
        if (elements.stopBtn) {
            elements.stopBtn.addEventListener('click', stopGenerating);
        }

        // Deep search toggle
        if (elements.deepSearchToggle) {
            elements.deepSearchToggle.addEventListener('change', (e) => {
                deepSearchEnabled = e.target.checked;
            });
        }

        // Example chips
        document.querySelectorAll('.example-chip').forEach(chip => {
            chip.addEventListener('click', () => {
                elements.queryInput.value = chip.getAttribute('data-query');
                onInputChange();
                submitQuery();
            });
        });

        // Modal close
        if (elements.modalClose) {
            elements.modalClose.addEventListener('click', closeDisambiguation);
        }

        // History search
        if (elements.historySearch) {
            elements.historySearch.addEventListener('input', () => {
                renderChatHistory();
            });
        }

        // Suggestions debounce
        let suggestTimer = null;
        elements.queryInput.addEventListener('input', () => {
            clearTimeout(suggestTimer);
            suggestTimer = setTimeout(fetchSuggestions, 300);
        });

        // Citation tooltip (global delegation)
        document.addEventListener('mouseenter', handleCitationHover, true);
        document.addEventListener('mouseleave', hideCitationTooltip, true);

        // Initialize history manager
        HistoryManager.init();
        renderChatHistory();
    }

    // ── Input Handling ─────────────────────────────────────

    function onInputChange() {
        const len = elements.queryInput.value.length;
        elements.charCount.textContent = `${len}/1000`;
        elements.sendBtn.disabled = len === 0 || isStreaming;
    }

    function onInputKeydown(e) {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (!elements.sendBtn.disabled) submitQuery();
        }
    }

    function autoResizeTextarea() {
        const el = elements.queryInput;
        el.style.height = 'auto';
        el.style.height = Math.min(el.scrollHeight, 150) + 'px';
    }

    async function fetchSuggestions() {
        const val = elements.queryInput.value.trim();
        if (val.length < 2 || isStreaming) { hideSuggestions(); return; }
        const suggestions = await WikiAPI.suggest(val);
        suggestions.length > 0 ? showSuggestions(suggestions) : hideSuggestions();
    }

    function showSuggestions(suggestions) {
        const dd = elements.suggestionsDropdown;
        dd.innerHTML = suggestions.map(s =>
            `<div class="suggestion-item">${escapeHtml(s)}</div>`
        ).join('');
        dd.classList.add('active');
        dd.querySelectorAll('.suggestion-item').forEach(item => {
            item.addEventListener('click', () => {
                elements.queryInput.value = item.textContent;
                hideSuggestions();
                onInputChange();
                submitQuery();
            });
        });
    }

    function hideSuggestions() {
        elements.suggestionsDropdown.classList.remove('active');
    }

    // ── Query Submission ─────────────────────────────────

    async function submitQuery(overrideTitle) {
        const query = elements.queryInput.value.trim();
        if (!query || isStreaming) return;

        currentQuery = query;
        isStreaming = true;
        currentSources = [];
        hideSuggestions();

        // UI state
        elements.sendBtn.disabled = true;
        elements.sendBtn.style.display = 'none';
        if (elements.stopBtn) elements.stopBtn.style.display = 'flex';
        elements.queryInput.value = '';
        elements.queryInput.style.height = 'auto';
        elements.charCount.textContent = '0/1000';
        setStatus('loading', 'Searching Wikipedia...');

        // Show messages, hide welcome
        elements.welcomeScreen.style.display = 'none';
        elements.messagesContainer.classList.add('active');

        if (!currentChatId) currentChatId = Date.now().toString();

        addMessage('user', query);
        const skeletonId = addSkeleton();

        // Show source skeleton
        SourcesManager.showSkeleton();

        try {
            const response = await WikiAPI.query(query, {
                title: overrideTitle || undefined,
                deepSearch: deepSearchEnabled,
            });

            removeSkeleton(skeletonId);
            SourcesManager.clear();

            const msgId = addStreamingMessage();

            await StreamHandler.processStream(response, {
                onToken: (text) => {
                    appendStreamToken(msgId, text);
                    setStatus('loading', 'Generating...');
                },
                onSources: (sources) => {
                    currentSources = sources;
                    SourcesManager.renderSources(sources);
                    setStatus('loading', 'Reading sources...');
                },
                onDisambiguation: (data) => {
                    showDisambiguation(data.options, data.message, query);
                },
                onDone: (data) => {
                    finishStreaming(msgId, data);
                    if (data.session_id) WikiAPI.setSessionId(data.session_id);
                },
                onError: (data) => {
                    const retryAfter = data.retry_after || null;
                    if (retryAfter || (data.message && data.message.toLowerCase().includes('quota'))) {
                        finishStreaming(msgId);
                        ErrorHandler.handleError(
                            { ...data, retry_after: retryAfter },
                            () => { elements.queryInput.value = query; submitQuery(overrideTitle); },
                            null
                        );
                    } else {
                        appendStreamToken(msgId, `\n\n⚠️ ${data.message || 'An error occurred.'}`);
                        finishStreaming(msgId);
                    }
                },
            });
        } catch (err) {
            if (err.name === 'AbortError') {
                removeSkeleton(skeletonId);
                setStatus('ready', 'Stopped');
                if (typeof Toast !== 'undefined') Toast.show('Generation stopped', 'info', 2000);
            } else {
                removeSkeleton(skeletonId);
                addMessage('assistant', `⚠️ Error: ${err.message}. Please try again.`);
                setStatus('error', 'Error');
            }
        }

        isStreaming = false;
        elements.sendBtn.disabled = false;
        elements.sendBtn.style.display = 'flex';
        if (elements.stopBtn) elements.stopBtn.style.display = 'none';
        elements.queryInput.focus();
    }

    function stopGenerating() {
        WikiAPI.abort();
        isStreaming = false;
    }

    // ── Message Rendering ────────────────────────────────

    function addMessage(role, content) {
        const container = elements.messagesContainer;
        const msgDiv = document.createElement('div');
        msgDiv.className = `message ${role}`;

        const avatarSvg = role === 'assistant'
            ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2c2.5 2.5 4 6 4 10s-1.5 7.5-4 10"/></svg>`
            : 'U';

        msgDiv.innerHTML = `
            <div class="message-avatar">${avatarSvg}</div>
            <div class="message-content">
                <div class="message-bubble">${role === 'assistant' ? formatMarkdown(content) : escapeHtml(content)}</div>
                ${role === 'assistant' ? renderMessageActions(content) : ''}
            </div>`;

        container.appendChild(msgDiv);
        scrollToBottom();
    }

    function renderMessageActions(content) {
        return `
            <div class="message-actions">
                <button class="action-btn action-copy" title="Copy response" onclick="ChatManager.copyResponse(this)">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                    Copy
                </button>
                <button class="action-btn action-regen" title="Regenerate answer" onclick="ChatManager.regenerate(this)">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
                    Regenerate
                </button>
                <button class="action-btn feedback-btn" data-feedback="up" onclick="ChatManager.sendFeedback(this, 'up')">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3z"/><path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/></svg>
                </button>
                <button class="action-btn feedback-btn" data-feedback="down" onclick="ChatManager.sendFeedback(this, 'down')">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3z"/><path d="M17 2h3a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-3"/></svg>
                </button>
            </div>`;
    }

    function addSkeleton() {
        const id = 'skeleton-' + Date.now();
        const msgDiv = document.createElement('div');
        msgDiv.className = 'message assistant';
        msgDiv.id = id;
        msgDiv.innerHTML = `
            <div class="message-avatar">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2c2.5 2.5 4 6 4 10s-1.5 7.5-4 10"/></svg>
            </div>
            <div class="message-content">
                <div class="skeleton-bubble">
                    <div class="skeleton-line"></div>
                    <div class="skeleton-line"></div>
                    <div class="skeleton-line"></div>
                </div>
            </div>`;
        elements.messagesContainer.appendChild(msgDiv);
        scrollToBottom();
        return id;
    }

    function removeSkeleton(id) {
        const el = document.getElementById(id);
        if (el) el.remove();
    }

    function addStreamingMessage() {
        const id = 'stream-' + Date.now();
        const msgDiv = document.createElement('div');
        msgDiv.className = 'message assistant';
        msgDiv.id = id;
        msgDiv.innerHTML = `
            <div class="message-avatar">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2c2.5 2.5 4 6 4 10s-1.5 7.5-4 10"/></svg>
            </div>
            <div class="message-content">
                <div class="message-bubble">
                    <span class="stream-text"></span><span class="streaming-cursor"></span>
                </div>
            </div>`;
        elements.messagesContainer.appendChild(msgDiv);
        scrollToBottom();
        return id;
    }

    function appendStreamToken(msgId, text) {
        const el = document.getElementById(msgId);
        if (!el) return;
        const streamText = el.querySelector('.stream-text');
        if (streamText) streamText.textContent += text;
        scrollToBottom();
    }

    function finishStreaming(msgId, data) {
        const el = document.getElementById(msgId);
        if (!el) return;

        const cursor = el.querySelector('.streaming-cursor');
        if (cursor) cursor.remove();

        const streamText = el.querySelector('.stream-text');
        const rawText = streamText ? streamText.textContent : '';

        const bubble = el.querySelector('.message-bubble');
        if (bubble) {
            bubble.innerHTML = formatMarkdown(rawText);
            processCitations(bubble);
        }

        // Add actions
        const contentDiv = el.querySelector('.message-content');
        if (contentDiv) {
            const actionsHtml = renderMessageActions(rawText);
            const temp = document.createElement('div');
            temp.innerHTML = actionsHtml;
            contentDiv.appendChild(temp.firstElementChild);
        }

        // Highlight source extracts
        if (rawText) SourcesManager.highlightExtracts(rawText);

        // Status
        if (data && data.latency_ms) {
            setStatus('ready', `Done (${(data.latency_ms / 1000).toFixed(1)}s)`);
        } else {
            setStatus('ready', 'Ready');
        }

        // Add follow-up suggestions
        if (rawText && data) addFollowUpSuggestions(rawText);

        // Save to history
        HistoryManager.save(currentChatId, currentQuery, rawText, currentSources);
        renderChatHistory();
    }

    // ── Citations & Tooltips ─────────────────────────────

    function processCitations(bubble) {
        bubble.innerHTML = bubble.innerHTML.replace(
            /\[(\d+)\]/g,
            (match, num) => `<a class="citation-badge" href="#source-card-${num}" data-source="${num}" title="Source ${num}" onclick="SourcesManager.highlightSource(${num}); return false;">${num}</a>`
        );
    }

    function handleCitationHover(e) {
        if (!e.target || !e.target.classList || !e.target.classList.contains('citation-badge')) return;
        const sourceId = parseInt(e.target.getAttribute('data-source'), 10);
        const preview = SourcesManager.getPreview(sourceId);
        if (!preview) return;
        showCitationTooltip(e.target, preview);
    }

    function showCitationTooltip(anchor, preview) {
        hideCitationTooltip();
        const tooltip = document.createElement('div');
        tooltip.className = 'citation-tooltip';
        tooltip.id = 'citation-tooltip';
        tooltip.innerHTML = `
            <div class="citation-tooltip-title">${escapeHtml(preview.title)}</div>
            ${preview.section ? `<div class="citation-tooltip-section">${escapeHtml(preview.section)}</div>` : ''}
            <p class="citation-tooltip-text">${escapeHtml(preview.preview)}</p>
            <a class="citation-tooltip-link" href="${escapeHtml(preview.url)}" target="_blank" rel="noopener">🌐 Open in Wikipedia</a>
        `;
        document.body.appendChild(tooltip);

        const rect = anchor.getBoundingClientRect();
        tooltip.style.left = Math.max(8, rect.left - 100) + 'px';
        tooltip.style.top = (rect.top - tooltip.offsetHeight - 8) + 'px';
        if (parseInt(tooltip.style.top) < 8) {
            tooltip.style.top = (rect.bottom + 8) + 'px';
        }
        requestAnimationFrame(() => tooltip.classList.add('visible'));
    }

    function hideCitationTooltip(e) {
        if (e && e.target && e.target.classList && e.target.classList.contains('citation-badge')) {
            // Delay to allow moving to tooltip
            setTimeout(() => {
                const tooltip = document.getElementById('citation-tooltip');
                if (tooltip && !tooltip.matches(':hover')) tooltip.remove();
            }, 200);
            return;
        }
        const tooltip = document.getElementById('citation-tooltip');
        if (tooltip) tooltip.remove();
    }

    // ── Actions: Copy, Regenerate, Feedback ──────────────

    function copyResponse(btn) {
        const bubble = btn.closest('.message-content')?.querySelector('.message-bubble');
        if (!bubble) return;
        const text = bubble.innerText || bubble.textContent;
        navigator.clipboard.writeText(text).then(() => {
            Toast.show('Response copied to clipboard', 'success', 2500);
            btn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg> Copied!`;
            setTimeout(() => {
                btn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> Copy`;
            }, 2000);
        }).catch(() => Toast.show('Failed to copy', 'error'));
    }

    function regenerate(btn) {
        if (isStreaming || !currentQuery) return;
        Toast.show('Regenerating answer...', 'info', 2000);
        elements.queryInput.value = currentQuery;
        onInputChange();
        submitQuery();
    }

    function sendFeedback(btn, type) {
        const parent = btn.parentElement;
        parent.querySelectorAll('.feedback-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        WikiAPI.sendFeedback(currentQuery, type);
        Toast.show(type === 'up' ? 'Thanks for the feedback!' : 'Feedback noted', 'info', 2000);
    }

    // ── Follow-up Suggestions ────────────────────────────

    function addFollowUpSuggestions(answerText) {
        // Extract potential follow-up topics from the answer
        const followUps = _extractFollowUps(answerText);
        if (followUps.length === 0) return;

        const container = elements.messagesContainer;
        const div = document.createElement('div');
        div.className = 'follow-up-suggestions';
        div.innerHTML = `
            <span class="follow-up-label">Follow up:</span>
            ${followUps.map(q => `<button class="follow-up-chip" data-query="${escapeAttr(q)}">${escapeHtml(q)}</button>`).join('')}
        `;

        div.querySelectorAll('.follow-up-chip').forEach(chip => {
            chip.addEventListener('click', () => {
                elements.queryInput.value = chip.getAttribute('data-query');
                onInputChange();
                submitQuery();
            });
        });

        container.appendChild(div);
        scrollToBottom();
    }

    function _extractFollowUps(text) {
        // Extract proper nouns and topics mentioned in the answer
        const sentences = text.replace(/\[\d+\]/g, '').split(/[.!?]+/).filter(s => s.trim().length > 15);
        const topics = new Set();

        // Look for capitalized multi-word phrases (likely proper nouns/topics)
        const pattern = /(?:^|\s)([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)/g;
        for (const s of sentences) {
            let m;
            while ((m = pattern.exec(s)) !== null) {
                const topic = m[1].trim();
                if (topic.length > 4 && topic.length < 50 && !topic.match(/^(The|This|That|These|Those|However|Although|Because)\b/)) {
                    topics.add(topic);
                }
            }
        }

        const topicArr = [...topics].slice(0, 5);
        const followUps = [];
        if (topicArr.length >= 1) followUps.push(`Tell me more about ${topicArr[0]}`);
        if (topicArr.length >= 2) followUps.push(`What is ${topicArr[1]}?`);
        if (topicArr.length >= 3) followUps.push(`How does ${topicArr[2]} relate to this?`);

        // Fallback generic
        if (followUps.length === 0) {
            followUps.push('Tell me more about this topic');
            followUps.push('What are the key takeaways?');
        }

        return followUps.slice(0, 3);
    }

    // ── Disambiguation ───────────────────────────────────

    function showDisambiguation(options, message, originalQuery) {
        if (!options || options.length === 0) return;
        elements.modalDescription.textContent = message || 'Your query is ambiguous. Please select a specific topic:';
        elements.modalOptions.innerHTML = options.map(opt => {
            const title = typeof opt === 'string' ? opt : opt.title || opt;
            return `<button class="modal-option" data-title="${escapeAttr(title)}">${escapeHtml(title)}</button>`;
        }).join('');

        elements.modalOptions.querySelectorAll('.modal-option').forEach(btn => {
            btn.addEventListener('click', () => {
                closeDisambiguation();
                submitQuery(btn.getAttribute('data-title'));
            });
        });

        elements.disambiguationModal.classList.add('active');
    }

    function closeDisambiguation() {
        elements.disambiguationModal.classList.remove('active');
    }

    // ── Chat History ─────────────────────────────────────

    function renderChatHistory() {
        const filter = elements.historySearch ? elements.historySearch.value : '';
        HistoryManager.render(
            elements.sidebarChats,
            currentChatId,
            (chatId) => loadChat(chatId),
            (chatId) => deleteChat(chatId)
        );
    }

    function loadChat(chatId) {
        const chat = HistoryManager.getById(chatId);
        if (!chat) return;
        currentChatId = chatId;
        currentQuery = chat.query;

        elements.welcomeScreen.style.display = 'none';
        elements.messagesContainer.classList.add('active');
        elements.messagesContainer.innerHTML = '';

        addMessage('user', chat.query);
        addMessage('assistant', chat.answer || chat.answerPreview || '');

        if (chat.sources && chat.sources.length) {
            SourcesManager.renderSources(chat.sources.map((s, i) => ({ ...s, id: i + 1 })));
        }

        renderChatHistory();

        // Close sidebar on mobile
        const sidebar = document.getElementById('sidebar');
        const overlay = document.getElementById('sidebar-overlay');
        if (sidebar) sidebar.classList.remove('open');
        if (overlay) overlay.classList.remove('active');
    }

    function deleteChat(chatId) {
        HistoryManager.deleteEntry(chatId);
        if (chatId === currentChatId) startNewChat();
        renderChatHistory();
        Toast.show('Chat deleted', 'info', 2000);
    }

    function startNewChat() {
        currentChatId = null;
        currentQuery = '';
        currentSources = [];
        WikiAPI.newSession();
        elements.messagesContainer.innerHTML = '';
        elements.messagesContainer.classList.remove('active');
        elements.welcomeScreen.style.display = '';
        SourcesManager.clear();
        setStatus('ready', 'Ready');
        renderChatHistory();
    }

    function clearAllHistory() {
        HistoryManager.clearAll();
        renderChatHistory();
        Toast.show('All history cleared', 'success', 2500);
    }

    // ── Helpers ──────────────────────────────────────────

    function setStatus(state, text) {
        const dot = elements.statusDot;
        const textEl = elements.statusText;
        dot.className = 'status-dot';
        if (state === 'loading') dot.classList.add('loading');
        else if (state === 'error') dot.classList.add('error');
        textEl.textContent = text;
    }

    function scrollToBottom() {
        requestAnimationFrame(() => {
            elements.messagesContainer.scrollTop = elements.messagesContainer.scrollHeight;
        });
    }

    function formatMarkdown(text) {
        if (!text) return '';
        let html = escapeHtml(text);
        html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
        html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
        html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
        html = html.replace(/^[-*]\s+(.+)$/gm, '<li>$1</li>');
        html = html.replace(/(<li>.*<\/li>\n?)+/g, '<ul>$&</ul>');
        html = html.replace(/^\d+\.\s+(.+)$/gm, '<li>$1</li>');
        html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
        html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
        html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');
        html = html.replace(/\n\n/g, '</p><p>');
        html = html.replace(/\n/g, '<br>');
        if (!html.startsWith('<')) html = '<p>' + html + '</p>';
        return html;
    }

    function escapeHtml(str) {
        if (!str) return '';
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    function escapeAttr(str) {
        if (!str) return '';
        return str.replace(/'/g, "\\'").replace(/"/g, '&quot;');
    }

    return {
        init, submitQuery, startNewChat, clearAllHistory,
        sendFeedback, copyResponse, regenerate,
    };
})();
