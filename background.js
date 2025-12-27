const PROTOCOL_VERSION = "1.3";

function toPromise(fn) {
  return (...args) =>
    new Promise((resolve, reject) => {
      fn(...args, (result) => {
        const err = chrome.runtime.lastError;
        if (err) {
          reject(err);
          return;
        }
        resolve(result);
      });
    });
}

const attachDebugger = toPromise(chrome.debugger.attach);
const detachDebugger = toPromise(chrome.debugger.detach);
const sendCommand = toPromise(chrome.debugger.sendCommand);
const downloadFile = toPromise(chrome.downloads.download);
const getTab = toPromise(chrome.tabs.get);

const PAGE_SIZES = {
  a4: { width: 8.2677, height: 11.6929 },
  a3: { width: 11.6929, height: 16.5354 },
  a5: { width: 5.8268, height: 8.2677 },
  letter: { width: 8.5, height: 11 },
  legal: { width: 8.5, height: 14 },
  tabloid: { width: 11, height: 17 }
};

const SINGLE_PAGE_ITERATIONS = 16;
const MAX_PAPER_SIZE_IN = 1000;
const PAGE_REGEX = /\/Type\s{0,20}\/Page\b/g;

function isRestrictedUrl(url = "") {
  return (
    url.startsWith("chrome://") ||
    url.startsWith("chrome-extension://") ||
    url.startsWith("edge://") ||
    url.startsWith("about:")
  );
}

