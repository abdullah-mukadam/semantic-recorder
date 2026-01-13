(function () {
    // --- 0. Singleton & Context Guard ---
    if (window.SR_INSTANCE) {
        if (window.SR_INSTANCE.checkState) window.SR_INSTANCE.checkState();
        return;
    }

    window.SR_INSTANCE = {
        stopFn: null,
        startTime: null,
        port: null,
        hasSnapshot: false,    // The Gate
        buffer: [],            // Event Queue
        checkState: null,
        lastClipboardEvent: 0  // Timestamp of last cut/paste to suppress input
    };

    // --- Helper: Get Accurate Selection Text ---
    function getSelectionText(el) {
        // 1. Try input/textarea specific selection
        if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
            try {
                const start = el.selectionStart;
                const end = el.selectionEnd;
                if (start !== null && end !== null && start !== end) {
                    return el.value.substring(start, end);
                }
            } catch (e) { }
        }
        // 2. Fallback to standard window selection
        return window.getSelection().toString();
    }

    // --- Helper: Robust Selector ---
    function getSelector(el) {
        if (!el) return "";

        // 1. ID
        if (el.id) return `#${el.id}`;

        // 2. Data Attributes
        const testAttrs = ['data-testid', 'data-test', 'data-qa', 'data-cy', 'data-automation-id'];
        for (const attr of testAttrs) {
            if (el.hasAttribute(attr)) return `[${attr}="${el.getAttribute(attr)}"]`;
        }
        // Fallback to any data-* attribute
        if (el.attributes) {
            for (const attr of el.attributes) {
                if (attr.name.startsWith('data-')) return `[${attr.name}="${attr.value}"]`;
            }
        }

        // 3. Aria / Role / Semantic
        const semanticAttrs = ['role', 'aria-label', 'name', 'placeholder', 'type'];
        for (const attr of semanticAttrs) {
            if (el.getAttribute(attr)) return `[${attr}="${el.getAttribute(attr)}"]`;
        }

        // 4. Classes (Filtered)
        if (el.className && typeof el.className === 'string') {
            const validClasses = el.className.split(/\s+/)
                .filter(c => !c.match(/[:/]/))     // No colons/slashes (Tailwind modifiers)
                .filter(c => !c.match(/^[0-9]/))   // No starting numbers
                .filter(c => c.length > 2)         // No short classes
                .filter(c => !c.match(/[\da-fA-F]{6,}/)) // No hashes
                .filter(c => !c.startsWith('css-'));     // No CSS-in-JS prefixes

            if (validClasses.length > 0) return '.' + validClasses.join('.');
        }

        // 5. Fallback: Tag Name
        return el.tagName.toLowerCase();
    }

    // --- 1. Robust State Management ---
    window.SR_INSTANCE.checkState = () => {
        // 💀 Zombie Check
        if (!chrome.runtime?.id) { stopRecording(true); return; }

        chrome.storage.local.get(['isRecording', 'startTime'], (data) => {
            if (!data.isRecording) {
                if (window.SR_INSTANCE.stopFn) stopRecording();
                return;
            }

            // 🔧 FIX: Don't stop recording on blur!
            // Recording should continue across all tabs while isRecording is true.
            // The background script handles tab switching and sends tab_switch events.
            // Only start recording if not already running.
            if (!window.SR_INSTANCE.stopFn) {
                console.log("🟢 Starting Capture (isRecording=true)");
                window.SR_INSTANCE.startTime = data.startTime || Date.now();
                startRecording();
            }
        });
    };

    window.addEventListener("focus", window.SR_INSTANCE.checkState);
    window.addEventListener("blur", window.SR_INSTANCE.checkState);
    document.addEventListener("visibilitychange", window.SR_INSTANCE.checkState);
    setTimeout(window.SR_INSTANCE.checkState, 500);

    // --- 2. Recording Logic ---
    function startRecording() {
        if (window.SR_INSTANCE.stopFn) return;

        window.SR_INSTANCE.hasSnapshot = false;
        window.SR_INSTANCE.buffer = [];

        // Delay start slightly to let DOM fully settle after script injection
        // Using requestAnimationFrame + setTimeout ensures paint is complete
        requestAnimationFrame(() => {
            setTimeout(() => {
                doStartRecording();
            }, 100);
        });
    }

    function doStartRecording() {
        if (window.SR_INSTANCE.stopFn) return; // Already started

        console.log("🎬 Starting rrweb recording...");
        console.log("📋 DOM readyState:", document.readyState);
        console.log("📋 document.documentElement:", !!document.documentElement);
        console.log("📋 document.body:", !!document.body);
        console.log("📋 document.body.innerHTML length:", document.body?.innerHTML?.length);
        console.log("📋 rrwebRecord available:", typeof rrwebRecord);

        // CRITICAL: Setup connection and listeners BEFORE rrwebRecord() 
        // because rrweb emits Type 4 (Meta) and Type 2 (Snapshot) SYNCHRONOUSLY during init
        setupConnection();
        attachCustomListeners();

        console.log("✅ Connection and listeners ready");

        // Intercept console.warn to catch rrweb's "Failed to snapshot" message
        const origWarn = console.warn;
        console.warn = function (...args) {
            if (args[0]?.includes?.('Failed to snapshot')) {
                console.error('🚨 RRWEB SNAPSHOT FAILED:', args);
            }
            origWarn.apply(console, args);
        };

        const startRRWeb = () => {
            if (window.SR_INSTANCE.stopFn) return; // Already started

            try {
                window.SR_INSTANCE.stopFn = rrwebRecord({
                    emit(event) {
                        // Log every event type with type check
                        console.log(`📼 rrweb emit: type=${event.type} (typeof=${typeof event.type})`);
                        // Check both number and string
                        if (event.type === 2 || event.type === '2') {
                            console.log("🎉 TYPE 2 SNAPSHOT EMITTED BY RRWEB!");
                            window.SR_INSTANCE.hasSnapshot = true;
                        }
                        handleEvent({
                            source: "rrweb",
                            timestamp: Date.now(),
                            data: event
                        });
                    },
                    // 🔥 MINIMAL CONFIGURATION 🔥
                    inlineStylesheet: false, // Disabled to reduce complexity
                    inlineImages: false,
                    recordCanvas: false,
                    collectFonts: false,
                    slimDOMOptions: 'all', // Enable all DOM slimming
                    // Ensure checkout events (navigation) are emitted
                    checkoutEveryNth: 100,
                });

                console.log("✅ rrwebRecord() returned successfully");
                console.log("📋 rrwebRecord.mirror:", !!rrwebRecord.mirror);

                // 🚨 FORCE SNAPSHOT FIX 🚨
                // rrweb needs DOM to be fully loaded before it sets its internal ready flag.
                // We wait 500ms then aggressively force a snapshot if none was captured.
                setTimeout(() => {
                    if (!window.SR_INSTANCE.hasSnapshot && window.SR_INSTANCE.stopFn) {
                        console.warn("⚠️ Snapshot missing after 500ms. Attempting to force snapshot...");
                        try {
                            rrwebRecord.takeFullSnapshot(true);
                            console.log("✅ Forced snapshot taken manually");
                        } catch (err) {
                            console.error("Manual snapshot failed:", err);
                        }
                    }
                }, 500);

            } catch (err) {
                console.error("rrwebRecord failed to start:", err);
            }
        };

        // Start only when DOM is ready
        if (document.readyState === 'loading') {
            console.log("⏳ DOM loading... waiting for interactive state");
            window.addEventListener('DOMContentLoaded', startRRWeb);
        } else {
            console.log("✅ DOM ready. Starting rrweb immediately.");
            startRRWeb();
        }
    }

    function handleEvent(payload) {
        // Log all events for debugging
        if (payload.source === "rrweb") {
            console.log(`📥 handleEvent: rrweb type=${payload.data?.type}`);
        }

        // 1. Is this the snapshot (Type 2)?
        if (payload.source === "rrweb" && payload.data?.type === 2) {
            console.log("📸 Snapshot Captured and saved!");
            window.SR_INSTANCE.hasSnapshot = true;
            pushAndEmit(payload);

            // Flush buffer
            console.log(`📤 Flushing ${window.SR_INSTANCE.buffer.length} buffered events`);
            window.SR_INSTANCE.buffer.forEach(e => pushAndEmit(e));
            window.SR_INSTANCE.buffer = [];
        }
        // 2. If we have a snapshot, send normal events
        else if (window.SR_INSTANCE.hasSnapshot) {
            pushAndEmit(payload);
        }
        // 3. If no snapshot yet, buffer it BUT also save it (so we don't lose data)
        else {
            window.SR_INSTANCE.buffer.push(payload);
            // Also push to storage so we can debug
            pushAndEmit(payload);
        }
    }

    function stopRecording(force = false) {
        if (window.SR_INSTANCE.stopFn) {
            window.SR_INSTANCE.stopFn();
            window.SR_INSTANCE.stopFn = null;
        }
        window.SR_INSTANCE.buffer = [];
        removeCustomListeners();
        if (window.SR_INSTANCE.port) {
            try { window.SR_INSTANCE.port.disconnect(); } catch (e) { }
            window.SR_INSTANCE.port = null;
        }
        if (force) {
            window.removeEventListener("focus", window.SR_INSTANCE.checkState);
            window.removeEventListener("blur", window.SR_INSTANCE.checkState);
            document.removeEventListener("visibilitychange", window.SR_INSTANCE.checkState);
        }
    }

    // --- 3. Custom Listeners ---
    const listeners = {};

    function attachCustomListeners() {
        if (listeners.click) return;

        // Click Listener
        listeners.click = (e) => sendCustom('click', { target: getTarget(e.target) });

        // Input Listener (Text changes) - Debounced
        listeners._inputTimer = null;
        listeners.input = (e) => {
            // SUPPRESSION: Ignore input events right after cut/paste (within 100ms)
            if (Date.now() - window.SR_INSTANCE.lastClipboardEvent < 100) return;

            const target = e.target;
            const targetData = getTarget(target);

            // ⚠️ FILTER: Ignore faulty/weird selectors
            // 1. Selector is empty
            // 2. Selector is just a generic tag (div, span, body) WITHOUT ID/Class context
            // Note: getTarget() returns simple tag name if no other selector found. 
            // We allow direct "input" or "textarea" tags even if generic, as they are explicit inputs.
            const isGenericContainer = ['div', 'span', 'body', 'html', 'section', 'article'].includes(targetData.tag);
            const isGenericSelector = targetData.selector === targetData.tag; // e.g., selector is "div"

            if (!targetData.selector || (isGenericContainer && isGenericSelector)) {
                console.log("🚫 filter input: faulty selector", targetData);
                return;
            }

            clearTimeout(listeners._inputTimer);
            listeners._inputTimer = setTimeout(() => {
                sendCustom('input', { value: target.value, target: targetData });
            }, 500);
        };

        // Clipboard Listeners (Copy/Cut/Paste)
        listeners.copy = (e) => {
            const text = getSelectionText(e.target);
            sendCustom('copy', { text: text, target: getTarget(e.target) });
        };
        listeners.cut = (e) => {
            const text = getSelectionText(e.target);
            // Mark time to suppress subsequent input
            window.SR_INSTANCE.lastClipboardEvent = Date.now();
            sendCustom('cut', { text: text, target: getTarget(e.target) });
        };
        listeners.paste = (e) => {
            const text = (e.clipboardData || window.clipboardData).getData('text');
            // Mark time to suppress subsequent input
            window.SR_INSTANCE.lastClipboardEvent = Date.now();
            sendCustom('paste', { text: text, target: getTarget(e.target) });
        };

        document.addEventListener('copy', listeners.copy, true);
        document.addEventListener('cut', listeners.cut, true);
        document.addEventListener('paste', listeners.paste, true);

        // 🔥 Keyboard Listener (All Keys + Shortcuts) 🔥
        listeners.keydown = (e) => {
            // Filter: Ignore standard typing in inputs (let 'input' listener handle it)
            // We allow shortcuts (isModified) and functional keys (length > 1 like Enter, Tab)
            const isInput = e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable;
            const isModified = e.ctrlKey || e.metaKey || e.altKey;
            const isTypingKey = e.key.length === 1; // a, b, 1, etc.

            if (isInput && !isModified && isTypingKey) return;

            // Skip modifier-only presses to reduce noise
            if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;

            // Detect common shortcuts
            let shortcut = null;

            if (isModified) {
                const shortcutMap = {
                    'z': 'undo',
                    'y': 'redo',
                    'a': 'select_all',
                    's': 'save',
                    'f': 'find',
                    'p': 'print',
                    'n': 'new',
                    't': 'new_tab',
                    'w': 'close_tab',
                    'r': 'refresh'
                };
                shortcut = shortcutMap[e.key.toLowerCase()];
            }

            sendCustom('keydown', {
                key: e.key,
                shortcut: shortcut,
                modifiers: {
                    ctrl: e.ctrlKey,
                    alt: e.altKey,
                    shift: e.shiftKey,
                    meta: e.metaKey
                },
                target: getTarget(e.target)
            });
        };

        document.addEventListener('click', listeners.click, true);
        document.addEventListener('input', listeners.input, true);
        document.addEventListener('keydown', listeners.keydown, true);
    }

    function removeCustomListeners() {
        if (listeners.click) {
            document.removeEventListener('click', listeners.click, true);
            document.removeEventListener('input', listeners.input, true);
            document.removeEventListener('keydown', listeners.keydown, true);
            document.removeEventListener('copy', listeners.copy, true);
            document.removeEventListener('cut', listeners.cut, true);
            document.removeEventListener('paste', listeners.paste, true);
            // Clear any pending input timer
            if (listeners._inputTimer) clearTimeout(listeners._inputTimer);
            listeners.click = null;
        }
    }

    function getTarget(el) {
        return {
            tag: el.tagName.toLowerCase(),
            selector: getSelector(el),
            text: el.innerText?.substring(0, 50) || ""
        };
    }

    function sendCustom(type, data) {
        handleEvent({
            source: "custom",
            timestamp: Date.now(),
            type: type,
            ...data
        });
    }

    // --- 4. Messaging ---
    function setupConnection() {
        try {
            window.SR_INSTANCE.port = chrome.runtime.connect({ name: "recorder_feed" });
            window.SR_INSTANCE.port.onDisconnect.addListener(() => { window.SR_INSTANCE.port = null; });
        } catch (e) { }
    }

    // FIXED: Use a queue to prevent race conditions in storage writes
    // Multiple rapid events (like Type 4, Type 2 during init) were overwriting each other
    const eventQueue = [];
    let isWriting = false;

    function pushAndEmit(evt) {
        if (!chrome.runtime?.id) { stopRecording(true); return; }

        // Log what we're pushing
        if (evt.source === "rrweb") {
            console.log(`💾 Queuing event: type=${evt.data?.type}`);
        }

        // Add to queue
        eventQueue.push(evt);

        // Notify via port (non-blocking)
        try {
            if (window.SR_INSTANCE.port) {
                window.SR_INSTANCE.port.postMessage({ type: "new_event", data: evt });
            }
        } catch (e) { }

        // Process queue if not already writing
        processQueue();
    }

    function processQueue() {
        if (isWriting || eventQueue.length === 0) return;

        isWriting = true;

        // Take all pending events
        const eventsToWrite = eventQueue.splice(0, eventQueue.length);

        try {
            chrome.storage.local.get(['eventBuffer'], (data) => {
                const buf = data.eventBuffer || [];
                // Push ALL queued events
                eventsToWrite.forEach(e => buf.push(e));
                chrome.storage.local.set({ eventBuffer: buf }, () => {
                    console.log(`💾 Wrote ${eventsToWrite.length} events (total: ${buf.length})`);
                    isWriting = false;
                    // Process any events that came in while we were writing
                    if (eventQueue.length > 0) {
                        processQueue();
                    }
                });
            });
        } catch (e) {
            isWriting = false;
            stopRecording(true);
        }
    }

    try {
        chrome.runtime.onMessage.addListener((req) => {
            if (req.action === "stop_capture") stopRecording();
            if (req.action === "ping_state") window.SR_INSTANCE.checkState();
            if (req.action === "record_event" && req.event) {
                console.log("📥 Received external event:", req.event);
                pushAndEmit(req.event);
            }
        });
    } catch (e) { }
})();