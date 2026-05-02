/**
 * WikiRAG — SSE Stream Handler
 * Parses Server-Sent Events from the backend query response.
 * Supports AbortSignal for cancellation.
 */

const StreamHandler = (() => {

    /**
     * Parse an SSE response and call callbacks for each event type.
     *
     * @param {Response} response - Fetch response with text/event-stream body
     * @param {Object} callbacks - { onToken, onSources, onDisambiguation, onDone, onError }
     * @param {AbortSignal} [signal] - Optional abort signal for cancellation
     */
    async function processStream(response, callbacks, signal) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        // Handle abort signal
        if (signal) {
            signal.addEventListener('abort', () => {
                try { reader.cancel(); } catch (e) { /* ignore */ }
            }, { once: true });
        }

        try {
            while (true) {
                const { done, value } = await reader.read();

                if (done) {
                    // Process any remaining buffer
                    if (buffer.trim()) {
                        processBuffer(buffer, callbacks);
                    }
                    break;
                }

                // Check if aborted
                if (signal && signal.aborted) {
                    try { reader.cancel(); } catch (e) { /* ignore */ }
                    break;
                }

                buffer += decoder.decode(value, { stream: true });

                // Process complete events (separated by double newline)
                const events = buffer.split('\n\n');
                // Keep the last (possibly incomplete) piece in the buffer
                buffer = events.pop() || '';

                for (const event of events) {
                    if (event.trim()) {
                        processEvent(event.trim(), callbacks);
                    }
                }
            }
        } catch (err) {
            // Don't report abort errors
            if (err.name === 'AbortError') {
                return;
            }
            if (callbacks.onError) {
                callbacks.onError({ message: err.message });
            }
        }
    }

    function processEvent(eventStr, callbacks) {
        let eventType = 'message';
        let dataStr = '';

        const lines = eventStr.split('\n');
        for (const line of lines) {
            if (line.startsWith('event: ')) {
                eventType = line.slice(7).trim();
            } else if (line.startsWith('data: ')) {
                dataStr += line.slice(6);
            }
        }

        if (!dataStr) return;

        let data;
        try {
            data = JSON.parse(dataStr);
        } catch (e) {
            data = { text: dataStr };
        }

        switch (eventType) {
            case 'token':
                if (callbacks.onToken) callbacks.onToken(data.text || '');
                break;
            case 'sources':
                if (callbacks.onSources) callbacks.onSources(data);
                break;
            case 'disambiguation':
                if (callbacks.onDisambiguation) callbacks.onDisambiguation(data);
                break;
            case 'done':
                if (callbacks.onDone) callbacks.onDone(data);
                break;
            case 'error':
                if (callbacks.onError) callbacks.onError(data);
                break;
            default:
                console.warn('Unknown SSE event type:', eventType);
        }
    }

    function processBuffer(buffer, callbacks) {
        const events = buffer.split('\n\n');
        for (const event of events) {
            if (event.trim()) {
                processEvent(event.trim(), callbacks);
            }
        }
    }

    return { processStream };
})();
