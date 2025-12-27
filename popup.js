const saveButton = document.getElementById("save");
const statusEl = document.getElementById("status");
const pageSizeEl = document.getElementById("pageSize");
const pageSizeLabelEl = document.getElementById("pageSizeLabel");
const scaleEl = document.getElementById("scale");
const singlePageEl = document.getElementById("singlePage");
const cssOptionEl = pageSizeEl.querySelector('option[value="css"]');
const controls = [saveButton, pageSizeEl, scaleEl, singlePageEl];
let inFlight = false;

function setStatus(message, type) {
  statusEl.textContent = message;
  statusEl.classList.remove("error", "success");
  if (type) {
    statusEl.classList.add(type);
  }
}

function setBusy(isBusy) {
  document.body.classList.toggle("busy", isBusy);
  controls.forEach((control) => {
    control.disabled = isBusy;
  });
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function syncPageSizeLabel() {
  pageSizeLabelEl.textContent = singlePageEl.checked
    ? "Page width"
    : "Page size";
  if (cssOptionEl) {
    cssOptionEl.textContent = "Use page CSS";
    cssOptionEl.hidden = singlePageEl.checked;
    cssOptionEl.disabled = singlePageEl.checked;
    if (singlePageEl.checked && pageSizeEl.value === "css") {
      pageSizeEl.value = "a4-portrait";
    }
  }
}

singlePageEl.addEventListener("change", syncPageSizeLabel);
syncPageSizeLabel();

saveButton.addEventListener("click", async () => {
  if (inFlight) {
    return;
  }
  inFlight = true;
  setStatus("Preparing PDF…");
  setBusy(true);

  try {
    const scaleValue = Number.parseFloat(scaleEl.value);
    if (Number.isNaN(scaleValue) || scaleValue < 0.1 || scaleValue > 2) {
      throw new Error("Scale must be between 0.1 and 2.");
    }

    const tab = await getActiveTab();
    if (!tab || !tab.id) {
      throw new Error("No active tab found.");
    }

    const response = await chrome.runtime.sendMessage({
      action: "save-pdf",
      tabId: tab.id,
      title: tab.title || "tab",
      pageSize: pageSizeEl.value,
      scale: scaleValue,
      singlePage: singlePageEl.checked
    });

    if (!response || !response.ok) {
      throw new Error(response?.error || "Failed to generate PDF.");
    }

    setStatus("Save dialog opened.", "success");
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    inFlight = false;
    setBusy(false);
  }
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.action !== "status") {
    return;
  }
  if (message?.text && inFlight) {
    setStatus(message.text);
  }
});
