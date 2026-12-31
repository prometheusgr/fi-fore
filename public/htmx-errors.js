// htmx drops 4xx/5xx bodies; show errorHandler's message in the request's error slot, else as a page alert.
(function () {
  if (window.HtmxErrors) return;

  const ALERT_TESTID = "htmx-error";
  const FALLBACK_MESSAGE = "Something went wrong. Try again.";

  function senderOf(detail) {
    return detail.requestConfig?.elt ?? detail.elt;
  }

  // Slot order: one a controller chose (detail.errorSlot), the sender's data-error-target, a target marked data-error-slot.
  function slotFor(detail) {
    if (detail.errorSlot) return detail.errorSlot;
    const host = senderOf(detail)?.closest?.("[data-error-target]");
    if (host) {
      const selector = host.dataset.errorTarget;
      return host.querySelector(selector) ?? document.querySelector(selector);
    }
    return detail.target?.matches?.("[data-error-slot]") ? detail.target : null;
  }

  // A controller that handled the failure sets isError = false, or prevents responseError.
  function onBeforeSwap(event) {
    const detail = event.detail;
    if (detail.xhr.status < 400 || !detail.isError) return;
    const slot = slotFor(detail);
    if (!slot) return;
    detail.shouldSwap = true;
    detail.isError = false;
    detail.target = slot;
    detail.swapOverride = "innerHTML";
  }

  function messageOf(xhr) {
    const doc = new DOMParser().parseFromString(xhr.responseText || "", "text/html");
    return doc.body.textContent.trim() || FALLBACK_MESSAGE;
  }

  function clearPageAlert() {
    document.querySelector(`[data-testid="${ALERT_TESTID}"]`)?.remove();
  }

  function showPageAlert(message) {
    clearPageAlert();
    const alert = document.createElement("div");
    alert.className = "alert alert-error";
    alert.setAttribute("role", "alert");
    alert.dataset.testid = ALERT_TESTID;
    alert.textContent = message;
    const host = document.getElementById("main") ?? document.body;
    host.prepend(alert);
    alert.scrollIntoView({ block: "nearest" });
  }

  function onResponseError(event) {
    if (event.defaultPrevented) return;
    showPageAlert(messageOf(event.detail.xhr));
  }

  // On window so controller listeners on document run first and can claim the failure.
  window.addEventListener("htmx:beforeSwap", onBeforeSwap);
  window.addEventListener("htmx:responseError", onResponseError);
  window.addEventListener("htmx:beforeRequest", clearPageAlert);

  window.HtmxErrors = { slotFor, showPageAlert };
})();
