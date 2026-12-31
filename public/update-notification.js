(function () {
  // A second copy (the script included again) would replace the listeners with stale state.
  if (window.__fiForeUpdateBanner) return;
  window.__fiForeUpdateBanner = true;

  var downloadInProgress = false;
  var releaseNotes = null;
  var STORAGE_KEY = "fi-fore:update-banner-state";
  // electron-updater reports progress about once a second while bytes flow; a minute of silence is a dead connection, not a slow one.
  var DOWNLOAD_STALL_MS = 60 * 1000;
  var stallTimer = null;

  function readBannerState() {
    try {
      var raw = window.sessionStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_error) {
      return null;
    }
  }

  function writeBannerState(state) {
    try {
      window.sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(Object.assign({}, state, { notes: releaseNotes })),
      );
    } catch (_error) {
      // Ignore storage failures and keep banner functional in-memory.
    }
  }

  function clearBannerState() {
    try {
      window.sessionStorage.removeItem(STORAGE_KEY);
    } catch (_error) {
      // Ignore storage failures.
    }
  }

  // Notes are CHANGELOG Markdown; shown as plain text, so drop the syntax.
  function toPlainText(markdown) {
    return markdown
      .split("\n")
      .map(function (line) {
        return line
          .replace(/^#+\s+/, "")
          .replace(/^\s*[-*]\s+/, "• ")
          .replace(/\*\*([^*]+)\*\*/g, "$1")
          .replace(/`([^`]+)`/g, "$1");
      })
      .join("\n");
  }

  function renderNotes() {
    var toggle = document.getElementById("update-banner-notes-toggle");
    var notes = document.getElementById("update-banner-notes");
    if (!toggle || !notes) return;

    notes.textContent = releaseNotes ? toPlainText(releaseNotes) : "";
    notes.hidden = true;
    toggle.hidden = !releaseNotes;
    toggle.setAttribute("aria-expanded", "false");
  }

  function watchForStall(downloading) {
    clearTimeout(stallTimer);
    stallTimer = downloading
      ? setTimeout(function () {
          showDownloadError(
            "Download stalled: no progress for " +
              DOWNLOAD_STALL_MS / 1000 +
              " seconds. Check your connection and retry.",
          );
        }, DOWNLOAD_STALL_MS)
      : null;
  }

  function applyState(state) {
    var banner = document.getElementById("update-notification-banner");
    var msg = document.getElementById("update-banner-message");
    var btn = document.getElementById("update-banner-btn");

    if (!banner || !msg || !btn) return;

    var downloading = state.buttonState === "downloading";
    msg.textContent = state.message;
    btn.textContent = state.buttonText;
    btn.dataset.state = state.buttonState;
    btn.disabled = Boolean(state.buttonDisabled);
    banner.className = state.error ? "alert alert-error" : "alert alert-info";
    // Hold screen-reader announcements while progress ticks.
    banner.setAttribute("aria-busy", String(downloading));
    banner.style.display = state.visible ? "flex" : "none";
    downloadInProgress = downloading || state.buttonState === "installing";
    watchForStall(downloading);
  }

  function setState(state) {
    applyState(state);
    writeBannerState(state);
  }

  function renderState(state) {
    if (!state) return;
    releaseNotes = state.notes || null;
    renderNotes();
    applyState(state);
  }

  var installingState = {
    visible: true,
    message: "Closing fi-fore to apply the update…",
    buttonText: "Installing…",
    buttonState: "installing",
    buttonDisabled: true,
  };

  function formatMegabytes(bytes) {
    return (bytes / 1e6).toFixed(1);
  }

  function progressText(progress) {
    if (!(progress.total > 0)) {
      return formatMegabytes(progress.transferred) + " MB";
    }
    return (
      Math.floor(progress.percent) +
      "% (" +
      formatMegabytes(progress.transferred) +
      " of " +
      formatMegabytes(progress.total) +
      " MB)"
    );
  }

  function showDownloadProgress(progress) {
    if (!downloadInProgress) return;
    var banner = document.getElementById("update-notification-banner");
    setState({
      visible: Boolean(banner) && banner.style.display !== "none",
      message: "Downloading update… " + progressText(progress),
      buttonText: "Downloading…",
      buttonState: "downloading",
      buttonDisabled: true,
    });
  }

  function showDownloadError(message) {
    setState({
      visible: true,
      error: true,
      message: message,
      buttonText: "Retry",
      buttonState: "download",
      buttonDisabled: false,
    });
  }

  // Updater errors also fire for background update checks; only a running download owns the banner.
  function showUpdateError(error) {
    if (!downloadInProgress) return;
    var detail = String((error && error.message) || "unknown error").split("\n")[0];
    showDownloadError("Download failed: " + detail);
  }

  function createBanner() {
    if (document.getElementById("update-notification-banner")) return;

    var banner = document.createElement("div");
    banner.id = "update-notification-banner";
    banner.className = "alert alert-info";
    banner.setAttribute("role", "status");
    banner.style.cssText =
      "display:none;position:fixed;bottom:0;left:0;right:0;z-index:9999;" +
      "margin:0;border-radius:0;padding:10px 20px;flex-wrap:wrap;gap:10px;" +
      "align-items:center;justify-content:space-between;font-size:14px;" +
      "box-shadow:0 -2px 8px rgba(0,0,0,0.15)";

    banner.innerHTML =
      '<span id="update-banner-message"></span>' +
      '<div style="display:flex;gap:10px;align-items:center">' +
      '<button type="button" id="update-banner-notes-toggle" class="btn btn-secondary"' +
      ' aria-expanded="false" aria-controls="update-banner-notes">What\'s new</button>' +
      '<button type="button" id="update-banner-btn" class="btn btn-primary"></button>' +
      '<button type="button" id="update-banner-dismiss" class="btn-close"' +
      ' title="Dismiss" aria-label="Dismiss">' +
      "&times;" +
      "</button>" +
      "</div>" +
      '<div id="update-banner-notes"' +
      ' style="flex-basis:100%;white-space:pre-line;font-weight:normal;' +
      'max-height:40vh;overflow-y:auto"></div>';

    document.body.appendChild(banner);
    renderNotes();

    document
      .getElementById("update-banner-notes-toggle")
      .addEventListener("click", function () {
        var toggle = document.getElementById("update-banner-notes-toggle");
        var notes = document.getElementById("update-banner-notes");
        var expand = notes.hidden;
        notes.hidden = !expand;
        toggle.setAttribute("aria-expanded", String(expand));
      });

    document
      .getElementById("update-banner-dismiss")
      .addEventListener("click", function () {
        banner.style.display = "none";
        clearBannerState();
      });

    document
      .getElementById("update-banner-btn")
      .addEventListener("click", function () {
        var api = window.electronAPI;
        if (!api) return;

        var btn = document.getElementById("update-banner-btn");

        if (btn.dataset.state === "install") {
          setState(installingState);
          Promise.resolve(api.installUpdate()).catch(function () {
            setState({
              visible: true,
              message: "Install failed. Please try again.",
              buttonText: "Restart & Install",
              buttonState: "install",
              buttonDisabled: false,
            });
          });
          return;
        }

        if (downloadInProgress) return;
        setState({
          visible: true,
          message: "Downloading update, please wait…",
          buttonText: "Downloading…",
          buttonState: "downloading",
          buttonDisabled: true,
        });

        Promise.resolve(api.startUpdateDownload()).catch(showUpdateError);
      });

    renderState(readBannerState());
  }

  function showUpdateAvailable(info) {
    releaseNotes = info.releaseNotes || null;
    renderNotes();
    setState({
      visible: true,
      message: "Update available: v" + info.version + ". Click to download.",
      buttonText: "Download Update",
      buttonState: "download",
      buttonDisabled: false,
    });
  }

  function showUpdateReady() {
    setState({
      visible: true,
      message:
        "Update downloaded. Restart & Install now, or quit fi-fore to apply it on next launch.",
      buttonText: "Restart & Install",
      buttonState: "install",
      buttonDisabled: false,
    });
  }

  function initListeners() {
    var api = window.electronAPI;
    if (!api || !api.onUpdateAvailable) return;

    if (api.removeUpdateListeners) api.removeUpdateListeners();
    api.onUpdateAvailable(showUpdateAvailable);
    api.onUpdateDownloaded(showUpdateReady);
    if (api.onUpdateDownloadProgress) api.onUpdateDownloadProgress(showDownloadProgress);
    if (api.onUpdateError) api.onUpdateError(showUpdateError);
    if (api.onUpdateInstalling) {
      api.onUpdateInstalling(function () {
        setState(installingState);
      });
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    createBanner();
    initListeners();
  });
})();
