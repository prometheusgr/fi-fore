/** Ratio card › menu › Save as image: paints the card's drawing on a canvas, previews it, then saves or copies the PNG; nothing leaves this machine (#1898, #2381) */

const RatioImageController = {
  modalId: "ratio-image-modal",
  sectionSelector: '[data-controller="ratio-image"]',
  keptChunks: ["IHDR", "PLTE", "IDAT", "IEND"],
  opener: null,
  image: null,
  documentBound: false,

  init() {
    this.bindDocument();
    document.querySelectorAll(this.sectionSelector).forEach((root) => this.bindSection(root));
    this.dropOrphanModal();
  },

  // Idempotent: a card swapped in is a new node without data-bound, so it adopts its dialog once.
  bindSection(root) {
    if (root.dataset.bound === "true") return;
    root.dataset.bound = "true";
    const modal = root.querySelector(`#${this.modalId}`);
    if (!modal) return;
    document.querySelectorAll(`body > #${this.modalId}`).forEach((old) => old.remove());
    document.body.appendChild(modal);
  },

  dropOrphanModal() {
    if (document.querySelector(this.sectionSelector)) return;
    document.querySelectorAll(`body > #${this.modalId}`).forEach((modal) => modal.remove());
  },

  // Back/Forward restores the saved body without afterSwap, so the snapshot keeps the dialog in its card, unbound.
  beforeHistorySave() {
    if (this.isOpen()) this.close();
    const modal = this.modal();
    const section = document.querySelector(this.sectionSelector);
    if (modal && section) section.appendChild(modal);
    document.querySelectorAll(this.sectionSelector).forEach((root) => delete root.dataset.bound);
  },

  bindDocument() {
    if (this.documentBound) return;
    this.documentBound = true;
    document.addEventListener("click", (event) => this.onClick(event));
    document.addEventListener("keydown", (event) => this.onKeydown(event));
    document.addEventListener("htmx:beforeHistorySave", () => this.beforeHistorySave());
  },

  onClick(event) {
    const action = event.target.closest("[data-action]");
    const name = action ? action.dataset.action : null;
    if (name === "open-ratio-image") {
      return this.open(action);
    }
    if (!this.isOpen()) return;
    if (name === "save-ratio-image") return this.save();
    if (name === "copy-ratio-image") return this.copy();
    if (name === "close-ratio-image" || event.target === this.modal()) this.close();
  },

  onKeydown(event) {
    if (!this.isOpen()) return;
    if (event.key === "Escape") {
      event.preventDefault();
      this.close();
    } else if (event.key === "Tab") {
      this.keepFocusInside(event);
    }
  },

  modal() {
    return document.getElementById(this.modalId);
  },

  isOpen() {
    return this.modal()?.classList.contains("active") === true;
  },

  async open(button) {
    const modal = this.modal();
    if (!modal) return;
    this.opener = button;
    this.setStatus("");
    const blob = await this.render(JSON.parse(button.dataset.drawing));
    this.releaseImage();
    this.image = { blob, url: URL.createObjectURL(blob), filename: button.dataset.filename };
    modal.querySelector('[data-testid="ratio-image-preview"]').src = this.image.url;
    modal.classList.add("active");
    modal.querySelector(".modal-close")?.focus();
  },

  close() {
    this.modal()?.classList.remove("active");
    this.releaseImage();
    const opener = this.opener;
    this.opener = null;
    if (!opener) return;
    const item = opener.isConnected ? opener : document.querySelector('[data-action="open-ratio-image"]');
    // The item hides with its closed menu, so focus goes back to the menu's toggle.
    const target = item?.closest(".ratio-menu")?.querySelector('[aria-haspopup="menu"]') || item;
    target?.focus();
  },

  releaseImage() {
    if (this.image) URL.revokeObjectURL(this.image.url);
    this.image = null;
  },

  // A blob link: the browser downloads it, and the desktop app asks where to save it.
  save() {
    if (!this.image) return;
    const link = document.createElement("a");
    link.href = this.image.url;
    link.download = this.image.filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  },

  async copy() {
    if (!this.image) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": this.image.blob })]);
      this.setStatus("Copied.");
    } catch {
      this.setStatus("Couldn't copy here. Save it instead.");
    }
  },

  setStatus(text) {
    const status = this.modal()?.querySelector('[data-testid="ratio-image-status"]');
    if (status) status.textContent = text;
  },

  async render(drawing) {
    const canvas = document.createElement("canvas");
    canvas.width = drawing.width;
    canvas.height = drawing.height;
    const context = canvas.getContext("2d");
    const family = window.getComputedStyle(document.body).fontFamily;
    drawing.ops.forEach((op) => this.paint(context, op, family));
    // Not toBlob: it waits for the browser's idle time, which a busy machine may not give for seconds (#2436).
    const bytes = this.stripPngMetadata(this.dataUrlBytes(canvas.toDataURL("image/png")));
    return new Blob([bytes], { type: "image/png" });
  },

  dataUrlBytes(url) {
    return Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (char) => char.charCodeAt(0));
  },

  paint(context, op, family) {
    if (op.kind === "rect") {
      context.fillStyle = window.DesignTokens.resolve(op.fill);
      context.fillRect(op.x, op.y, op.w, op.h);
    } else if (op.kind === "line") {
      context.strokeStyle = window.DesignTokens.resolve(op.stroke);
      context.lineWidth = op.width;
      context.beginPath();
      context.moveTo(op.x1, op.y1);
      context.lineTo(op.x2, op.y2);
      context.stroke();
    } else if (op.kind === "text") {
      context.fillStyle = window.DesignTokens.resolve(op.fill);
      context.font = `${op.weight} ${op.size}px ${family}`;
      context.textAlign = op.align;
      context.textBaseline = "alphabetic";
      context.fillText(op.text, op.x, op.y);
    }
  },

  // Keeps the signature and the chunks that hold the pixels, so the file carries nothing about where it was made.
  stripPngMetadata(bytes) {
    const kept = [bytes.subarray(0, 8)];
    for (let at = 8; at + 12 <= bytes.length; ) {
      const length = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
      const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
      const end = at + 12 + length;
      if (this.keptChunks.includes(type)) kept.push(bytes.subarray(at, end));
      at = end;
    }
    const out = new Uint8Array(kept.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of kept) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  },

  keepFocusInside(event) {
    const modal = this.modal();
    const focusable = Array.from(modal.querySelectorAll("button, a[href], [tabindex]:not([tabindex='-1'])"));
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!modal.contains(document.activeElement)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  },
};

window.RatioImageController = RatioImageController;

document.addEventListener("DOMContentLoaded", () => RatioImageController.init());
document.addEventListener("htmx:afterSwap", () => RatioImageController.init());
document.addEventListener("htmx:historyRestore", () => RatioImageController.init());
