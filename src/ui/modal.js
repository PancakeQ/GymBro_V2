let pendingDeleteAction = null;
let deleteModalBound = false;
let escModalBound = false;
let lastFocusedBeforeDelete = null;
const modalCloseHandlers = new Map();

export function registerModalClose(modalId, closeFn) {
  if (modalId && typeof closeFn === "function") {
    modalCloseHandlers.set(modalId, closeFn);
  }
}

export function dismissModalEl(modalEl) {
  if (!modalEl) return;
  const handler = modalCloseHandlers.get(modalEl.id);
  if (typeof handler === "function") {
    handler();
  } else {
    modalEl.classList.add("hidden");
  }
}

if (typeof document !== "undefined" && !escModalBound) {
  escModalBound = true;
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const openModals = Array.from(document.querySelectorAll(".modal-backdrop-anim:not(.hidden)"));
    const topModal = openModals[openModals.length - 1];
    if (topModal) {
      dismissModalEl(topModal);
    }
  });
}

export function closeConfirmDeleteModal() {
  pendingDeleteAction = null;
  const modal = document.getElementById("confirm-delete-modal");
  if (modal) modal.classList.add("hidden");
  if (lastFocusedBeforeDelete && typeof lastFocusedBeforeDelete.focus === "function") {
    try { lastFocusedBeforeDelete.focus(); } catch (_) {}
  }
  lastFocusedBeforeDelete = null;
}

export function openConfirmDeleteModal(title, msg, onConfirm) {
  const modal = document.getElementById("confirm-delete-modal");
  const titleEl = document.getElementById("confirm-delete-title");
  const msgEl = document.getElementById("confirm-delete-msg");
  if (!modal) return;

  lastFocusedBeforeDelete = document.activeElement;

  if (!deleteModalBound) {
    deleteModalBound = true;
    registerModalClose("confirm-delete-modal", closeConfirmDeleteModal);
    document.getElementById("confirm-delete-cancel")?.addEventListener("click", closeConfirmDeleteModal);
    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeConfirmDeleteModal();
    });
    document.getElementById("confirm-delete-ok")?.addEventListener("click", () => {
      const fn = pendingDeleteAction;
      closeConfirmDeleteModal();
      if (typeof fn === "function") fn();
    });
  }

  pendingDeleteAction = onConfirm;
  if (titleEl) titleEl.textContent = title || "確認刪除？";
  if (msgEl) msgEl.textContent = msg || "刪除後無法復原。";
  modal.classList.remove("hidden");
  setTimeout(() => document.getElementById("confirm-delete-cancel")?.focus(), 20);
}
