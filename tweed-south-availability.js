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
    const quantity = byId("tweed-quantity");
    const weeklyQuantity = byId("tweed-weekly-quantity");
    const zone = "Australia/Sydney";
    const checkoutUrl = "/api/booking/tweed-checkout";
    let memberKey = window.tweedWeeklyKey;
    if (!memberKey && location.hash === "#weekly") {
        try { memberKey = sessionStorage.getItem("balance-tweed-weekly"); } catch {}
    }
    const memberUrl = checkoutUrl + "?action=weekly";
    const memberHeaders = memberKey ? { Authorization: "Bearer " + memberKey } : {};
    let membership;
    const datesPerPage = 5;
    const plans = {
        member: { offer: "full" },
        weekly: { offer: "full", name: "weekly coaching (A$125 per week)", recurring: true },
        full: { offer: "full", name: "a single coaching session (A$125)" },
        followup: { offer: "followup", name: "an extra training session (A$90)" },
        intro: { offer: "intro", name: "the two-session intro offer (A$75 total)", pair: true }
    };
    const dayFormat = new Intl.DateTimeFormat("en-AU", { timeZone: zone, weekday: "short", day: "numeric", month: "short" });
    const timeFormat = new Intl.DateTimeFormat("en-AU", { timeZone: zone, hour: "numeric", minute: "2-digit" });
    const dayKey = new Intl.DateTimeFormat("en-AU", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
    const display = start => dayFormat.format(new Date(start)) + ", " + timeFormat.format(new Date(start));
    let days = {};
    let availability = {};
    const count = () => selectedPlan === "intro" ? 2 : Number(quantity.value);
    const weeklyCount = () => Number(weeklyQuantity.value);
    const priceTotal = (plan, number) => plan.offer === "intro" ? 75 : plan.offer === "full" ? 125 + 90 * (number - 1) : 90 * number;
    let selectedPlan, request, requestNumber = 0, sending = false, paymentEnabled = false;

    function track(event, details = {}) {
        window.trackBalanceEvent?.(event, { source: "tweed_south_pt", offer: selectedPlan, ...details });
    }

    function newPicker(which) {
        const root = byId("tweed-" + which + "-picker");
        const calendar = byId("tweed-" + which + "-calendar");
        const slots = byId("tweed-" + which + "-slots");
        const nav = root.querySelector(".tweed-date-nav");
        const picker = { root, calendar, slots, nav, days: new Map(), dates: [], date: "", page: 0, start: "" };
        if (memberKey) {
            const type = document.createElement("select");
            const label = document.createElement("label");
            label.append("Session type", type);
            type.append(new Option("Coaching · 60 min + check-in", "full"), new Option("Extra PT · 45 min", "followup"));
            type.addEventListener("change", () => {
                const index = pickers.indexOf(picker);
                hideAfter(picker);
                showPicker(index, pickers[index - 1]?.date, false);
                updateReview();
            });
            root.insertBefore(label, calendar.parentElement);
            picker.type = type;
        }
        for (const button of nav.querySelectorAll("button")) {
            button.addEventListener("click", () => {
                picker.page += Number(button.dataset.step);
                renderDates(picker);
                if (button.disabled) picker.calendar.querySelector("button")?.focus();
            });
        }
        return picker;
    }

    const pickers = ["first", "second", "third", "fourth", "fifth"].map(newPicker);
    const first = pickers[0];

    function renderDates(picker) {
        const { calendar, nav, dates, date, page } = picker;
        const pageStart = page * datesPerPage;
        calendar.replaceChildren(...dates.slice(pageStart, pageStart + datesPerPage).map(key => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "booking-date-button";
            button.textContent = dayFormat.format(new Date(picker.days.get(key)[0]));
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
                hideAfter(picker);
                updateReview();
            });
            return button;
        }));
        nav.hidden = dates.length <= datesPerPage;
        nav.children[0].disabled = page === 0 || sending;
        nav.children[1].disabled = pageStart + datesPerPage >= dates.length || sending;
    }

    function renderTimes(picker) {
        picker.slots.replaceChildren(...(picker.days.get(picker.date) || []).map(start => {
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
                const index = pickers.indexOf(picker);
                track("booking_slot_selected", { visit: index + 1 });
                hideAfter(picker);
                if (index + 1 < count()) showPicker(index + 1, picker.date);
                updateReview();
            });
            return button;
        }));
    }

    function hideAfter(picker) {
        for (const next of pickers.slice(pickers.indexOf(picker) + 1)) {
            next.root.hidden = true;
            next.start = "";
        }
    }

    function showPicker(index, after = "", resetType = true) {
        const plan = plans[selectedPlan];
        const picker = pickers[index];
        if (picker.type && resetType) picker.type.value = index && (membership.extraCredits || membership.weeklyCount > 1) ? "followup" : "full";
        const offer = picker.type?.value || (index > 0 && plan.offer === "full" ? "followup" : plan.offer);
        picker.days = days[offer];
        const remaining = count() - index - 1;
        const last = remaining ? [...(days.followup && plan.offer === "full" && !memberKey ? days.followup : picker.days).keys()].at(-remaining) : null;
        const dates = [...picker.days.keys()].filter(date => date > after && (!membership || date >= membership.firstDate) && (!remaining || (last && date < last)));
        Object.assign(picker, { dates, date: dates[0] || "", start: "", page: 0 });
        renderDates(picker);
        renderTimes(picker);
        picker.root.hidden = !dates.length && !memberKey;
        return dates.length > 0;
    }

    function updateReview() {
        const plan = plans[selectedPlan];
        const starts = pickers.slice(0, count()).map(picker => picker.start);
        review.hidden = !starts.every(Boolean);
        if (review.hidden) return;
        const total = plan.recurring ? "A$" + priceTotal(plan, weeklyCount()) + "/week" : "A$" + priceTotal(plan, count()) + " total";
        byId("tweed-selected-slot").textContent = starts.map(display).join(" · ") + " NSW" + (memberKey ? "" : " · " + total);
    }

    function groupDates(slots) {
        const result = new Map();
        const starts = [...new Set(slots.map(slot => slot.start).filter(start => typeof start === "string" && Number.isFinite(Date.parse(start))))].sort();
        for (const start of starts) {
            const fields = Object.fromEntries(dayKey.formatToParts(new Date(start)).map(({ type, value }) => [type, value]));
            const key = fields.year + "-" + fields.month + "-" + fields.day;
            if (!result.has(key)) result.set(key, []);
            result.get(key).push(start);
        }
        return result;
    }

    function presentAvailability() {
        const plan = plans[selectedPlan];
        hideAfter(first);
        review.hidden = true;
        policy.hidden = !plan.recurring;
        byId("tweed-weekly-quantity-label").hidden = !plan.recurring;
        byId("tweed-quantity-label").hidden = plan.pair === true;
        for (const option of quantity.options) option.disabled = plan.recurring && Number(option.value) > weeklyCount();
        if (!plan.pair && quantity.selectedOptions[0].disabled) quantity.value = weeklyQuantity.value;
        const mixed = plan.offer === "full" && count() > 1;
        paymentEnabled = !memberKey && (plan.recurring ? availability.full.checkoutEnabled === true : availability[plan.offer].checkoutEnabled === true && (!mixed || availability.followup?.checkoutEnabled === true));
        contact.hidden = !paymentEnabled;
        for (const input of contact.querySelectorAll("input")) input.disabled = !paymentEnabled;
        submit.textContent = memberKey ? "Book these times" : paymentEnabled ? "Continue to payment" : plan.recurring ? "Request weekly coaching by email" : count() > 1 ? "Request these times by email" : "Request this time by email";
        note.textContent = memberKey ? "Available credits are used first. A future session is held until its weekly payment clears." : paymentEnabled
            ? plan.recurring ? "Your first weekly payment is due now. Your next payment is one week after your first visit." : plan.offer === "full" ? "We’ll email your training invitation after payment. Shannon will arrange your accountability check-in." : "We’ll email your calendar invitation after payment."
            : plan.recurring ? "Send Shannon your preferred first visit. He’ll confirm the booking and set up weekly billing with you." : "Shannon will confirm your time and payment by email.";
        byId("tweed-first-day-label").textContent = count() > 1 ? "First session" : "Session date";
        const available = showPicker(0);
        status.textContent = available ? "" : "There aren’t enough separate dates for this selection. Try fewer sessions or ask Shannon.";
        form.hidden = false;
        return available;
    }

    async function load() {
        const current = ++requestNumber;
        request?.abort();
        request = new AbortController();
        const plan = plans[selectedPlan];
        form.hidden = review.hidden = true;
        hideAfter(first);
        status.textContent = "Loading available times…";
        try {
            const get = async offer => {
                const key = plan.recurring && offer === "full" ? "weekly" : offer;
                const response = await fetch("/api/booking?source=tweed_south_pt&offer=" + key, {
                    cache: "no-store", signal: AbortSignal.any([request.signal, AbortSignal.timeout(15000)])
                });
                if (!response.ok) throw Error();
                const data = await response.json();
                if (!data.calendarConnected || !Array.isArray(data.slots)) throw Error();
                return data;
            };
            const offers = plan.offer === "full" ? ["full", "followup"] : [plan.offer];
            const results = await Promise.all(offers.map(get));
            if (current !== requestNumber) return;
            availability = Object.fromEntries(offers.map((offer, i) => [offer, results[i]]));
            days = Object.fromEntries(offers.map(offer => [offer, groupDates(availability[offer].slots)]));
            const available = presentAvailability();
            track(available ? "booking_available" : "booking_unavailable", { checkout_available: paymentEnabled });
        } catch {
            if (current !== requestNumber) return;
            status.textContent = "Live times are unavailable right now. Email Shannon to ask about sessions.";
            track("booking_unavailable", { reason: "availability_request_failed" });
        }
    }

    function selectPlan(choice) {
        if (selectedPlan === choice.value) return;
        selectedPlan = choice.value;
        quantity.value = "1";
        weeklyQuantity.value = "1";
        error.textContent = "";
        track("cta_click", { cta: "tweed_select_session" });
        load();
    }

    for (const choice of choices) choice.addEventListener("change", () => selectPlan(choice));

    for (const control of [quantity, weeklyQuantity]) control.addEventListener("change", presentAvailability);

    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (sending || form.hidden || review.hidden || !form.reportValidity()) return;
        const plan = plans[selectedPlan];
        const starts = pickers.slice(0, count()).map(picker => picker.start);
        if (memberKey) return reserveMemberVisits(starts);
        if (!paymentEnabled) {
            const mail = new URL(alternative.href);
            const visit = starts.length === 1 ? "this time" : "these times";
            const requested = plan.recurring ? weeklyCount() + " weekly PT session(s) at A$" + priceTotal(plan, weeklyCount()) + "/week" : plan.pair || count() === 1 ? plan.name : count() + " PT sessions (A$" + priceTotal(plan, count()) + " total)";
            mail.searchParams.set("body", "Hi Shannon, could I book " + requested + " for " + visit + " (NSW)?\n\n" + starts.map(display).join("\n"));
            track("cta_click", { cta: "tweed_request_session_email" });
            window.location.assign(mail.href);
            return;
        }

        sending = true;
        const locked = [...choices, quantity, weeklyQuantity, ...form.querySelectorAll("button:not(:disabled), #tweed-contact input")];
        const data = new FormData(form);
        for (const control of locked) control.disabled = true;
        error.textContent = "";
        track("booking_started");
        try {
            const response = await fetch(checkoutUrl, {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name: data.get("name"), email: data.get("email"), website: data.get("website"), starts, offer: plan.offer, frequency: plan.recurring ? "weekly" : "once", weeklyCount: plan.recurring ? weeklyCount() : undefined })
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
    async function loadMember() {
        const response = await fetch(memberUrl, { headers: memberHeaders, cache: "no-store" });
        if (!response.ok) throw Error();
        membership = await response.json();
        byId("tweed-credits").textContent = "Available credits: " + membership.mainCredits + " coaching, " + membership.extraCredits + " extra PT.";
        const upcoming = byId("tweed-upcoming");
        upcoming.replaceChildren(...membership.bookings.map(booking => {
            const item = document.createElement("li");
            item.textContent = display(booking.when) + " NSW · " + (booking.confirmed ? "Confirmed" : "Reserved");
            return item;
        }));
        upcoming.hidden = !membership.bookings.length;
        byId("tweed-membership").hidden = false;
    }

    async function reserveMemberVisits(starts) {
        sending = true;
        const locked = [...form.querySelectorAll("button:not(:disabled), select")];
        for (const control of locked) control.disabled = true;
        error.textContent = "";
        try {
            const response = await fetch(memberUrl, {
                method: "POST", headers: { ...memberHeaders, "Content-Type": "application/json" },
                body: JSON.stringify({ visits: starts.map((start, index) => ({ start, kind: pickers[index].type.value })) })
            });
            const result = await response.json();
            if (!response.ok) {
                if (result.error === "no_session_credit") error.textContent = "There’s no credit for that session type and week. Try another date or choose fewer sessions.";
                else if (result.error === "slot_taken") {
                    error.textContent = "A time just became unavailable. Please choose again.";
                    sending = false;
                    await load();
                } else error.textContent = "We couldn’t reserve those times. Contact Shannon for help.";
                return;
            }
            review.hidden = true;
            form.hidden = true;
            const confirmation = result.visits.every(visit => visit.paid) ? "Booked. Look out for your calendar invitations." : "Reserved. We’ll confirm any unpaid times when the related weekly payment clears.";
            sending = false;
            try { await loadMember(); await load(); } catch { /* Reservation is already durable. */ }
            status.textContent = confirmation;
        } catch {
            error.textContent = "We couldn’t check your reservation. Refresh to see whether it went through.";
        } finally {
            sending = false;
            for (const control of locked) control.disabled = false;
        }
    }

    if (memberKey) {
        sessions.open = true;
        document.querySelector(".tweed-offer-panel").hidden = true;
        selectedPlan = "member";
        status.textContent = "Loading your weekly coaching…";
        loadMember().then(load).catch(() => {
            status.textContent = "This booking link is unavailable. Email Shannon for help.";
        });
        return;
    }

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
