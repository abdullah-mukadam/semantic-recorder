import { saveSession, getAllSessions } from './db.js';
import { exportToProtobuf } from './proto_export.js';

const startBtn = document.getElementById('startBtn');
const stopBtn = document.getElementById('stopBtn');
const feedList = document.getElementById('feedList');
const savedList = document.getElementById('savedList');
const timerDisplay = document.getElementById('timer');
const recDot = document.getElementById('recDot');
const statusText = document.getElementById('statusText');

let recordingInterval, startTime;

// --- Init ---
sendMessageToTabs("ping_state");

// --- Port Listener ---
chrome.runtime.onConnect.addListener((port) => {
    if (port.name === "recorder_feed") {
        port.onMessage.addListener((msg) => {
            if (msg.type === "new_event") handleNewEvent(msg.data);
        });
    }
});
chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "new_event") handleNewEvent(msg.data);
});

function handleNewEvent(data) {
    if (data.source === "custom") {
        const div = document.createElement('div');
        div.className = 'event-card';
        div.innerHTML = `
      <span class="badge ${data.type}">${data.type.toUpperCase()}</span> 
      ${data.value || data.target?.tag || data.action || ''}
    `;
        feedList.appendChild(div);
        feedList.scrollTop = feedList.scrollHeight;
    }
}

// --- Tabs ---
document.getElementById('tabFeed').onclick = () => switchTab('viewFeed', 'tabFeed');
document.getElementById('tabSessions').onclick = () => {
    switchTab('viewSessions', 'tabSessions');
    loadSessions();
};

function switchTab(viewId, tabId) {
    document.querySelectorAll('.content-area').forEach(el => el.classList.add('hidden'));
    document.getElementById(viewId).classList.remove('hidden');
    document.querySelectorAll('.tab').forEach(el => el.classList.remove('active'));
    document.getElementById(tabId).classList.add('active');
}

// --- Controls ---
startBtn.onclick = async () => {
    // 1. Reset Global State
    await chrome.storage.local.set({ eventBuffer: [], isRecording: true, startTime: Date.now() });

    // 2. Initial Injection (Try to fetch zombies)
    // We don't await this because if there are no tabs, it's fine.
    // The background script will catch new navigations.
    injectScriptsIntoAllTabs().catch(console.error);

    // 3. UI
    setRecordingUI(true);
};

stopBtn.onclick = async () => {
    // 1. Update State
    await chrome.storage.local.set({ isRecording: false });
    sendMessageToTabs("stop_capture");
    setRecordingUI(false);

    // 2. Process Buffer
    const data = await chrome.storage.local.get(['eventBuffer']);
    let events = data.eventBuffer || [];

    if (events.length > 0) {
        // Sort critical for replay timeline
        events.sort((a, b) => a.timestamp - b.timestamp);
        await saveSession(events);
        loadSessions();
        switchTab('viewSessions', 'tabSessions');
        chrome.storage.local.set({ eventBuffer: [] });
    } else {
        alert("No events captured.");
    }
};

async function injectScriptsIntoAllTabs() {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
        // Skip restricted urls
        if (!tab.url || tab.url.startsWith('chrome://') || tab.url.startsWith('edge://') || tab.url.startsWith('about:')) continue;
        try {
            await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['lib/rrweb-record.min.js'] });
            await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
        } catch (err) {
            // Ignore injection errors
        }
    }
}

function sendMessageToTabs(action) {
    chrome.tabs.query({}, (tabs) => {
        tabs.forEach(tab => chrome.tabs.sendMessage(tab.id, { action }).catch(() => { }));
    });
}

function setRecordingUI(isRecording) {
    startBtn.classList.toggle('hidden', isRecording);
    stopBtn.classList.toggle('hidden', !isRecording);
    recDot.classList.toggle('active', isRecording);
    statusText.innerText = isRecording ? "Recording..." : "Ready";

    if (isRecording) {
        feedList.innerHTML = '';
        startTime = Date.now();
        recordingInterval = setInterval(() => {
            const diff = Math.floor((Date.now() - startTime) / 1000);
            timerDisplay.innerText = new Date(diff * 1000).toISOString().substr(14, 5);
        }, 1000);
    } else {
        clearInterval(recordingInterval);
    }
}

