/**
 * WikiRAG — Theme Manager
 * Dark/light mode toggle with system preference detection.
 */

const ThemeManager = (() => {
    const STORAGE_KEY = 'wikirag_theme';
    let currentTheme = 'dark';

    function init() {
        // Priority: stored preference > system preference > dark default
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored) {
            currentTheme = stored;
        } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
            currentTheme = 'light';
        }

        applyTheme(currentTheme, false);

        // Listen for system theme changes
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
            if (!localStorage.getItem(STORAGE_KEY)) {
                applyTheme(e.matches ? 'dark' : 'light', true);
            }
        });

        // Toggle button
        const toggleBtn = document.getElementById('theme-toggle');
        if (toggleBtn) {
            toggleBtn.addEventListener('click', toggle);
        }
    }

    function applyTheme(theme, animate) {
        currentTheme = theme;

        if (animate) {
            document.body.classList.add('theme-transitioning');
            setTimeout(() => {
                document.body.classList.remove('theme-transitioning');
            }, 350);
        }

        document.documentElement.setAttribute('data-theme', theme);
    }

    function toggle() {
        const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
        applyTheme(newTheme, true);
        localStorage.setItem(STORAGE_KEY, newTheme);
    }

    function getTheme() {
        return currentTheme;
    }

    return { init, toggle, getTheme };
})();
