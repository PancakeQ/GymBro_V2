let swRestTimerId = null;

self.addEventListener("message", (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "CANCEL_REST_NOTIFY") {
    if (swRestTimerId) {
      clearTimeout(swRestTimerId);
      swRestTimerId = null;
    }
    if (self.registration && self.registration.getNotifications) {
      event.waitUntil(
        self.registration
          .getNotifications({ tag: "gymbro-rest-done" })
          .then((list) => list.forEach((n) => n.close()))
          .catch(() => {})
      );
    }
    return;
  }

  if (msg.type === "SCHEDULE_REST_NOTIFY") {
    if (swRestTimerId) {
      clearTimeout(swRestTimerId);
      swRestTimerId = null;
    }
    const endAtMs = Number(msg.endAtMs) || 0;
    const delayMs = Math.max(0, Math.min(10 * 60 * 1000, endAtMs - Date.now()));
    const title = msg.title || "休息結束！";
    const options = {
      body: msg.body || "準備開始下一組訓練",
      icon: msg.icon || "./icons/icon-192-lift-pad.png",
      badge: msg.icon || "./icons/icon-192-lift-pad.png",
      tag: "gymbro-rest-done",
      renotify: true,
      requireInteraction: false,
      vibrate: [200, 100, 200]
    };

    if (typeof self.TimestampTrigger === "function") {
      event.waitUntil(
        self.registration
          .showNotification(title, {
            ...options,
            showTrigger: new self.TimestampTrigger(endAtMs)
          })
          .catch(() => {})
      );
      return;
    }

    event.waitUntil(
      new Promise((resolve) => {
        swRestTimerId = setTimeout(() => {
          swRestTimerId = null;
          self.registration
            .showNotification(title, options)
            .catch(() => {})
            .finally(resolve);
        }, delayMs);
      })
    );
  }
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clients) => {
        for (const client of clients) {
          if ("focus" in client) return client.focus();
        }
        if (self.clients.openWindow) return self.clients.openWindow("./");
        return undefined;
      })
  );
});
