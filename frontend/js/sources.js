/**
 * WikiRAG — Sources Panel Manager
 * Renders source cards with skeleton loading, extract highlighting,
 * collapsible panel, and citation interactions.
 */

const SourcesManager = (() => {
    let currentSources = [];
    let isCollapsed = false;

    function init() {
        // Close button for mobile/tablet
        const closeBtn = document.getElementById('sources-close');
        if (closeBtn) {
            closeBtn.addEventListener('click', closePanel);
        }

        // Collapse toggle
        const collapseBtn = document.getElementById('sources-collapse');
        if (collapseBtn) {
            collapseBtn.addEventListener('click', toggleCollapse);
        }

        // Default: collapsed on mobile, expanded on desktop
        if (window.innerWidth < 768) {
            isCollapsed = true;
        }
    }

    /**
     * Show skeleton loading cards while waiting for sources.
     */
    function showSkeleton() {
        const list = document.getElementById('sources-list');
        if (!list) return;

        list.innerHTML = Array(3).fill('').map((_, i) => `
            <div class="source-card source-card-skeleton" aria-hidden="true">
                <div class="source-card-header">
                    <div class="skeleton-circle"></div>
                    <div style="flex: 1;">
                        <div class="skeleton-line" style="width: 70%;"></div>
                        <div class="skeleton-line" style="width: 40%; margin-top: 6px;"></div>
                    </div>
                </div>
                <div class="source-relevance">
                    <div class="skeleton-line" style="width: 100%; height: 3px;"></div>
                </div>
                <div class="skeleton-line" style="width: 95%;"></div>
                <div class="skeleton-line" style="width: 80%;"></div>
                <div class="skeleton-line" style="width: 60%;"></div>
            </div>
        `).join('');

        updateBadge('...');
    }

    /**
     * Render sources into the sources panel.
     */
    function renderSources(sources) {
        currentSources = sources;
        const list = document.getElementById('sources-list');
        if (!list) return;

        if (!sources || sources.length === 0) {
            list.innerHTML = `
                <div class="sources-empty">
                    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>
                    </svg>
                    <p>No sources found for this query.</p>
                </div>`;
            updateBadge(0);
            return;
        }

        list.innerHTML = sources.map((source) => {
            const scorePercent = Math.round((source.relevance_score || 0) * 100);
            const scoreClass = scorePercent >= 85 ? 'score-high' :
                             scorePercent >= 70 ? 'score-medium' : 'score-low';

            return `
                <div class="source-card" id="source-card-${source.id}" data-source-id="${source.id}">
                    <div class="source-card-header">
                        <span class="source-number">${source.id}</span>
                        <div style="flex: 1; min-width: 0;">
                            <div class="source-title">${escapeHtml(source.title)}</div>
                            ${source.section ? `<div class="source-section">${escapeHtml(source.section)}</div>` : ''}
                        </div>
                        <span class="source-score-badge ${scoreClass}">${scorePercent}%</span>
                    </div>
                    <div class="source-relevance">
                        <div class="source-relevance-fill" style="width: ${scorePercent}%;"></div>
                    </div>
                    <div class="source-snippet" id="snippet-${source.id}">
                        ${escapeHtml(source.snippet || '')}
                    </div>
                    <div class="source-footer">
                        <a class="source-link" href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer">
                            🌐 Open in Wikipedia
                        </a>
                        <span class="source-score">${scorePercent}% match</span>
                    </div>
                </div>`;
        }).join('');

        // Add click-to-expand on snippets
        list.querySelectorAll('.source-snippet').forEach(snippet => {
            snippet.addEventListener('click', () => {
                snippet.classList.toggle('expanded');
            });
        });

        // Update the sources toggle badge
        updateBadge(sources.length);
    }

    /**
     * Highlight extracted sentences in source snippets based on the answer text.
     * @param {string} answerText - The generated answer
     */
    function highlightExtracts(answerText) {
        if (!answerText || !currentSources.length) return;

        // Extract key phrases from the answer (sentences that likely came from sources)
        const answerSentences = answerText
            .replace(/\[[\d]+\]/g, '') // remove citations
            .split(/[.!?]+/)
            .map(s => s.trim())
            .filter(s => s.length > 20);

        for (const source of currentSources) {
            const snippetEl = document.getElementById(`snippet-${source.id}`);
            if (!snippetEl) continue;

            const snippetText = source.snippet || '';
            let highlightedText = escapeHtml(snippetText);

            // Find matching fragments between answer sentences and source snippet
            for (const sentence of answerSentences) {
                // Look for 5+ word overlaps
                const words = sentence.split(/\s+/).filter(w => w.length > 3);
                for (let i = 0; i <= words.length - 4; i++) {
                    const phrase = words.slice(i, i + 4).join(' ').toLowerCase();
                    const snippetLower = snippetText.toLowerCase();
                    const phraseIdx = snippetLower.indexOf(phrase);

                    if (phraseIdx >= 0) {
                        // Find the full sentence in the snippet containing this phrase
                        const sentenceStart = snippetText.lastIndexOf('.', phraseIdx) + 1;
                        const sentenceEnd = snippetText.indexOf('.', phraseIdx + phrase.length);
                        const matchedSentence = snippetText.substring(
                            sentenceStart,
                            sentenceEnd >= 0 ? sentenceEnd + 1 : snippetText.length
                        ).trim();

                        if (matchedSentence.length > 10) {
                            const escaped = escapeHtml(matchedSentence);
                            highlightedText = highlightedText.replace(
                                escaped,
                                `<mark class="source-highlight">${escaped}</mark>`
                            );
                        }
                        break; // One highlight per sentence is enough
                    }
                }
            }

            snippetEl.innerHTML = highlightedText;
        }
    }

    /**
     * Get a source by its ID number.
     */
    function getSource(sourceId) {
        return currentSources.find(s => s.id === sourceId) || null;
    }

    /**
     * Get the first 2 sentences of a source snippet for tooltip preview.
     */
    function getPreview(sourceId) {
        const source = getSource(sourceId);
        if (!source || !source.snippet) return null;

        const sentences = source.snippet.split(/(?<=[.!?])\s+/);
        const preview = sentences.slice(0, 2).join(' ');
        return {
            title: source.title,
            section: source.section,
            preview: preview.length > 200 ? preview.substring(0, 200) + '...' : preview,
            url: source.url,
            score: source.relevance_score,
        };
    }

    /**
     * Highlight a source card when a citation is clicked/hovered.
     */
    function highlightSource(sourceId) {
        // Remove previous highlights
        document.querySelectorAll('.source-card.highlighted').forEach(el => {
            el.classList.remove('highlighted');
        });

        const card = document.getElementById(`source-card-${sourceId}`);
        if (card) {
            card.classList.add('highlighted');
            card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

            // Open panel on tablet/mobile
            openPanel();
        }
    }

    function openPanel() {
        const panel = document.getElementById('sources-panel');
        if (panel) panel.classList.add('open');
    }

    function closePanel() {
        const panel = document.getElementById('sources-panel');
        if (panel) panel.classList.remove('open');
    }

    function togglePanel() {
        const panel = document.getElementById('sources-panel');
        if (panel) panel.classList.toggle('open');
    }

    function toggleCollapse() {
        isCollapsed = !isCollapsed;
        const list = document.getElementById('sources-list');
        const btn = document.getElementById('sources-collapse');

        if (list) {
            list.style.display = isCollapsed ? 'none' : '';
        }
        if (btn) {
            btn.setAttribute('aria-expanded', !isCollapsed);
            btn.innerHTML = isCollapsed
                ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>'
                : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>';
        }
    }

    function updateBadge(count) {
        const badge = document.querySelector('.sources-toggle .badge');
        if (badge) {
            badge.textContent = count;
            badge.style.display = count ? 'flex' : 'none';
        }
    }

    function clear() {
        currentSources = [];
        const list = document.getElementById('sources-list');
        if (list) {
            list.innerHTML = `
                <div class="sources-empty">
                    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>
                    </svg>
                    <p>Sources will appear here when you ask a question.</p>
                </div>`;
        }
        updateBadge(0);
    }

    function escapeHtml(str) {
        if (!str) return '';
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    return {
        init,
        showSkeleton,
        renderSources,
        highlightExtracts,
        getSource,
        getPreview,
        highlightSource,
        openPanel,
        closePanel,
        togglePanel,
        toggleCollapse,
        clear,
    };
})();
