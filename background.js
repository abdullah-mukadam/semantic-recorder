// 1. Open Side Panel on Action Click
chrome.action.onClicked.addListener((tab) => {
    chrome.sidePanel.open({ windowId: tab.windowId });
});

// 2. Persistent Recording Logic
// If the user navigates while recording, we must re-inject logic immediately.
chrome.webNavigation.onCommitted.addListener(async (details) => {
    // Only care about main frame navigation
    if (details.frameId !== 0) return;

    // Check if we are currently recording
    const data = await chrome.storage.local.get(['isRecording']);
    if (!data.isRecording) return;

    console.log(`🧭 Navigation detected to ${details.url}. Re-injecting recorder...`);

    try {
        await chrome.scripting.executeScript({
            target: { tabId: details.tabId },
            files: ['lib/rrweb-record.min.js']
        });
        await chrome.scripting.executeScript({
            target: { tabId: details.tabId },
            files: ['content.js']
        });
        console.log("✅ Re-injected successfully.");
    } catch (err) {
        console.warn("⚠️ Injection failed (likely restricted URL):", err);
    }
});

// 3. Tab Switching Logic
chrome.tabs.onActivated.addListener(async (activeInfo) => {
    const data = await chrome.storage.local.get(['isRecording']);
    if (!data.isRecording) return;

    console.log(`Tab ${activeInfo.tabId} activated. Pinging state...`);

    // Get tab details for the event
    let tabDetails = {};
    try {
        const tab = await chrome.tabs.get(activeInfo.tabId);
        tabDetails = {
            tabId: activeInfo.tabId,
            url: tab.url,
            title: tab.title
        };
    } catch (e) {
        console.warn("Failed to get tab details", e);
    }

    // Prepare the event
    const tabSwitchEvent = {
        source: "custom",
        type: "tab_switch",
        timestamp: Date.now(),
        data: tabDetails
    };

    // 1. Ping the new tab to wake up immediately
    chrome.tabs.sendMessage(activeInfo.tabId, { action: "ping_state" })
        .then(() => {
            // If ping succeeds, also send the tab switch event
            // using a small delay to ensure the content script is ready/listening
            setTimeout(() => {
                chrome.tabs.sendMessage(activeInfo.tabId, {
                    action: "record_event",
                    event: tabSwitchEvent
                }).catch(err => console.log("Failed to send tab switch event", err));
            }, 100);
        })
        .catch(() => {
            // If ping fails, script might not be injected. Inject it.
            console.log("Ping failed. Injecting recorder...");
            chrome.scripting.executeScript({
                target: { tabId: activeInfo.tabId },
                files: ['lib/rrweb-record.min.js']
            }).then(() => {
                return chrome.scripting.executeScript({
                    target: { tabId: activeInfo.tabId },
                    files: ['content.js']
                });
            }).then(() => {
                // After successful injection, send the event
                setTimeout(() => {
                    chrome.tabs.sendMessage(activeInfo.tabId, {
                        action: "record_event",
                        event: tabSwitchEvent
                    }).catch(err => console.log("Failed to send tab switch event after injection", err));
                }, 500); // Slightly longer delay after injection
            }).catch(err => console.log("Injection on switch failed", err));
        });
});