// --- Sessions ---
async function loadSessions() {
    const sessions = await getAllSessions();
    savedList.innerHTML = '';

    sessions.sort((a, b) => b.timestamp - a.timestamp).forEach(sess => {
        const item = document.createElement('div');
        item.className = 'session-item';

        const durationMs = sess.duration; // Already in ms from db.js
        const seconds = Math.floor(durationMs / 1000);
        const mm = Math.floor(seconds / 60).toString().padStart(2, '0');
        const ss = (seconds % 60).toString().padStart(2, '0');

        item.innerHTML = `
      <div class="sess-meta">
        <strong>${mm}:${ss}</strong>
        <small>${sess.events.length} Events</small>
      </div>
      <div class="sess-controls">
        <button class="btn-sm play-btn">▶ Replay</button>
        <button class="btn-sm json-btn">JSON</button>
        <button class="btn-sm proto-btn">Proto</button>
        <button class="btn-sm upload-btn">☁️ Upload</button>
      </div>
    `;

        item.querySelector('.play-btn').onclick = () => chrome.tabs.create({ url: `replay.html?id=${sess.id}` });
        item.querySelector('.json-btn').onclick = () => downloadBlob(sess.events, `hybrid_${sess.id}.json`, 'application/json');
        item.querySelector('.proto-btn').onclick = async () => {
            try {
                const buffer = await exportToProtobuf(sess.events);
                const blob = new Blob([buffer], { type: "application/octet-stream" });
                const url = URL.createObjectURL(blob);
                chrome.downloads.download({ url, filename: `hybrid_${sess.id}.bin` });
            } catch (e) { console.error(e); alert("Proto Error: " + e.message); }
        };

        // Upload Handler
        item.querySelector('.upload-btn').onclick = async () => {
            const uploadUrl = document.getElementById('uploadUrl').value;
            if (!uploadUrl) {
                alert("Please enter an Upload URL first.");
                return;
            }

            const btn = item.querySelector('.upload-btn');
            const originalText = btn.innerText;
            btn.innerText = "⏳...";
            btn.disabled = true;

            try {
                // Prepare payload
                const payload = {
                    sessionId: sess.id,
                    timestamp: sess.timestamp,
                    duration: sess.duration,
                    events: sess.events
                };

                const response = await fetch(uploadUrl, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });

                if (response.ok) {
                    btn.innerText = "✅ Done";
                    setTimeout(() => { btn.innerText = originalText; btn.disabled = false; }, 2000);
                } else {
                    throw new Error(`Server returned ${response.status}`);
                }
            } catch (err) {
                console.error("Upload failed", err);
                alert("Upload failed: " + err.message);
                btn.innerText = "❌ Error";
                setTimeout(() => { btn.innerText = originalText; btn.disabled = false; }, 2000);
            }
        };
        savedList.appendChild(item);
    });
}

function downloadBlob(data, filename, type) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type });
    const url = URL.createObjectURL(blob);
    chrome.downloads.download({ url, filename });
}

// Opens replay by downloading a self-contained HTML file
async function openReplayInBlob(session) {
    // Unwrap rrweb events
    const rrwebEvents = session.events
        .filter(e => e && e.source === 'rrweb' && e.data)
        .map(e => e.data)
        .sort((a, b) => a.timestamp - b.timestamp);

    // Find snapshot and slice from there
    const snapshotIdx = rrwebEvents.findIndex(e => e.type === 2);
    const playableEvents = snapshotIdx > 0 ? rrwebEvents.slice(snapshotIdx) : rrwebEvents;

    if (playableEvents.length < 2) {
        alert("Not enough events for replay.");
        return;
    }

    // Fetch rrweb library and CSS from CDN
    let rrwebJS = '';
    let rrwebCSS = '';
    try {
        const [jsRes, cssRes] = await Promise.all([
            fetch('https://cdn.jsdelivr.net/npm/rrweb@2.0.0-alpha.11/dist/rrweb.min.js'),
            fetch('https://cdn.jsdelivr.net/npm/rrweb@2.0.0-alpha.11/dist/rrweb.min.css')
        ]);
        rrwebJS = await jsRes.text();
        rrwebCSS = await cssRes.text();
    } catch (e) {
        alert('Failed to fetch rrweb library: ' + e.message);
        return;
    }

    const eventsJson = JSON.stringify(playableEvents);

    const html = `<!DOCTYPE html>
<html>
<head>
    <title>Replay - ${new Date(session.timestamp).toLocaleString()}</title>
    <style>${rrwebCSS}</style>
    <style>
        body { margin: 0; background: #111; font-family: sans-serif; }
        #header { padding: 10px; color: #fff; background: #222; text-align: center; }
        #player { width: 100vw; height: calc(100vh - 40px); background: #fff; }
    </style>
</head>
<body>
<div id="header">Loading replay...</div>
<div id="player"></div>
<script>${rrwebJS}</script>
<script>
    const events = ${eventsJson};
    document.getElementById('header').innerText = 'Playing ' + events.length + ' frames';
    try {
        const replayer = new rrweb.Replayer(events, {
            root: document.getElementById('player'),
            mouseTail: false,
        });
        replayer.play();
    } catch (e) {
        document.getElementById('header').innerText = 'Error: ' + e.message;
        console.error(e);
    }
</script>
</body>
</html>`;

    // Download and auto-open (blob URLs have CSP restrictions)
    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    chrome.downloads.download({
        url,
        filename: `replay_${session.id}.html`,
        saveAs: false
    }, (downloadId) => {
        if (downloadId) {
            // Auto-open after short delay to ensure download completes
            setTimeout(() => {
                chrome.downloads.open(downloadId);
            }, 500);
        }
    });
}

loadSessions();