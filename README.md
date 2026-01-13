# Semantic Recorder

A Chrome extension that captures user interactions (clicks, inputs, copy/paste, tab switches) alongside full DOM snapshots using [rrweb](https://github.com/rrweb-io/rrweb). Designed for creating automation workflows, user journey analysis, and session replay.

## 📑 Navigation

- [✨ Features](#-features)
- [🚀 Installation & Setup](#-installation--setup)
- [📖 Usage](#-usage)
- [🏗️ Architecture](#️-architecture)
- [📦 Event Types](#-event-types)
- [🔧 Troubleshooting](#-troubleshooting)
- [🛠️ Development](#️-development)
- [📄 License](#-license)

---

## ✨ Features

- **Full DOM Recording**: Uses rrweb to capture complete page snapshots and incremental mutations
- **Semantic Event Capture**: Records high-level user actions (clicks, inputs, keyboard shortcuts, clipboard operations)
- **Tab Switch Tracking**: Seamlessly tracks navigation across multiple browser tabs
- **Live Preview**: Side panel shows real-time event feed during recording
- **Session Replay**: Built-in player to replay recorded sessions
- **Multiple Export Formats**: JSON and compact Protobuf binary export
- **Direct Upload**: Upload sessions to a remote endpoint

---

## 🚀 Installation & Setup

### Prerequisites
- Google Chrome (or Chromium-based browser)
- Developer mode enabled in Chrome

### Steps

1. **Clone or Download** this repository:
   ```bash
   git clone <repository-url>
   cd semantic-recorder
   ```

2. **Open Chrome Extensions**:
   - Navigate to `chrome://extensions/`
   - Enable **Developer mode** (toggle in top-right corner)

3. **Load the Extension**:
   - Click **"Load unpacked"**
   - Select the `semantic-recorder` folder

4. **Pin the Extension** (optional):
   - Click the puzzle icon in Chrome toolbar
   - Pin "Hybrid Semantic Recorder" for easy access

---

## 📖 Usage

### Starting a Recording

1. Click the extension icon in your toolbar to open the **Side Panel**
2. Click **"Start Recording"**
3. Browse normally - all interactions will be captured
4. Switch between tabs freely - tab switches are tracked automatically
5. Click **"Stop & Save"** when finished

### Viewing Recorded Sessions

1. Switch to the **"Saved Sessions"** tab in the side panel
2. Each session shows:
   - Duration
   - Number of captured events
   - Action buttons

### Exporting Sessions

| Button | Format | Description |
|--------|--------|-------------|
| **▶ Replay** | - | Opens built-in replayer in new tab |
| **JSON** | `.json` | Full event dump (rrweb + custom events) |
| **Proto** | `.bin` | Compact binary protobuf (semantic events only) |
| **☁️ Upload** | - | POST session to configured URL |

### Upload Configuration

To use the upload feature:
1. Enter your endpoint URL in the **"Upload URL"** field
2. Click **☁️ Upload** on any session
3. The session is POST'd as JSON with this structure:

```json
{
  "sessionId": 1,
  "timestamp": 1736776800000,
  "duration": 45000,
  "events": [...]
}
```

---

## 🏗️ Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        Side Panel (Controller)                  │
│   sidepanel.js - UI, storage management, session export         │
└────────────────────────────┬────────────────────────────────────┘
                             │ chrome.storage.local
                             │ Port: recorder_feed
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│                      Content Script (Recorder)                  │
│   content.js - Injected into pages, captures events             │
│   └── rrweb-record.min.js - DOM snapshot library                │
└────────────────────────────┬────────────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│                    Background Script (Coordinator)              │
│   background.js - Tab switching, navigation, script injection   │
└─────────────────────────────────────────────────────────────────┘
```

### Key Files

| File | Purpose |
|------|---------|
| `manifest.json` | Extension configuration (MV3) |
| `background.js` | Service worker - handles tab events, navigation |
| `content.js` | Injected into pages - captures DOM and user events |
| `sidepanel.js` | Side panel UI - controls, live feed, session management |
| `sidepanel.html/css` | Side panel markup and styles |
| `replay.js` | Session replay logic |
| `replay.html` | Replay page container |
| `db.js` | IndexedDB wrapper for session persistence |
| `proto_export.js` | Manual protobuf encoder (CSP-safe, no eval) |
| `schema.proto` | Protobuf schema definition |
| `lib/` | rrweb libraries (record + replay) |

---

## 📦 Event Types

### RRWeb Events (source: "rrweb")

| Type | Name | Description |
|------|------|-------------|
| 2 | Full Snapshot | Complete DOM state (required for replay) |
| 3 | Incremental | DOM mutations, input changes |
| 4 | Meta | Page metadata (URL, viewport) |

### Custom Events (source: "custom")

| Type | Fields | Description |
|------|--------|-------------|
| `click` | `target` | User clicked an element |
| `input` | `value`, `target` | Text entered (debounced 500ms) |
| `copy` | `text`, `target` | Ctrl/Cmd+C or context menu copy |
| `cut` | `text`, `target` | Ctrl/Cmd+X |
| `paste` | `text`, `target` | Ctrl/Cmd+V |
| `keydown` | `key`, `shortcut`, `modifiers`, `target` | Key press with modifier detection |
| `tab_switch` | `data.tabId`, `data.url`, `data.title` | User switched browser tabs |

---

## 🔧 Troubleshooting

### No events captured
- Ensure the tab URL is not a restricted page (`chrome://`, `edge://`, extension pages)
- Check the browser console for errors (right-click extension icon → Inspect popup)

### Replay not working
- Ensure the session has a Type 2 snapshot (check JSON export)
- Try exporting to JSON and checking if `source: "rrweb"` events exist

### Extension context invalidated
- The extension was reloaded while recording. Restart Chrome or reload the extension.

---

## 🛠️ Development

### Modifying the Code

1. Make changes to `.js` files
2. Go to `chrome://extensions/`
3. Click the **↻ Reload** button on the extension
4. Refresh any open tabs to get the new content script

### Testing Tab Switching

1. Start recording
2. Open multiple tabs
3. Switch between them
4. Verify `tab_switch` events appear in the Live Feed
5. Stop and check the JSON export for `type: "tab_switch"` events

### Protobuf Schema

The `schema.proto` file defines the binary export format:

```protobuf
message HybridSession {
    repeated HybridEvent events = 1;
}

message HybridEvent {
    string source = 1;      // "custom" or "rrweb"
    double timestamp = 2;   // Epoch milliseconds
    string type = 3;        // Event type
    string action = 4;      // Action details
    string value = 5;       // Input value
    CustomTarget target = 6;
    string text = 7;        // Clipboard text
    string data = 8;        // JSON for complex data
}
```

---

## 📄 License

MIT License - See LICENSE file for details.

---

## 🙏 Acknowledgments

- [rrweb](https://github.com/rrweb-io/rrweb) - The amazing DOM recording library
