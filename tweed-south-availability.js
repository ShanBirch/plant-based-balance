(() => {
    const status = document.getElementById("tweed-times-status");
    const list = document.getElementById("tweed-times");
    const format = new Intl.DateTimeFormat("en-AU", {
        timeZone: "Australia/Sydney",
        weekday: "short", day: "numeric", month: "short",
        hour: "numeric", minute: "2-digit", timeZoneName: "short",
    });

    fetch("/api/booking?source=tweed_south_pt", { cache: "no-store", signal: AbortSignal.timeout(10000) })
        .then(response => {
            if (!response.ok) throw new Error("calendar unavailable");
            return response.json();
        })
        .then(({ calendarConnected, slots }) => {
            if (!calendarConnected || !Array.isArray(slots)) throw new Error("calendar unavailable");
            if (!slots.length) {
                status.textContent = "No upcoming times are available right now. Email Shannon to ask about alternatives.";
                return;
            }
            const items = slots.map(({ start }) => {
                const item = document.createElement("li");
                item.textContent = format.format(new Date(start));
                return item;
            });
            list.replaceChildren(...items);
            list.hidden = false;
            status.textContent = "Currently available (NSW time). Email Shannon to request a time; it isn’t held until confirmed.";
        })
        .catch(() => {
            status.textContent = "Live times are unavailable right now. Email Shannon to ask about sessions.";
        });
})();
