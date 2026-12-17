(() => {
    const byId = id => document.getElementById(id);
    const status = byId("tweed-times-status");
    const list = byId("tweed-times");
    const form = byId("tweed-booking");
    const choices = document.querySelectorAll('input[name="tweed-plan"]');
    const error = byId("tweed-error");
    const alternative = byId("tweed-email-alternative");
    const contact = byId("tweed-contact");
    const review = byId("tweed-review");
    const note = byId("tweed-checkout-note");
    const policy = byId("tweed-weekly-policy");
    const submit = byId("tweed-submit");
    const sessions = byId("sessions");
    const zone = "Australia/Sydney";
    const checkoutUrl = "/api/booking/tweed-checkout";
    const datesPerPage = 5;
    const plans = {
        weekly: { offer: "full", name: "weekly coaching (A$125 per week)", recurring: true },
        full: { offer: "full", name: "a single coaching session (A$125)" },
        followup: { offer: "followup", name: "an extra training session (A$90)" },
        intro: { offer: "intro", name: "the two-session intro offer (A$75 total)", pair: true }
    };
    const dayFormat = new Intl.DateTimeFormat("en-AU", { timeZone: zone, weekday: "short", day: "numeric", month: "short" });
    const timeFormat = new Intl.DateTimeFormat("en-AU", { timeZone: zone, hour: "numeric", minute: "2-digit" });
    const dayKey = new Intl.DateTimeFormat("en-AU", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
    const display = start => dayFormat.format(new Date(start)) + ", " + timeFormat.format(new Date(start));
    let days = new Map();
    let selectedPlan, request, requestNumber = 0, sending = false, paymentEnabled = false;

    function track(event, details = {}) {
        window.trackBalanceEvent?.(event, { source: "tweed_south_pt", offer: selectedPlan, ...details });
    }

    function newPicker(which) {
        const root = byId("tweed-" + which + "-picker");
        const calendar = byId("tweed-" + which + "-calendar");
        const slots = byId("tweed-" + which + "-slots");
        const nav = root.querySelector(".tweed-date-nav");
        const picker = { root, calendar, slots, nav, dates: [], date: "", page: 0, start: "" };
        for (const button of nav.querySelectorAll("button")) {
            button.addEventListener("click", () => {
                picker.page += Number(button.dataset.step);
                renderDates(picker);
                if (button.disabled) picker.calendar.querySelector("button")?.focus();
            });
        }
        return picker;
    }

    const first = newPicker("first");
    const second = newPicker("second");

    function renderDates(picker) {
        const { calendar, nav, dates, date, page } = picker;
        const pageStart = page * datesPerPage;
        calendar.replaceChildren(...dates.slice(pageStart, pageStart + datesPerPage).map(key => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "booking-date-button";
            button.textContent = dayFormat.format(new Date(days.get(key)[0]));
            button.classList.toggle("active", key === date);
            button.setAttribute("aria-pressed", String(key === date));
            button.addEventListener("click", () => {
                if (picker.date === key) return;
                picker.date = key;
                picker.start = "";
                for (const other of calendar.children) {
                    other.classList.toggle("active", other === button);
                    other.setAttribute("aria-pressed", String(other === button));
                }
                renderTimes(picker);
                if (picker === first) second.root.hidden = true;
                updateReview();
            });
            return button;
        }));
        nav.hidden = dates.length <= datesPerPage;
        nav.children[0].disabled = page === 0 || sending;
        nav.children[1].disabled = pageStart + datesPerPage >= dates.length || sending;
    }

    function renderTimes(picker) {
        picker.slots.replaceChildren(...(days.get(picker.date) || []).map(start => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "booking-slot";
            button.textContent = timeFormat.format(new Date(start));
            button.classList.toggle("active", start === picker.start);
            button.setAttribute("aria-pressed", String(start === picker.start));
            button.addEventListener("click", () => {
                if (picker.start === start) return;
                picker.start = start;
                for (const other of picker.slots.children) {
                    other.classList.toggle("active", other === button);
                    other.setAttribute("aria-pressed", String(other === button));
                }
                track("booking_slot_selected", { visit: picker === first ? 1 : 2 });
                if (picker === first && plans[selectedPlan].pair) {
                    setDates(second, [...days.keys()].filter(key => key > first.date));
                    second.root.hidden = false;
                }
                updateReview();
            });
            return button;
        }));
    }

    function setDates(picker, dates) {
        Object.assign(picker, { dates, date: dates[0] || "", start: "", page: 0 });
        renderDates(picker);
        renderTimes(picker);
    }

    function updateReview() {
        const pair = plans[selectedPlan].pair;
        review.hidden = !first.start || (pair && (second.root.hidden || !second.start));
        if (review.hidden) return;
        const starts = pair ? [first.start, second.start] : [first.start];
        byId("tweed-selected-slot").textContent = starts.map(display).join(" · ") + " NSW";
    }

    async function load() {
        const current = ++requestNumber;
        request?.abort();
        request = new AbortController();
        const plan = plans[selectedPlan];
        form.hidden = review.hidden = second.root.hidden = true;
        status.textContent = "Loading available times…";
        try {
            const response = await fetch("/api/booking?source=tweed_south_pt&offer=" + plan.offer, {
                cache: "no-store", signal: AbortSignal.any([request.signal, AbortSignal.timeout(15000)])
            });
            if (!response.ok) throw Error();
            const { calendarConnected, slots, checkoutEnabled } = await response.json();
            if (current !== requestNumber) return;
            if (!calendarConnected || !Array.isArray(slots)) throw Error();

            days = new Map();
            const starts = [...new Set(slots.map(slot => slot.start).filter(start => typeof start === "string" && Number.isFinite(Date.parse(start))))];
            starts.sort((a, b) => Date.parse(a) - Date.parse(b));
            for (const start of starts) {
                const parts = dayKey.formatToParts(new Date(start));
                const fields = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
                const key = fields.year + "-" + fields.month + "-" + fields.day;
                if (!days.has(key)) days.set(key, []);
                days.get(key).push(start);
            }

            const dates = [...days.keys()];
            const firstDates = plan.pair ? dates.slice(0, -1) : dates;
            if (!firstDates.length) {
                status.textContent = "No matching dates are available. Email Shannon to find a time.";
                track("booking_unavailable", { reason: "no_available_times" });
                return;
            }

            paymentEnabled = checkoutEnabled === true && !plan.recurring;
            contact.hidden = !paymentEnabled;
            for (const input of contact.querySelectorAll("input")) input.disabled = !paymentEnabled;
            policy.hidden = !plan.recurring;
            submit.textContent = paymentEnabled ? "Continue to payment" : plan.recurring ? "Request weekly coaching by email" : plan.pair ? "Request these times by email" : "Request this time by email";
            note.textContent = paymentEnabled
                ? plan.offer === "full" ? "We’ll email your training invitation after payment. Shannon will arrange your accountability check-in." : "We’ll email your calendar invitation after payment."
                : plan.recurring ? "Send Shannon your preferred first visit. He’ll confirm the booking and set up weekly billing with you." : "Shannon will confirm your time and payment by email.";
            byId("tweed-first-day-label").textContent = plan.pair ? "First session" : "Session date";
            setDates(first, firstDates);
            form.hidden = false;
            status.textContent = "";
            track("booking_available", { checkout_available: paymentEnabled });
        } catch {
            if (current !== requestNumber) return;
            status.textContent = "Live times are unavailable right now. Email Shannon to ask about sessions.";
            track("booking_unavailable", { reason: "availability_request_failed" });
        }
    }

    function selectPlan(choice) {
        if (selectedPlan === choice.value) return;
        selectedPlan = choice.value;
        error.textContent = "";
        track("cta_click", { cta: "tweed_select_session" });
        load();
    }

    for (const choice of choices) choice.addEventListener("change", () => selectPlan(choice));

    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (sending || form.hidden || review.hidden || !form.reportValidity()) return;
        const plan = plans[selectedPlan];
        const starts = plan.pair ? [first.start, second.start] : [first.start];
        if (!paymentEnabled) {
            const mail = new URL(alternative.href);
            const visit = starts.length === 1 ? "this time" : "these times";
            mail.searchParams.set("body", "Hi Shannon, could I book " + plan.name + " for " + visit + " (NSW)?\n\n" + starts.map(display).join("\n"));
            track("cta_click", { cta: "tweed_request_session_email" });
            window.location.assign(mail.href);
            return;
        }

        sending = true;
        const locked = [...choices, ...form.querySelectorAll("button:not(:disabled), #tweed-contact input")];
        const data = new FormData(form);
        for (const control of locked) control.disabled = true;
        error.textContent = "";
        track("booking_started");
        try {
            const response = await fetch(checkoutUrl, {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name: data.get("name"), email: data.get("email"), website: data.get("website"), starts, offer: plan.offer, frequency: "once" })
            });
            const result = await response.json();
            if (response.status === 409 && result.error === "slot_taken") {
                error.textContent = "A time just became unavailable. Please choose again.";
                track("booking_error", { reason: "slot_no_longer_available" });
                sending = false;
                await load();
                return;
            }
            if (!response.ok || new URL(result.checkoutUrl).origin !== "https://checkout.stripe.com") throw Error();
            window.location.assign(result.checkoutUrl);
        } catch {
            error.textContent = "Couldn’t open payment. Refresh or email Shannon for help.";
            track("booking_error", { reason: "checkout_failed" });
        } finally {
            sending = false;
            for (const control of locked) control.disabled = false;
        }
    });

    async function checkReceipt(receipt) {
        form.hidden = list.hidden = true;
        status.textContent = "Checking your payment and reservations…";
        for (let attempt = 0; attempt < 7; attempt++) {
            try {
                const response = await fetch(checkoutUrl + "?receipt=" + encodeURIComponent(receipt), { cache: "no-store", signal: AbortSignal.timeout(6000) });
                const result = await response.json();
                if (response.ok && result.status === "booked" && Array.isArray(result.sessions)) {
                    status.textContent = "You’re booked. Check your email for your calendar invitations (NSW time).";
                    list.replaceChildren(...result.sessions.map(when => {
                        const item = document.createElement("li");
                        item.textContent = when;
                        return item;
                    }));
                    list.hidden = false;
                    return;
                }
            } catch { /* Webhook confirmation still runs. */ }
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
        status.textContent = "Your booking isn’t confirmed here yet. Check for your calendar invitations or email Shannon before trying to pay again.";
    }

    function openChoice() {
        const id = location.hash.slice(1);
        if (id === "call" || id === "sessions") byId(id).open = true;
    }
    window.addEventListener("hashchange", openChoice);
    const receipt = new URLSearchParams(location.hash.slice(1)).get("receipt");
    if (receipt) {
        sessions.open = true;
        document.querySelector(".tweed-offer-panel").hidden = true;
        checkReceipt(receipt);
    } else {
        openChoice();
        if (location.pathname === "/tweed-south" && !location.hash) sessions.open = true;
        if (location.hash === "#cancelled") {
            sessions.open = true;
            status.textContent = "Checkout was cancelled. Any unpaid times will be released when the hold expires.";
        }
        const restoredChoice = [...choices].find(choice => choice.checked);
        if (restoredChoice) selectPlan(restoredChoice);
    }
})();
