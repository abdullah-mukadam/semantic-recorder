import { getSession } from './db.js';

const params = new URLSearchParams(window.location.search);
const id = params.get('id');
const header = document.getElementById('header');
const container = document.getElementById('player');

async function play() {
    if (!id) {
        header.innerText = "Error: No Session ID.";
        return;
    }

    try {
        header.innerText = "Loading session...";
        const session = await getSession(id);
        if (!session) {
            header.innerText = "Session Not Found";
            return;
        }

        const events = session.events || [];
        header.innerText = `Replaying ${events.length} events...`;
        container.innerHTML = '';

        // Fetch rrweb library
        let rrwebScript = '';
        try {
            const resp = await fetch(chrome.runtime.getURL('lib/rrweb.min.js'));
            rrwebScript = await resp.text();
            console.log("✅ rrweb library loaded from extension");
        } catch (e) {
            header.innerText = "Error: Failed to load rrweb library locally.";
            console.error(e);
            return;
        }

        // Base64 encode the events to prevent <script> tags inside JSON from breaking the HTML
        const eventsJson = JSON.stringify(events);
        // Use utf-8 compatible base64 encoding
        const eventsBase64 = btoa(unescape(encodeURIComponent(eventsJson)));

        // Construct HTML with inline script
        const html = `
        <!DOCTYPE html>
        <html>
        <head>
            <style>
                body { margin: 0; overflow: hidden; background: #fff; }
                .rr-player { width: 100vw; height: 100vh; }
                .error { padding: 20px; color: red; font-family: sans-serif; }
            </style>
            <!-- Try CDN CSS, fallback to nothing -->
            <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/rrweb@latest/dist/rrweb.min.css"/>
        </head>
        <body>
            <div id="player"></div>
            <script>
                // Inline rrweb library
                ${rrwebScript}
            </script>
            <script>
                console.log("🥪 Sandbox loaded via srcdoc");

                // Patch scrollTo
                try {
                    window.scrollTo = () => {};
                    Element.prototype.scrollTo = () => {};
                } catch (e) {}

                try {
                    // Unwrap events (Base64 decoded to avoid script tag breakage)
                    // 🔧 FIX: Properly decode UTF-8 by reversing btoa(unescape(encodeURIComponent()))
                    const rawEventsStr = decodeURIComponent(escape(atob("${eventsBase64}")));
                    const rawEvents = JSON.parse(rawEventsStr);
                    
                    const rrEvents = rawEvents
                        .filter(e => e && e.source === 'rrweb' && e.data)
                        .map(e => e.data)
                        .sort((a, b) => a.timestamp - b.timestamp);
                    
                    const customEvents = rawEvents.filter(e => e && e.source === 'custom');

                    const snapshotIndex = rrEvents.findIndex(e => e.type === 2);
                    const playableEvents = snapshotIndex > 0 ? rrEvents.slice(snapshotIndex) : rrEvents;

                    if (playableEvents.length < 2) {
                        document.body.innerHTML = '<div class="error">Not enough events</div>';
                    } else {
                         // Tab Switch Notification
                        const notification = document.createElement('div');
                        notification.style.cssText = 'position: absolute; top: 20px; left: 50%; transform: translateX(-50%); background: rgba(0,0,0,0.8); color: white; padding: 10px 20px; border-radius: 5px; font-family: sans-serif; font-size: 14px; pointer-events: none; opacity: 0; transition: opacity 0.3s; z-index: 9999;';
                        document.body.appendChild(notification);

                        const replayer = new rrweb.Replayer(playableEvents, {
                            root: document.getElementById('player'),
                            mouseTail: false,
                            triggerFocus: false,
                            useVirtualDom: true
                        });
                        replayer.play();

                         // Tab monitoring
                        let lastIdx = -1;
                        setInterval(() => {
                            const currentTime = replayer.getCurrentTime(); 
                            const absoluteTime = (playableEvents[0]?.timestamp || 0) + currentTime;
                            customEvents.forEach((e, i) => {
                                if (e.type === 'tab_switch' && i > lastIdx) {
                                    if (e.timestamp <= absoluteTime) {
                                        notification.innerText = 'Switched to: ' + (e.data?.title || 'Unknown Tab');
                                        notification.style.opacity = '1';
                                        setTimeout(() => { notification.style.opacity = '0'; }, 3000);
                                        lastIdx = i;
                                    }
                                }
                            });
                        }, 200);
                    }
                } catch (err) {
                    console.error(err);
                    document.body.innerHTML = '<div class="error">' + err.message + '</div>';
                }
            </script>
        </body>
        </html>
        `;

        const iframe = document.createElement('iframe');
        iframe.style.cssText = 'width: 100%; height: 100%; border: none;';
        iframe.setAttribute('sandbox', 'allow-scripts');
        iframe.srcdoc = html;
        container.appendChild(iframe);
        header.innerText = "Playing..." + (events.length) + " events";

    } catch (err) {
        header.innerText = `Error: ${err.message}`;
    }
}

play();