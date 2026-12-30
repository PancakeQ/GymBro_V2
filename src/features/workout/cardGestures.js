import { triggerHaptic } from "../../ui/animations.js";

const SWIPE_REVEAL_PX = 96;

function closeOtherSwipes(exceptCard = null) {
  document.querySelectorAll('.today-ex-card[data-swipe-open="true"]').forEach((c) => {
    if (c === exceptCard) return;
    const f = c.querySelector(".swipe-card-front");
    const bg = c.querySelector(".swipe-delete-bg");
    const lbl = c.querySelector(".swipe-del-label");
    if (f) {
      f.style.transition = "transform 180ms ease";
      f.style.transform = "translateX(0px)";
    }
    if (bg) bg.classList.add("opacity-0");
    if (lbl) lbl.textContent = "刪除";
    c.dataset.swipeOpen = "false";
  });
}

export function bindWorkoutCardGestures({
  listEl,
  holdMs,
  getItems,
  getExpandedIdx,
  setExpandedIdx,
  onExpand,
  onCollapse,
  onReorderCommit,
  onSwipeDelete
}) {
  if (!listEl) return;

  document.querySelectorAll(".today-ex-card").forEach((card) => {
    const front = card.querySelector(".swipe-card-front");
    const swipeBg = card.querySelector(".swipe-delete-bg");
    const swipeLbl = card.querySelector(".swipe-del-label");

    let holdTimer = null;
    let isPointerDown = false;
    let isDragging = false;
    let isSwiping = false;
    let didMove = false;
    let longPressTriggered = false;
    let activePointerId = null;
    let lastPointerY = 0;
    let startX = 0;
    let startY = 0;
    let lastY = 0;
    let baseSwipeX = 0;
    let currentSwipeX = 0;

    const clearHold = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
    };

    card.addEventListener("contextmenu", (e) => {
      if (!e.target.closest("input, textarea")) e.preventDefault();
    });

    card.addEventListener(
      "touchmove",
      (e) => {
        if (isDragging) e.preventDefault();
      },
      { passive: false }
    );

    card.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (e.target.closest("button, input, select, .wheel-clip, .set-row-item")) return;

      isPointerDown = true;
      activePointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      lastY = e.clientY;
      lastPointerY = e.clientY;
      didMove = false;
      longPressTriggered = false;
      isSwiping = false;
      baseSwipeX = card.dataset.swipeOpen === "true" ? SWIPE_REVEAL_PX : 0;
      currentSwipeX = baseSwipeX;

      if (baseSwipeX === 0 && card.dataset.collapsed === "true") {
        clearHold();
        holdTimer = setTimeout(() => {
          if (!isDragging && !isSwiping && !didMove) {
            longPressTriggered = true;
            isDragging = true;
            startY = lastPointerY;
            lastY = lastPointerY;
            closeOtherSwipes(null);
            triggerHaptic(18);
            card.classList.add("ring-2", "ring-accent", "shadow-float", "opacity-95", "scale-[1.02]", "z-20", "relative");
            card.style.touchAction = "none";
            if (activePointerId !== null) {
              try { card.setPointerCapture(activePointerId); } catch (_) {}
            }
          }
        }, holdMs);
      }
    });

    card.addEventListener("pointermove", (e) => {
      if (!isPointerDown) return;
      if (e.pointerType === "mouse" && e.buttons === 0) {
        isPointerDown = false;
        clearHold();
        return;
      }
      if (!isDragging && !isSwiping) lastPointerY = e.clientY;
      const isCollapsed = card.dataset.collapsed === "true";
      const dx = e.clientX - startX;
      const dyFromStart = e.clientY - startY;

      if (!isDragging && !isSwiping && (Math.abs(dx) > 8 || Math.abs(dyFromStart) > 8)) {
        didMove = true;
        clearHold();
        if (isCollapsed && front && Math.abs(dx) > Math.abs(dyFromStart) * 1.15 && (dx > 0 || baseSwipeX > 0)) {
          closeOtherSwipes(card);
          isSwiping = true;
          front.style.transition = "none";
          try { card.setPointerCapture(e.pointerId); } catch (_) {}
        }
      }

      if (isSwiping && front) {
        const cardW = card.getBoundingClientRect().width || 320;
        currentSwipeX = Math.max(0, Math.min(cardW, baseSwipeX + dx));
        front.style.transform = `translateX(${currentSwipeX}px)`;
        const overDelete = currentSwipeX >= cardW * 0.55;
        if (swipeBg) swipeBg.classList.toggle("opacity-0", currentSwipeX <= 1);
        if (swipeLbl) swipeLbl.textContent = overDelete ? "放開刪除" : "刪除";
        return;
      }

      if (!isDragging) return;
      const dy = e.clientY - lastY;
      lastY = e.clientY;
      card.style.transform = `translateY(${e.clientY - startY}px)`;
      card.style.transition = "none";

      const items = getItems();
      const cards = Array.from(listEl.querySelectorAll(".today-ex-card"));
      const currentIdx = cards.indexOf(card);
      const cardRect = card.getBoundingClientRect();
      const cardMid = cardRect.top + cardRect.height / 2;

      if (dy > 0 && currentIdx < cards.length - 1) {
        const nextCard = cards[currentIdx + 1];
        const nextRect = nextCard.getBoundingClientRect();
        if (cardMid > nextRect.top + nextRect.height / 2) {
          const [moved] = items.splice(currentIdx, 1);
          items.splice(currentIdx + 1, 0, moved);
          const exp = getExpandedIdx();
          if (exp === currentIdx) setExpandedIdx(currentIdx + 1);
          else if (exp === currentIdx + 1) setExpandedIdx(currentIdx);
          listEl.insertBefore(nextCard, card);
          startY += nextRect.height + 12;
          card.style.transform = `translateY(${e.clientY - startY}px)`;
          document.querySelectorAll("#today-exercises-list .today-ex-card").forEach((c, i) => { c.dataset.cardIdx = String(i); });
        }
      } else if (dy < 0 && currentIdx > 0) {
        const prevCard = cards[currentIdx - 1];
        const prevRect = prevCard.getBoundingClientRect();
        if (cardMid < prevRect.top + prevRect.height / 2) {
          const [moved] = items.splice(currentIdx, 1);
          items.splice(currentIdx - 1, 0, moved);
          const exp = getExpandedIdx();
          if (exp === currentIdx) setExpandedIdx(currentIdx - 1);
          else if (exp === currentIdx - 1) setExpandedIdx(currentIdx);
          listEl.insertBefore(card, prevCard);
          startY -= prevRect.height + 12;
          card.style.transform = `translateY(${e.clientY - startY}px)`;
          document.querySelectorAll("#today-exercises-list .today-ex-card").forEach((c, i) => { c.dataset.cardIdx = String(i); });
        }
      }
    });

    const finishPointer = (e) => {
      isPointerDown = false;
      clearHold();
      if (isSwiping && front) {
        isSwiping = false;
        const cardW = card.getBoundingClientRect().width || 320;
        front.style.transition = "transform 180ms ease, opacity 180ms ease";
        const idx = parseInt(card.dataset.cardIdx, 10);
        if (currentSwipeX >= cardW * 0.55) {
          front.style.transform = `translateX(${cardW}px)`;
          card.style.opacity = "0";
          setTimeout(() => onSwipeDelete(idx), 170);
        } else if (currentSwipeX >= 44) {
          front.style.transform = `translateX(${SWIPE_REVEAL_PX}px)`;
          card.dataset.swipeOpen = "true";
          if (swipeLbl) swipeLbl.textContent = "刪除";
        } else {
          front.style.transform = "translateX(0px)";
          card.dataset.swipeOpen = "false";
          if (swipeBg) swipeBg.classList.add("opacity-0");
        }
        return;
      }

      if (isDragging) {
        isDragging = false;
        activePointerId = null;
        card.style.touchAction = "";
        card.style.transform = "";
        card.style.transition = "";
        card.classList.remove("ring-2", "ring-accent", "shadow-float", "opacity-95", "scale-[1.02]", "z-20", "relative");
        onReorderCommit();
        return;
      }

      if (!didMove && !longPressTriggered) {
        if (e.target.closest("button, input, select, .wheel-clip, .set-row-item")) return;
        const idx = parseInt(card.dataset.cardIdx, 10);
        if (card.dataset.collapsed === "true") {
          if (card.dataset.swipeOpen === "true" && front) {
            front.style.transition = "transform 180ms ease";
            front.style.transform = "translateX(0px)";
            card.dataset.swipeOpen = "false";
            if (swipeBg) swipeBg.classList.add("opacity-0");
            return;
          }
          closeOtherSwipes(null);
          onExpand(idx);
        } else if (e.target.closest(".today-card-header")) {
          onCollapse();
        }
      }
    };

    card.addEventListener("pointerup", finishPointer);
    card.addEventListener("pointercancel", () => {
      clearHold();
      if (isSwiping && front) {
        isSwiping = false;
        front.style.transition = "transform 180ms ease";
        front.style.transform = card.dataset.swipeOpen === "true" ? `translateX(${SWIPE_REVEAL_PX}px)` : "translateX(0px)";
      }
      if (isDragging) {
        isDragging = false;
        activePointerId = null;
        card.style.touchAction = "";
        card.style.transform = "";
        card.style.transition = "";
        card.classList.remove("ring-2", "ring-accent", "shadow-float", "opacity-95", "scale-[1.02]", "z-20", "relative");
        onReorderCommit(false);
      }
    });

    const frontTrigger = card.querySelector(".swipe-card-front");
    frontTrigger?.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      onExpand(parseInt(card.dataset.cardIdx, 10));
    });

    const headerTrigger = card.querySelector(".today-card-header");
    headerTrigger?.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (e.target !== headerTrigger) return;
      e.preventDefault();
      onCollapse();
    });
  });
}
