/**
 * WikiRAG — Error Handler
 * Centralized error handling with quota countdown, retry logic, and fallback actions.
 */

const ErrorHandler = (() => {
    let countdownInterval = null;
    let retryAttempts = 0;
    const MAX_RETRIES = 3;
    const BACKOFF_BASE = 2000; // 2s, 4s, 8s

    /**
     * Handle an API/stream error with appropriate UX.
     * @param {Object} errorData - Error event data from SSE
     * @param {Function} retryFn - Function to call for retry
     * @param {Function} localSearchFn - Function to call for local fallback
     * @returns {HTMLElement|null} The error banner element, if created
     */
    function handleError(errorData, retryFn, localSearchFn) {
        const message = errorData.message || 'An unexpected error occurred.';
        const retryAfter = errorData.retry_after || _extractRetrySeconds(message);

        // Quota / rate limit error
        if (_isQuotaError(message)) {
            return _showQuotaBanner(retryAfter, retryFn, localSearchFn);
        }

        // Generic error
        return _showGenericError(message, retryFn);
    }

    /**
     * Attempt auto-retry with exponential backoff.
     * @param {Function} fn - Async function to retry
     * @returns {Promise<*>} Result of fn, or throws after max retries
     */
    async function retryWithBackoff(fn) {
        for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
            try {
                const result = await fn();
                retryAttempts = 0;
                return result;
            } catch (err) {
                const isRetryable = _isQuotaError(err.message) || err.message.includes('429') || err.message.includes('503');

                if (!isRetryable || attempt >= MAX_RETRIES - 1) {
                    retryAttempts = 0;
                    throw err;
                }

                const delay = BACKOFF_BASE * Math.pow(2, attempt);
                retryAttempts = attempt + 1;

                _updateRetryStatus(attempt + 1, MAX_RETRIES, delay);
                await _sleep(delay);
            }
        }
    }

    /**
     * Create a quota error banner with countdown + action buttons.
     */
    function _showQuotaBanner(retryAfter, retryFn, localSearchFn) {
        _clearBanner();

        const seconds = retryAfter || 30;
        const banner = document.createElement('div');
        banner.className = 'error-banner error-banner-quota';
        banner.id = 'error-banner';
        banner.setAttribute('role', 'alert');

        banner.innerHTML = `
            <div class="error-banner-content">
                <div class="error-banner-icon">
                    <svg class="countdown-ring" viewBox="0 0 40 40" width="40" height="40">
                        <circle class="countdown-track" cx="20" cy="20" r="17" fill="none" stroke-width="3"/>
                        <circle class="countdown-fill" cx="20" cy="20" r="17" fill="none" stroke-width="3"
                            stroke-dasharray="${2 * Math.PI * 17}"
                            stroke-dashoffset="0"
                            style="animation: countdown-sweep ${seconds}s linear forwards"/>
                    </svg>
                    <span class="countdown-number" id="countdown-number">${seconds}</span>
                </div>
                <div class="error-banner-text">
                    <strong>⚠️ Rate limit reached</strong>
                    <span class="error-banner-sub">Gemini API quota exceeded. You can wait or use local search mode.</span>
                </div>
                <div class="error-banner-actions">
                    <button class="error-btn error-btn-local" id="error-btn-local">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                        Try Local Search
                    </button>
                    <button class="error-btn error-btn-wait" id="error-btn-wait">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                        Wait <span id="error-wait-time">${seconds}s</span>
                    </button>
                </div>
            </div>
            <button class="error-banner-dismiss" aria-label="Dismiss">&times;</button>
        `;

        // Countdown
        let remaining = seconds;
        const numberEl = banner.querySelector('#countdown-number');
        const waitTimeEl = banner.querySelector('#error-wait-time');

        countdownInterval = setInterval(() => {
            remaining--;
            if (numberEl) numberEl.textContent = remaining;
            if (waitTimeEl) waitTimeEl.textContent = `${remaining}s`;

            if (remaining <= 0) {
                clearInterval(countdownInterval);
                countdownInterval = null;
                // Auto-retry when countdown reaches zero
                _clearBanner();
                if (retryFn) retryFn();
            }
        }, 1000);

        // Local search button
        const localBtn = banner.querySelector('#error-btn-local');
        if (localBtn && localSearchFn) {
            localBtn.addEventListener('click', () => {
                _clearBanner();
                localSearchFn();
            });
        } else if (localBtn) {
            localBtn.style.display = 'none';
        }

        // Wait button (manual retry)
        const waitBtn = banner.querySelector('#error-btn-wait');
        if (waitBtn && retryFn) {
            waitBtn.addEventListener('click', () => {
                _clearBanner();
                retryFn();
            });
        }

        // Dismiss
        banner.querySelector('.error-banner-dismiss').addEventListener('click', () => _clearBanner());

        // Insert into chat area
        const chatArea = document.getElementById('chat-area');
        if (chatArea) {
            const inputArea = document.getElementById('input-area');
            chatArea.insertBefore(banner, inputArea);
        }

        return banner;
    }

    function _showGenericError(message, retryFn) {
        _clearBanner();

        const banner = document.createElement('div');
        banner.className = 'error-banner error-banner-generic';
        banner.id = 'error-banner';
        banner.setAttribute('role', 'alert');

        banner.innerHTML = `
            <div class="error-banner-content">
                <span class="error-banner-icon-simple">⚠️</span>
                <div class="error-banner-text">
                    <span>${_escapeHtml(message)}</span>
                </div>
                ${retryFn ? `<button class="error-btn error-btn-retry" id="error-btn-retry">Retry</button>` : ''}
            </div>
            <button class="error-banner-dismiss" aria-label="Dismiss">&times;</button>
        `;

        const retryBtn = banner.querySelector('#error-btn-retry');
        if (retryBtn && retryFn) {
            retryBtn.addEventListener('click', () => {
                _clearBanner();
                retryFn();
            });
        }

        banner.querySelector('.error-banner-dismiss').addEventListener('click', () => _clearBanner());

        const chatArea = document.getElementById('chat-area');
        if (chatArea) {
            const inputArea = document.getElementById('input-area');
            chatArea.insertBefore(banner, inputArea);
        }

        return banner;
    }

    function _clearBanner() {
        if (countdownInterval) {
            clearInterval(countdownInterval);
            countdownInterval = null;
        }
        const existing = document.getElementById('error-banner');
        if (existing) {
            existing.classList.add('error-banner-exit');
            setTimeout(() => existing.remove(), 300);
        }
    }

    function _updateRetryStatus(attempt, max, delay) {
        const dot = document.querySelector('.status-dot');
        const text = document.querySelector('.status-text');
        if (dot) dot.className = 'status-dot loading';
        if (text) text.textContent = `Retry ${attempt}/${max} (${delay / 1000}s)...`;
    }

    function _isQuotaError(message) {
        if (!message) return false;
        const lower = message.toLowerCase();
        return lower.includes('resource_exhausted') ||
               lower.includes('quota') ||
               lower.includes('rate limit') ||
               lower.includes('429');
    }

    function _extractRetrySeconds(message) {
        if (!message) return null;
        const match = message.match(/(\d+)\s*seconds?/i);
        if (match) return parseInt(match[1], 10);
        const retryMatch = message.match(/retryDelay['":\s]+(\d+)/);
        if (retryMatch) return parseInt(retryMatch[1], 10);
        return null;
    }

    function _sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    function _escapeHtml(str) {
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    return {
        handleError,
        retryWithBackoff,
    };
})();
