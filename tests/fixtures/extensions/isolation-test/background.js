// Test extension background page / event script
let memoryMarker = null;

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  const { action, key, value, tabId, url } = request || {};

  if (action === "ping") {
    sendResponse({ ok: true, id: chrome.runtime.id, marker: memoryMarker });
    return true;
  }

  if (action === "setMemoryMarker") {
    memoryMarker = value;
    sendResponse({ ok: true, value: memoryMarker });
    return true;
  }

  if (action === "getMemoryMarker") {
    sendResponse({ ok: true, value: memoryMarker });
    return true;
  }

  if (action === "setStorage") {
    const data = {};
    data[key] = value;
    chrome.storage.local.set(data, () => {
      sendResponse({ ok: true, set: data });
    });
    return true;
  }

  if (action === "getStorage") {
    chrome.storage.local.get([key], (result) => {
      sendResponse({ ok: true, value: result ? result[key] : undefined });
    });
    return true;
  }

  if (action === "queryTabs") {
    try {
      chrome.tabs.query({}, (tabs) => {
        const safeTabs = (tabs || []).map(t => ({ id: t.id, url: t.url, title: t.title }));
        sendResponse({ ok: true, tabs: safeTabs });
      });
    } catch (err) {
      sendResponse({ ok: false, error: err.message });
    }
    return true;
  }

  if (action === "navigateTab") {
    try {
      chrome.tabs.update(tabId, { url }, (tab) => {
        const lastErr = chrome.runtime.lastError;
        if (lastErr) {
          sendResponse({ ok: false, error: lastErr.message });
        } else {
          sendResponse({ ok: true, tab: tab ? { id: tab.id, url: tab.url } : null });
        }
      });
    } catch (err) {
      sendResponse({ ok: false, error: err.message });
    }
    return true;
  }

  if (action === "executeScript") {
    try {
      chrome.tabs.executeScript(tabId, {
        code: "window.__scriptInjected = true; 'INJECTED_OK';"
      }, (results) => {
        const lastErr = chrome.runtime.lastError;
        if (lastErr) {
          sendResponse({ ok: false, error: lastErr.message });
        } else {
          sendResponse({ ok: true, results });
        }
      });
    } catch (err) {
      sendResponse({ ok: false, error: err.message });
    }
    return true;
  }

  sendResponse({ ok: false, error: "unknown_action" });
  return true;
});
