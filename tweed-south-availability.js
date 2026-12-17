(() => {
    const byId = id => document.getElementById(id);
    const status = byId("tweed-times-status"), list = byId("tweed-times"), form = byId("tweed-booking");
    const offer = byId("tweed-offer"), firstDay = byId("tweed-first-day"), secondDay = byId("tweed-second-day");
    const first = byId("tweed-first"), second = byId("tweed-second"), secondRow = byId("tweed-second-row");
    const error = byId("tweed-error"), alternative = byId("tweed-email-alternative"), contact = byId("tweed-contact"), note = byId("tweed-checkout-note");
    const button = form.querySelector("button"), url = "/api/booking/tweed-checkout", zone = "Australia/Sydney";
    const dayFormat = new Intl.DateTimeFormat("en-AU", { timeZone: zone, weekday: "short", day: "numeric", month: "short" });
    const timeFormat = new Intl.DateTimeFormat("en-AU", { timeZone: zone, hour: "numeric", minute: "2-digit", timeZoneName: "short" });
    const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
    const names = { intro: "Tweed South PT intro pack (A$75 total)", full: "first full Tweed South coaching session (A$125)", followup: "Tweed South follow-up PT session (A$90)" };
    let days = new Map(), sending = false, paymentEnabled = false, fetchNumber = 0;
    const isPair = () => offer.value === "intro";
    const display = start => dayFormat.format(new Date(start)) + ", " + timeFormat.format(new Date(start));

    function setOptions(node, label, options) {
        const current = node.value;
        node.replaceChildren(new Option(label, ""), ...options);
        if (options.some(o => o.value === current)) node.value = current;
    }

    function updateTimePicks() {
        const fill = (day, time) => {
            setOptions(time, "Choose a time (NSW)", (days.get(day.value) || []).map(s => new Option(timeFormat.format(new Date(s)), s)));
            time.disabled = !day.value;
        };
        fill(firstDay, first);
        secondRow.hidden = !isPair();
        if (isPair()) {
            const later = [...days.keys()].filter(day => firstDay.value && day > firstDay.value);
            setOptions(secondDay, "Choose a date", later.map(d => new Option(dayFormat.format(new Date(days.get(d)[0])), d)));
            secondDay.disabled = !firstDay.value;
            fill(secondDay, second);
        } else {
            secondDay.disabled = second.disabled = true;
        }
        button.disabled = sending || !first.value || (isPair() && !second.value);
    }
    for (const pick of [firstDay, first, secondDay, second]) pick.addEventListener("change", updateTimePicks);

    async function load() {
        const requestNumber = ++fetchNumber;
        const selectedOffer = offer.value;
        for (const key of Object.keys(names)) byId("tweed-offer-" + key).hidden = selectedOffer !== key;
        byId("tweed-first-day-label").textContent = isPair() ? "First session date" : "Session date";
        byId("tweed-first-label").textContent = isPair() ? "First session time" : "Session time";
        form.hidden = true;
        status.textContent = "Loading live availability…";
        try {
            const response = await fetch("/api/booking?source=tweed_south_pt&offer=" + encodeURIComponent(selectedOffer), { cache: "no-store", signal: AbortSignal.timeout(15000) });
            if (!response.ok) throw Error();
            const { calendarConnected, slots, checkoutEnabled } = await response.json();
            if (requestNumber !== fetchNumber) return;
            if (!calendarConnected || !Array.isArray(slots)) throw Error();
            days = new Map();
            for (const {start} of slots) {
                if (typeof start !== "string" || Number.isNaN(Date.parse(start))) continue;
                const parts = Object.fromEntries(dayKey.formatToParts(new Date(start)).map(({type,value}) => [type,value]));
                const key = parts.year + "-" + parts.month + "-" + parts.day;
                if (!days.has(key)) days.set(key, []);
                days.get(key).push(start);
            }
            const keys = [...days.keys()].sort();
            if (keys.length < (isPair() ? 2 : 1)) {
                status.textContent = "Not enough times are available right now. Email Shannon to ask about alternatives.";
                return;
            }
            paymentEnabled = checkoutEnabled === true;
            contact.hidden = !paymentEnabled;
            for (const input of contact.querySelectorAll("input")) input.disabled = !paymentEnabled;
            button.textContent = paymentEnabled ? "Continue to payment" : isPair() ? "Request these times by email" : "Request this time by email";
            note.textContent = paymentEnabled
                ? "Your session dates are confirmed after payment, and you’ll receive calendar invitations."
                : "This opens an email to Shannon. Your times aren't held until he confirms them.";
            const availableFirstDates = isPair() ? keys.slice(0, -1) : keys;
            setOptions(firstDay, "Choose a date", availableFirstDates.map(d => new Option(dayFormat.format(new Date(days.get(d)[0])), d)));
            updateTimePicks();
            form.hidden = false;
            alternative.className = "email-alternative";
            status.textContent = "Choose " + (isPair() ? "two dates and times" : "a date and time") + ". Times are shown in NSW local time.";
        } catch {
            if (requestNumber === fetchNumber) status.textContent = "Live times are unavailable right now. Email Shannon to ask about sessions.";
        }
    }

    offer.addEventListener("change", () => {
        firstDay.value = secondDay.value = first.value = second.value = "";
        error.textContent = "";
        load();
    });

    form.addEventListener("submit", async event => {
        event.preventDefault();
        const starts = isPair() ? [first.value, second.value] : [first.value];
        if (sending || !form.reportValidity() || !starts.every(Boolean) || (isPair() && secondDay.value <= firstDay.value)) return;
        if (!paymentEnabled) {
            const mail = new URL(alternative.href);
            mail.searchParams.set("body", "Hi Shannon, could I book the " + names[offer.value] + " for " + (isPair() ? "these times" : "this time") + " (NSW)?\n\n" + starts.map(display).join("\n"));
            window.location.assign(mail.href);
            return;
        }
        sending = true;
        offer.disabled = true;
        button.disabled = true;
        error.textContent = "";
        try {
            const data = new FormData(form);
            const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name: data.get("name"), email: data.get("email"), website: data.get("website"), starts, offer: offer.value }) });
            const result = await response.json();
            if (response.status === 409 && result.error === "slot_taken") {
                error.textContent = "A time just became unavailable. Please choose again.";
                await load();
                return;
            }
            if (!response.ok || new URL(result.checkoutUrl).origin !== "https://checkout.stripe.com") throw Error();
            window.location.assign(result.checkoutUrl);
        } catch {
            error.textContent = "Couldn't open payment. You haven't been charged on this page. Refresh or email Shannon for help.";
        } finally {
            sending = false;
            offer.disabled = false;
            updateTimePicks();
        }
    });

    async function checkReceipt(receipt) {
        form.hidden = list.hidden = true;
        status.textContent = "Checking your payment and reservations…";
        for (let attempt = 0; attempt < 7; attempt++) {
            try {
                const response = await fetch(url + "?receipt=" + encodeURIComponent(receipt), { cache: "no-store", signal: AbortSignal.timeout(6000) });
                const result = await response.json();
                if (response.ok && result.status === "booked" && Array.isArray(result.sessions)) {
                    status.textContent = "You're booked in. Check your email for your calendar invitations (NSW time).";
                    list.replaceChildren(...result.sessions.map(when => {
                        const item = document.createElement("li"); item.textContent = when; return item;
                    }));
                    list.hidden = false;
                    return;
                }
            } catch { /* Webhook/worker confirmation still runs. */ }
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
        status.textContent = "Your booking isn't confirmed here yet. Check for your calendar invitations, or email Shannon before trying to pay again.";
    }

    function openChoice() {
        const id = location.hash.slice(1);
        if (id === "call" || id === "sessions") byId(id).open = true;
    }
    const receipt = new URLSearchParams(location.hash.slice(1)).get("receipt");
    window.addEventListener("hashchange", openChoice);
    if (receipt) {
        byId("sessions").open = true;
        offer.disabled = true;
        checkReceipt(receipt);
    } else {
        openChoice();
        if (location.pathname === "/tweed-south" && !location.hash) byId("sessions").open = true;
        if (location.hash === "#cancelled") {
            byId("sessions").open = true;
            error.textContent = "Checkout was cancelled. Unpaid times will be released when the hold expires.";
        }
        load();
    }
})();
