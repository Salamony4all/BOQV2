// content.js - Automation Bridge Content Script
console.log("[Auto Browser Extension] Content script loaded on:", window.location.href);

// Flag that the extension is installed
document.documentElement.setAttribute("data-auto-browser-extension-installed", "true");

// Dispatch event in case the page is already listening
window.dispatchEvent(new CustomEvent("AutoBrowserExtensionReady"));

// Handle messages from the React web app page
window.addEventListener("message", (event) => {
  // Validate sender and source
  if (event.source !== window || !event.data || event.data.source !== "auto-browser-app") {
    return;
  }

  const { requestId, action, args } = event.data;
  const replyError = (msg) => {
    try {
      window.postMessage({ source: "auto-browser-extension", requestId, success: false, error: msg }, "*");
    } catch (_) { /* page gone — nothing to tell */ }
  };

  // Orphaned script after an extension reload: chrome.* is dead but our DOM
  // flag survives, so the page still talks to us. Answer plainly so the app
  // says "refresh" instead of hanging until its timeout.
  let alive = false;
  try { alive = Boolean(chrome && chrome.runtime && chrome.runtime.id); } catch (_) { alive = false; }
  if (!alive) { replyError("EXTENSION_RELOADED_REFRESH_PAGE"); return; }

  console.log("[Auto Browser Extension] Received request from page:", action, args);

  // Send request to background service worker
  try {
    chrome.runtime.sendMessage({ action, args }, (response) => {
      if (chrome.runtime.lastError) { replyError(chrome.runtime.lastError.message || "EXTENSION_RELOADED_REFRESH_PAGE"); return; }
      // Send response back to the page
      window.postMessage({
        source: "auto-browser-extension",
        requestId,
        success: response?.success !== false,
        result: response?.result,
        error: response?.error
      }, "*");
    });
  } catch (_) { replyError("EXTENSION_RELOADED_REFRESH_PAGE"); }
});

// Also listen for messages from the background service worker (e.g. status updates)
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  console.log("[Auto Browser Extension] Received message from background:", message);
  
  // Forward background events to the page
  window.postMessage({
    source: "auto-browser-extension-event",
    event: message.event,
    data: message.data
  }, "*");
  
  sendResponse({ success: true });
});

// Forward progress messages from target page to background service worker
if (window.location.host.includes("tenderboard.gov.om") || window.location.href.includes("mock-portal.html")) {
  window.addEventListener("message", (event) => {
    if (event.source === window && event.data && event.data.source === "auto-browser-target-page") {
      // Checked send: an unwatched promise rejection surfaces as
      // "Unchecked runtime.lastError" in the page console.
      try {
        if (!chrome?.runtime?.id) return;
        const p = chrome.runtime.sendMessage({ action: "reportProgress", args: event.data.data });
        if (p && typeof p.catch === "function") p.catch(() => {});
      } catch (_) { /* worker restarting — progress ping dropped, harmless */ }
    }
  });
}

// Dynamically build sandbox table based on active BOQ data stored in extension
window.addEventListener("DOMContentLoaded", () => {
  if (window.location.href.includes("mock-portal.html")) {
    console.log("[Auto Browser Extension] Sandbox page detected. Loading BOQ dataset...");
    chrome.storage.local.get(["boqData"], (data) => {
      if (data.boqData && data.boqData.length > 0) {
        const tbody = document.querySelector("table tbody");
        if (tbody) {
          tbody.innerHTML = "";
          data.boqData.forEach((item, index) => {
            const tr = document.createElement("tr");
            tr.className = "boq-row";
            const tdCode = document.createElement("td");
            tdCode.textContent = String(item.item_code || (index + 1));
            const tdDesc = document.createElement("td");
            tdDesc.textContent = String(item.description || 'Item Description');
            const tdQty = document.createElement("td");
            tdQty.textContent = String(item.quantity || 1);
            const tdRate = document.createElement("td");
            const rateInput = document.createElement("input");
            rateInput.type = "text";
            rateInput.name = `txtUnitRate_${index}`;
            rateInput.className = "rate-input";
            rateInput.placeholder = "0.000";
            tdRate.appendChild(rateInput);
            const tdTotal = document.createElement("td");
            const totalInput = document.createElement("input");
            totalInput.type = "text";
            totalInput.readOnly = true;
            totalInput.placeholder = "0.000";
            tdTotal.appendChild(totalInput);
            tr.append(tdCode, tdDesc, tdQty, tdRate, tdTotal);
            tbody.appendChild(tr);
          });
          console.log("[Auto Browser Extension] Sandbox table successfully populated with", data.boqData.length, "items.");
        }
      }
    });
  }
});

