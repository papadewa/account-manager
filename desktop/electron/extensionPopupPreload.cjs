// Preload script for extension action popups
// Bridges Chrome Extension APIs (notably chrome.cookies) to Electron session.cookies in the active account partition.
const { ipcRenderer, webFrame, contextBridge } = require("electron");

try {
  const bridge = {
    get: (details) => ipcRenderer.invoke("extensions:cookies:get", details),
    getAll: (details) => ipcRenderer.invoke("extensions:cookies:getAll", details),
    set: (details) => ipcRenderer.invoke("extensions:cookies:set", details),
    remove: (details) => ipcRenderer.invoke("extensions:cookies:remove", details),
    getAllCookieStores: () => ipcRenderer.invoke("extensions:cookies:getAllCookieStores"),
  };

  if (process.contextIsolated && contextBridge && typeof contextBridge.exposeInMainWorld === "function") {
    contextBridge.exposeInMainWorld("__amCookieBridge", bridge);
  } else {
    window.__amCookieBridge = bridge;
  }

  // Inject polyfills directly into the main world before extension scripts execute
  webFrame.executeJavaScript(`
    (function() {
      if (window.__amCookiesPolyfilled) return;
      window.__amCookiesPolyfilled = true;

      var bridge = window.__amCookieBridge;
      if (!bridge) return;

      if (!window.chrome) {
        window.chrome = {};
      }

      // 1. chrome.cookies Polyfill
      if (!window.chrome.cookies) {
        function wrapCallback(promise, callback, fallbackValue) {
          if (typeof callback === "function") {
            promise.then(function(res) {
              try {
                callback(res);
              } catch (err) {
                console.error("[chrome.cookies] callback error:", err);
              }
            }).catch(function(err) {
              console.warn("[chrome.cookies] error:", err);
              try {
                callback(fallbackValue);
              } catch (e) {
                console.error("[chrome.cookies] callback error:", e);
              }
            });
            return promise;
          }
          return promise;
        }

        var cookiesShim = {
          get: function(details, callback) {
            var p = bridge.get(details || {}).then(function(res) {
              return res || null;
            }).catch(function() {
              return null;
            });
            return wrapCallback(p, callback, null);
          },
          getAll: function(details, callback) {
            var actualDetails = details;
            var actualCallback = callback;
            if (typeof actualDetails === "function") {
              actualCallback = actualDetails;
              actualDetails = {};
            }
            var p = bridge.getAll(actualDetails || {}).then(function(res) {
              return Array.isArray(res) ? res : [];
            }).catch(function() {
              return [];
            });
            return wrapCallback(p, actualCallback, []);
          },
          set: function(details, callback) {
            var p = bridge.set(details || {}).then(function(res) {
              return res || null;
            }).catch(function() {
              return null;
            });
            return wrapCallback(p, callback, null);
          },
          remove: function(details, callback) {
            var p = bridge.remove(details || {}).then(function(res) {
              return res || null;
            }).catch(function() {
              return null;
            });
            return wrapCallback(p, callback, null);
          },
          getAllCookieStores: function(callback) {
            var p = bridge.getAllCookieStores().then(function(res) {
              return Array.isArray(res) ? res : [{ id: "0", tabIds: [] }];
            }).catch(function() {
              return [{ id: "0", tabIds: [] }];
            });
            return wrapCallback(p, callback, [{ id: "0", tabIds: [] }]);
          },
          onChanged: {
            addListener: function() {},
            removeListener: function() {},
            hasListener: function() { return false; },
          }
        };

        try {
          Object.defineProperty(window.chrome, "cookies", {
            value: cookiesShim,
            writable: true,
            configurable: true,
            enumerable: true,
          });
        } catch (e) {
          window.chrome.cookies = cookiesShim;
        }
      }

      // 2. chrome.declarativeNetRequest Safe Enum & Method Shim
      if (!window.chrome.declarativeNetRequest) {
        var dnrShim = {
          RuleActionType: {
            BLOCK: "block",
            REDIRECT: "redirect",
            ALLOW: "allow",
            UPGRADE_SCHEME: "upgradeScheme",
            MODIFY_HEADERS: "modifyHeaders",
            ALLOW_ALL_REQUESTS: "allowAllRequests",
          },
          ResourceType: {
            MAIN_FRAME: "main_frame",
            SUB_FRAME: "sub_frame",
            STYLESHEET: "stylesheet",
            SCRIPT: "script",
            IMAGE: "image",
            FONT: "font",
            OBJECT: "object",
            XMLHTTPREQUEST: "xmlhttprequest",
            PING: "ping",
            CSP_REPORT: "csp_report",
            MEDIA: "media",
            WEBSOCKET: "websocket",
            WEBTRANSPORT: "webtransport",
            WEBBUNDLE: "webbundle",
            OTHER: "other",
          },
          updateDynamicRules: function(_options, callback) {
            if (typeof callback === "function") setTimeout(callback, 0);
            return Promise.resolve();
          },
          getDynamicRules: function(callback) {
            if (typeof callback === "function") setTimeout(function() { callback([]); }, 0);
            return Promise.resolve([]);
          },
          updateSessionRules: function(_options, callback) {
            if (typeof callback === "function") setTimeout(callback, 0);
            return Promise.resolve();
          },
          getSessionRules: function(callback) {
            if (typeof callback === "function") setTimeout(function() { callback([]); }, 0);
            return Promise.resolve([]);
          },
        };
        try {
          Object.defineProperty(window.chrome, "declarativeNetRequest", {
            value: dnrShim,
            writable: true,
            configurable: true,
            enumerable: true,
          });
        } catch (e) {
          window.chrome.declarativeNetRequest = dnrShim;
        }
      }

      // 3. chrome.browsingData Safe Removal Shim
      if (!window.chrome.browsingData) {
        var browsingDataShim = {
          remove: function(_options, _dataToRemove, callback) {
            if (typeof callback === "function") setTimeout(callback, 0);
            return Promise.resolve();
          },
          removeCache: function(_options, callback) {
            if (typeof callback === "function") setTimeout(callback, 0);
            return Promise.resolve();
          },
          removeCookies: function(_options, callback) {
            if (typeof callback === "function") setTimeout(callback, 0);
            return Promise.resolve();
          },
          removeLocalStorage: function(_options, callback) {
            if (typeof callback === "function") setTimeout(callback, 0);
            return Promise.resolve();
          },
        };
        try {
          Object.defineProperty(window.chrome, "browsingData", {
            value: browsingDataShim,
            writable: true,
            configurable: true,
            enumerable: true,
          });
        } catch (e) {
          window.chrome.browsingData = browsingDataShim;
        }
      }
    })();
  `);
} catch (err) {
  console.error("[extensionPopupPreload] Initialization error:", err);
}
