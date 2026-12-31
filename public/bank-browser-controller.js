/** Bank Browser Controller */
(function () {
  // HTMX re-runs this script on every swap-in of the import page; keep one controller.
  if (window.BankBrowserController) {
    window.BankBrowserController.init();
    return;
  }

  const BankBrowserController = {
    activeTabId: "",
    rootElement: null,
    // Page loads heard per tab; a second one means the user got past the login page.
    navigations: {},
    downloading: false,

    // Binds only when .bank-browser is a new element, so handlers never stack on one panel.
    init() {
      const bankBrowser = document.querySelector(".bank-browser");
      if (!bankBrowser || this.rootElement === bankBrowser) return;
      this.rootElement = bankBrowser;

      const activeTab =
        bankBrowser.querySelector(".browser-tab.active") ||
        bankBrowser.querySelector(".browser-tab");
      this.activeTabId = activeTab ? activeTab.dataset.tabId : "";
      this.navigations = {};
      this.downloading = false;

      this.setupTabEventListeners();
      this.setupNavigationButtons();
      this.setupWebviewListeners();
      this.setupDownloadListeners();
    },

    $(selector) {
      return this.rootElement.querySelector(selector);
    },

    $$(selector) {
      return this.rootElement.querySelectorAll(selector);
    },

    setupTabEventListeners() {
      this.$$(".browser-tab").forEach((btn) => {
        btn.addEventListener("click", () =>
          this.switchBankTab(btn.dataset.tabId),
        );
      });
    },

    switchBankTab(tabId) {
      this.activeTabId = tabId;

      this.$$(".browser-tab").forEach((t) =>
        t.classList.toggle("active", t.dataset.tabId === tabId),
      );
      this.$$(".webview-container").forEach((c) =>
        c.classList.toggle("active", c.dataset.webviewId === tabId),
      );

      const wv = this.getActiveWebview();
      if (wv) this.setUrl(wv.src || "");
      this.renderSteps();
    },

    currentStep() {
      if (this.downloading) return 3;
      return (this.navigations[this.activeTabId] || 0) >= 2 ? 2 : 1;
    },

    renderSteps() {
      const current = String(this.currentStep());
      this.$$(".browser-steps li").forEach((li) => {
        const isCurrent = li.dataset.step === current;
        li.classList.toggle("is-current", isCurrent);
        if (isCurrent) li.setAttribute("aria-current", "step");
        else li.removeAttribute("aria-current");
      });
    },

    // Back to the tab's own progress once a download's import is done or abandoned.
    resetSteps() {
      this.downloading = false;
      if (this.rootElement) this.renderSteps();
    },

    countNavigation(wv) {
      const tabId = wv.dataset.tabId;
      this.navigations[tabId] = (this.navigations[tabId] || 0) + 1;
      if (wv === this.getActiveWebview()) this.renderSteps();
    },

    setupNavigationButtons() {
      this.$('[data-testid="browser-back"]')?.addEventListener("click", () =>
        this.handleBack(),
      );
      this.$('[data-testid="browser-forward"]')?.addEventListener("click", () =>
        this.handleForward(),
      );
      this.$('[data-testid="browser-reload"]')?.addEventListener("click", () =>
        this.handleReload(),
      );
    },

    handleBack() {
      const wv = this.getActiveWebview();
      if (wv && wv.canGoBack && wv.canGoBack()) wv.goBack();
    },

    handleForward() {
      const wv = this.getActiveWebview();
      if (wv && wv.canGoForward && wv.canGoForward()) wv.goForward();
    },

    handleReload() {
      const wv = this.getActiveWebview();
      if (wv && wv.reload) wv.reload();
    },

    getActiveWebview() {
      return (
        this.rootElement &&
        this.$('webview[data-tab-id="' + this.activeTabId + '"]')
      );
    },

    setUrl(url) {
      const browserUrl = this.$("#browser-url");
      if (browserUrl) browserUrl.textContent = url;
    },

    setupWebviewListeners() {
      this.$$("webview").forEach((wv) => {
        wv.addEventListener("did-navigate", (e) => {
          this.countNavigation(wv);
          if (wv === this.getActiveWebview()) this.setUrl(e.url);
        });
        wv.addEventListener("did-navigate-in-page", (e) => {
          if (wv === this.getActiveWebview() && e.isMainFrame) this.setUrl(e.url);
        });
      });
    },

    setupDownloadListeners() {
      const api = window.electronAPI;
      if (!api || !api.onBankDownload) {
        console.warn("[BankBrowser] electronAPI.onBankDownload not available");
        return;
      }

      // Clears both channels, so the failure listener must be re-added below.
      if (api.removeBankDownloadListener) api.removeBankDownloadListener();

      api.onBankDownload((filePath, filename) =>
        this.handleDownload(filePath, filename),
      );
      if (api.onBankDownloadFailed) {
        api.onBankDownloadFailed((filename, state) =>
          this.handleDownloadFailed(filename, state),
        );
      }
    },

    showNotification(filename, statusText, isError) {
      const notification = document.getElementById("download-notification");
      const filenameEl = document.getElementById("download-filename");
      if (!notification || !filenameEl) return;
      filenameEl.textContent = filename;
      notification.classList.toggle("download-error", isError);
      const status = notification.querySelector(".download-status");
      if (status) status.textContent = statusText;
      notification.style.display = "flex";
    },

    setNotificationError(statusText) {
      const notification = document.getElementById("download-notification");
      if (!notification) return;
      notification.classList.add("download-error");
      const status = notification.querySelector(".download-status");
      if (status) status.textContent = statusText;
    },

    hideNotification() {
      const notification = document.getElementById("download-notification");
      if (notification) notification.style.display = "none";
    },

    handleDownloadFailed(filename, state) {
      this.showNotification(
        filename,
        "Download " + state + " — try exporting again",
        true,
      );
    },

    handleDownload(filePath, filename) {
      this.showNotification(filename, "Processing...", false);
      this.downloading = true;
      this.renderSteps();

      const activeWv = this.getActiveWebview();
      let accounts = [];
      try {
        accounts = JSON.parse(
          (activeWv && activeWv.getAttribute("data-accounts")) || "[]",
        );
      } catch (e) {
        console.error("[BankBrowser] data-accounts parse error:", e);
      }

      if (accounts.length === 1) {
        this.processDownload(
          filePath,
          filename,
          accounts[0].id,
          accounts[0].name,
        );
      } else if (accounts.length > 1) {
        this.showAccountSelector(filePath, filename, accounts);
      } else {
        console.warn("[BankBrowser] No accounts found — download discarded");
        this.discardDownload(filePath);
        this.setNotificationError(
          "No account to import into — download discarded",
        );
      }
    },

    discardDownload(filePath) {
      if (window.electronAPI && window.electronAPI.discardBankDownload) {
        window.electronAPI.discardBankDownload(filePath);
      }
    },

    showAccountSelector(filePath, filename, accounts) {
      const viewport = this.$(".browser-viewport");
      if (!viewport) return;

      const overlay = document.createElement("div");
      overlay.className = "account-selector-overlay";
      overlay.dataset.testid = "account-selector";
      overlay.innerHTML =
        '<div class="account-selector-box">' +
        '<p class="account-selector-title">Which account is this CSV for?</p>' +
        '<p class="account-selector-filename"></p>' +
        '<div class="account-selector-buttons"></div>' +
        '<button class="btn btn-secondary" style="width:100%;" data-testid="account-selector-cancel">Cancel</button>' +
        "</div>";
      overlay.querySelector(".account-selector-filename").textContent =
        filename;

      viewport.appendChild(overlay);

      // Close this overlay, not the first by id: overlapping downloads each get one.
      const closeSelector = () => {
        overlay.remove();
        this.hideNotification();
      };

      overlay
        .querySelector('[data-testid="account-selector-cancel"]')
        .addEventListener("click", () => {
          closeSelector();
          this.discardDownload(filePath);
        });

      const buttonsDiv = overlay.querySelector(".account-selector-buttons");
      accounts.forEach((a) => {
        const btn = document.createElement("button");
        btn.className = "btn btn-primary";
        btn.style.width = "100%";
        btn.textContent = a.name;
        btn.addEventListener("click", () => {
          closeSelector();
          this.processDownload(filePath, filename, a.id, a.name);
        });
        buttonsDiv.appendChild(btn);
      });
    },

    processDownload(filePath, filename, accountId, accountName) {
      fetch("/api/bank-import/process-download", {
        method: "POST",
        // As htmx asks: an error comes back as an escaped alert fragment, not JSON.
        headers: { "Content-Type": "application/json", "HX-Request": "true" },
        body: JSON.stringify({ filePath, filename, accountId, accountName }),
      })
        .then((resp) => resp.text())
        .then((html) => {
          const target = document.getElementById("mapping-result");
          if (!target) {
            console.error("[BankBrowser] mapping-result element not found");
            return;
          }

          // Hide the bank browser to make room for the import preview
          this.rootElement.style.display = "none";

          target.innerHTML = html;
          target.style.display = "block";
          this.hideNotification();
          if (window.htmx) window.htmx.process(target);
          if (target.scrollIntoView) {
            requestAnimationFrame(() => target.scrollIntoView({ block: "start" }));
          }
        })
        .catch((err) => {
          console.error("[BankBrowser] Download processing failed:", err);
          const notification = document.getElementById("download-notification");
          if (notification) {
            const status = notification.querySelector(".download-status");
            if (status) status.textContent = "Failed to process file";
            setTimeout(() => this.hideNotification(), 3000);
          }

          const target = document.getElementById("mapping-result");
          if (target) {
            target.innerHTML =
              '<div class="alert alert-error" role="alert">' +
              "<strong>Error processing download:</strong> <span></span>" +
              "<br><small>Check browser console for details</small>" +
              "</div>";
            target.querySelector("span").textContent =
              err.message || "Unknown error";
          }
        });
    },
  };

  window.BankBrowserController = BankBrowserController;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () =>
      BankBrowserController.init(),
    );
  } else {
    BankBrowserController.init();
  }
  document.addEventListener("htmx:afterSwap", () =>
    BankBrowserController.init(),
  );
  document.addEventListener("htmx:historyRestore", () =>
    BankBrowserController.init(),
  );
})();
