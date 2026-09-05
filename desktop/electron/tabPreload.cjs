// Preload script for isolated browser tab sessions
// Executes at document-start before any page scripts to suppress unsolicited conditional WebAuthn prompts
const { webFrame } = require("electron");

try {
  webFrame.executeJavaScript(`
    (function() {
      if (window.__amWebAuthnPatched) return;
      window.__amWebAuthnPatched = true;
      if (!navigator.credentials || typeof navigator.credentials.get !== 'function') return;
      var _orig = navigator.credentials.get.bind(navigator.credentials);
      navigator.credentials.get = function(options) {
        if (options && options.mediation === 'conditional') {
          return Promise.reject(new DOMException(
            'The operation either timed out or was not allowed.',
            'NotAllowedError'
          ));
        }
        return _orig(options);
      };
    })();
  `);
} catch (e) {}