function sanitizeFilename(value) {
  return value
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

async function generatePdf(tabId, title, options) {
  const target = { tabId };
  await attachDebugger(target, PROTOCOL_VERSION);
  let breakResetId = null;

  try {
    await sendCommand(target, "Emulation.setEmulatedMedia", { media: "screen" });
    await sendCommand(target, "Page.enable");
    breakResetId = options?.singlePage ? createBreakResetId() : null;
    if (breakResetId) {
      await injectPrintBreakReset(target, breakResetId);
    }

    const pdfResult = options?.singlePage
      ? await printSinglePagePdf(target, options)
      : await sendCommand(target, "Page.printToPDF", {
          printBackground: true,
          displayHeaderFooter: false,
          ...(await buildPdfOptions(options))
        });

    const filename = `${sanitizeFilename(title || "tab") || "tab"}.pdf`;
    const dataUrl = `data:application/pdf;base64,${pdfResult.data}`;

    await downloadFile({
      url: dataUrl,
      filename,
      saveAs: true
    });
  } finally {
    try {
      if (breakResetId) {
        await removePrintBreakReset(target, breakResetId);
      }
      await sendCommand(target, "Emulation.setEmulatedMedia", { media: "" });
    } catch (error) {
      // Ignore cleanup errors.
    }
    await detachDebugger(target).catch(() => {});
  }
}

async function buildPdfOptions(options = {}) {
  const { pageSize = "css", scale = 1 } = options;
  const clampedScale = Math.min(2, Math.max(0.1, Number(scale) || 1));
  const size = resolvePageSize(pageSize);

  if (!size) {
    return {
      preferCSSPageSize: true,
      scale: clampedScale
    };
  }

  return {
    preferCSSPageSize: false,
    paperWidth: size.width,
    paperHeight: size.height,
    scale: clampedScale
  };
}

async function printSinglePagePdf(target, options = {}) {
  const { scale = 1, pageSize = "css" } = options;
  const clampedScale = Math.min(2, Math.max(0.1, Number(scale) || 1));
  const size = resolvePageSize(pageSize);

  if (!size) {
    throw new Error("Choose a page width for single-page mode.");
  }

  const widthIn = size.width;
  const maxResult = await printPdfWithPaperSize(
    target,
    widthIn,
    MAX_PAPER_SIZE_IN,
    clampedScale
  );
  if (countPdfPages(maxResult.data) > 1) {
    throw new Error(
      "Page is too tall to fit on one PDF page at this width and scale."
    );
  }

  let low = 0.1;
  let high = MAX_PAPER_SIZE_IN;
  let bestData = maxResult.data;

  for (let i = 0; i < SINGLE_PAGE_ITERATIONS; i += 1) {
    emitStatus(
      `Single-page search ${i + 1}/${SINGLE_PAGE_ITERATIONS} — height ${formatIn(
        low
      )}-${formatIn(high)} in`
    );
    const mid = (low + high) / 2;
    const result = await printPdfWithPaperSize(
      target,
      widthIn,
      mid,
      clampedScale
    );
    const pages = countPdfPages(result.data);
    if (pages <= 1) {
      bestData = result.data;
      high = mid;
    } else {
      low = mid;
    }
  }

  return { data: bestData };
}

async function printPdfWithPaperSize(target, widthIn, heightIn, scale) {
  return sendCommand(target, "Page.printToPDF", {
    printBackground: true,
    displayHeaderFooter: false,
    preferCSSPageSize: false,
    paperWidth: Math.max(1, widthIn),
    paperHeight: Math.max(1, heightIn),
    marginTop: 0,
    marginBottom: 0,
    marginLeft: 0,
    marginRight: 0,
    scale
  });
}

function resolvePageSize(pageSize) {
  if (!pageSize || pageSize === "css") {
    return null;
  }

  const [base, orientation = "portrait"] = pageSize.split("-");
  const size = PAGE_SIZES[base];
  if (!size) {
    return null;
  }

  if (orientation === "landscape") {
    return { width: size.height, height: size.width };
  }

  return { width: size.width, height: size.height };
}

function formatIn(value) {
  return Number(value).toFixed(2);
}

function createBreakResetId() {
  const rand = Math.random().toString(36).slice(2, 10);
  return `_break_reset_${Date.now()}_${rand}`;
}

async function injectPrintBreakReset(target, styleId) {
  const css = `* {
    break-before: auto !important;
    break-after: auto !important;
    break-inside: auto !important;
    page-break-before: auto !important;
    page-break-after: auto !important;
    page-break-inside: auto !important;
  }`;
  const expression = `(() => {
    let style = document.getElementById(${JSON.stringify(styleId)});
    if (!style) {
      style = document.createElement('style');
      style.id = ${JSON.stringify(styleId)};
      (document.head || document.documentElement).appendChild(style);
    }
    style.textContent = ${JSON.stringify(css)};
  })()`;
  await sendCommand(target, "Runtime.evaluate", {
    expression,
    returnByValue: true
  });
}

async function removePrintBreakReset(target, styleId) {
  const expression = `(() => {
    const style = document.getElementById(${JSON.stringify(styleId)});
    if (style) {
      style.remove();
    }
  })()`;
  await sendCommand(target, "Runtime.evaluate", {
    expression,
    returnByValue: true
  });
}

function emitStatus(text) {
  try {
    chrome.runtime.sendMessage({ action: "status", text }, () => {
      // Ignore response.
    });
  } catch (error) {
    // Ignore messaging errors.
  }
}

function countPdfPages(base64Data) {
  const text = atob(base64Data);
  const matches = text.match(PAGE_REGEX);
  if (!matches || matches.length === 0) {
    throw new Error("Unable to parse PDF page count.");
  }
  return matches.length;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.action !== "save-pdf") {
    return false;
  }

  const tabId = message.tabId;
  if (!tabId) {
    sendResponse({ ok: false, error: "Missing tab id." });
    return false;
  }

  getTab(tabId)
    .then((tab) => {
      if (isRestrictedUrl(tab?.url)) {
        throw new Error("This page cannot be captured by Chrome extensions.");
      }
      return generatePdf(tabId, message.title, {
        pageSize: message.pageSize,
        scale: message.scale,
        singlePage: message.singlePage
      });
    })
    .then(() => sendResponse({ ok: true }))
    .catch((error) => {
      sendResponse({
        ok: false,
        error: error?.message || "Failed to save PDF."
      });
    });

  return true;
});
