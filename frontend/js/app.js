/**
 * WikiRAG — Main Application
 * Bootstraps all modules and handles global interactions.
 */

document.addEventListener('DOMContentLoaded', () => {
    // Initialize all modules
    ThemeManager.init();
    ChatManager.init();
    SourcesManager.init();

    // ── Sidebar Toggle ──────────────────────────────────
    const sidebarToggle = document.getElementById('sidebar-toggle');
    const sidebar = document.getElementById('sidebar');
    const sidebarOverlay = document.getElementById('sidebar-overlay');

    if (sidebarToggle) {
        sidebarToggle.addEventListener('click', () => {
            sidebar.classList.toggle('open');
            sidebarOverlay.classList.toggle('active');
        });
    }

    if (sidebarOverlay) {
        sidebarOverlay.addEventListener('click', () => {
            sidebar.classList.remove('open');
            sidebarOverlay.classList.remove('active');
        });
    }

    // ── New Chat Button ─────────────────────────────────────
    const newChatBtn = document.getElementById('new-chat-btn');
    if (newChatBtn) {
        newChatBtn.addEventListener('click', () => {
            ChatManager.startNewChat();
            sidebar.classList.remove('open');
            sidebarOverlay.classList.remove('active');
        });
    }

    // ── Clear History Button ────────────────────────────────
    const clearHistoryBtn = document.getElementById('clear-history-btn');
    if (clearHistoryBtn) {
        clearHistoryBtn.addEventListener('click', () => {
            if (confirm('Clear all chat history? This cannot be undone.')) {
                ChatManager.clearAllHistory();
            }
        });
    }

    // ── Sources Toggle ────────────────────────────────────
    const sourcesToggle = document.getElementById('sources-toggle');
    if (sourcesToggle) {
        sourcesToggle.addEventListener('click', () => {
            SourcesManager.togglePanel();
        });
    }

    // ── Keyboard Shortcuts ──────────────────────────────
    document.addEventListener('keydown', (e) => {
        // Ctrl+K or Cmd+K → Focus search input
        if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
            e.preventDefault();
            const input = document.getElementById('query-input');
            if (input) input.focus();
        }

        // Escape → Close modals / panels
        if (e.key === 'Escape') {
            const modal = document.getElementById('disambiguation-modal');
            if (modal && modal.classList.contains('active')) {
                modal.classList.remove('active');
                return;
            }

            if (sidebar && sidebar.classList.contains('open')) {
                sidebar.classList.remove('open');
                sidebarOverlay.classList.remove('active');
            }
        }
    });

    // ── Health Check ────────────────────────────────────
    checkHealth();
    setInterval(checkHealth, 30000);  // Check every 30 seconds

    console.log(
        '%c🌐 WikiRAG v2.0 %c— AI-Powered Wikipedia Q&A',
        'color: #3b82f6; font-weight: bold; font-size: 14px;',
        'color: #94a3b8; font-size: 12px;'
    );
});

async function checkHealth() {
    const health = await WikiAPI.healthCheck();
    const dot = document.querySelector('.status-dot');
    const text = document.querySelector('.status-text');

    if (health.status === 'ok') {
        dot.className = 'status-dot';
        text.textContent = 'Ready';
    } else {
        dot.className = 'status-dot error';
        text.textContent = 'Offline';
    }
}
