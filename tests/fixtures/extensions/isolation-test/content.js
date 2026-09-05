// Minimal content script for isolation verification
window.__isolatedExtensionActive = true;
window.__extensionId = (typeof chrome !== "undefined" && chrome.runtime) ? chrome.runtime.id : undefined;

// Forward window messages to extension background script
window.addEventListener("message", (event) => {
  if (event.data && event.data.type === "AM_EXT_REQUEST") {
    chrome.runtime.sendMessage(event.data.payload, (response) => {
      window.postMessage({
        type: "AM_EXT_RESPONSE",
        requestId: event.data.requestId,
        response: response || { error: chrome.runtime.lastError ? chrome.runtime.lastError.message : "no_response" }
      }, "*");
    });
  }
});
