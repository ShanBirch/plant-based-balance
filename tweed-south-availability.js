(() => {
    const byId = id => document.getElementById(id);
    const status = byId("tweed-times-status"), list = byId("tweed-times"), form = byId("tweed-booking");
    const addFollowup = byId("tweed-add-followup"), count = byId("tweed-count"), frequency = byId("tweed-frequency"), total = byId("tweed-total");
    const offer = byId("tweed-offer"), firstDay = byId("tweed-first-day"), secondDay = byId("tweed-second-day");
    const first = byId("tweed-first"), second = byId("tweed-second"), secondRow = byId("tweed-second-row");
    const error = byId("tweed-error"), alternative = byId("tweed-email-alternative"), contact = byId("tweed-contact"), note = byId("tweed-checkout-note");
    const button = form.querySelector("button"), url = "/api/booking/tweed-checkout", zone = "Australia/Sydney";
    const dayFormat = new Intl.DateTimeFormat("en-AU", { timeZone: zone, weekday: "short", day: "numeric", month: "short" });
    const timeFormat = new Intl.DateTimeFormat("en-AU", { timeZone: zone, hour: "numeric", minute: "2-digit", timeZoneName: "short" });
    const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
    const names = { intro: "Tweed South PT intro pack (A$75 total)", full: "first full Tweed South coaching session (A$125)", followup: "Tweed South follow-up PT session (A$90)" };
    let days = new Map(), secondDays = new Map(), sending = false, paymentEnabled = false, fetchNumber = 0;
    const isPair = () => offer.value === "intro" || (offer.value === "followup" && count.value === "2") || (offer.value === "full" && addFollowup.value === "2");
    const weekly = () => offer.value === "followup" && frequency.value === "weekly";
    const recurAt = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    const keyFor = start => {
        const parts = Object.fromEntries(dayKey.formatToParts(new Date(start)).map(({type,value}) => [type,value]));
        return parts.year + "-" + parts.month + "-" + parts.day;
    };
    const addDays = (day, offset) => new Date(Date.parse(day + "T12:00:00Z") + offset * 86400000).toISOString().slice(0,10);
    const hasFutureDates = (a, b) => b > a && (!weekly() || b < addDays(a, 7));
    const tally = () => "A$" + (isPair() ? 180 : 90) + (weekly() ? " per week" : " total");
    const pickPages = new Map();
    const display = start => dayFormat.format(new Date(start)) + ", " + timeFormat.format(new Date(start));

    function setOptions(node, label, options) {
        const current = node.value;
        node.replaceChildren(new Option(label, ""), ...options);
        if (options.some(o => o.value === current)) node.value = current;
    }

    function renderCalendar(day, box) {
        const available = [...day.options].filter(o => o.value);
        if (!available.length) {
            box.replaceChildren();
            if (day === secondDay && !firstDay.value) {
                const hint = document.createElement("small");
                hint.className = "tweed-weekly-note";
                hint.textContent = "Choose your first day to see dates for the second visit.";
                box.append(hint);
            }
            return;
        }
        const size = 5, active = Math.max(0, available.findIndex(o => o.value === day.value));
        const page = Math.max(0, Math.min(pickPages.get(day) ?? Math.floor(active / size), Math.ceil(available.length / size) - 1));
        pickPages.set(day, page);
        const nav = (step, label, symbol, disabled) => {
            const b = document.createElement("button");
            b.className = "tweed-calendar-nav";
            b.type = "button"; b.textContent = symbol; b.disabled = disabled;
            b.setAttribute("aria-label", label);
            b.addEventListener("click", () => {
                pickPages.set(day, page + step);
                renderCalendar(day, box);
                (box.querySelector("button[aria-label='" + label + "']:not([disabled])") || box.querySelector(".tweed-calendar-days button"))?.focus();
            });
            return b;
        };
        const chips = document.createElement("div");
        chips.className = "tweed-calendar-days";
        for (const date of available.slice(page * size, (page + 1) * size)) {
            const b = document.createElement("button");
            b.type = "button"; b.textContent = date.textContent;
            b.dataset.date = date.value;
            b.setAttribute("aria-pressed", String(date.value === day.value));
            b.addEventListener("click", () => {
                day.value = date.value;
                if (day === firstDay) pickPages.delete(secondDay);
                updateTimePicks();
                box.querySelector("button[data-date='" + date.value + "']")?.focus();
            });
            chips.append(b);
        }
        box.replaceChildren(nav(-1, "Earlier dates", "‹", page === 0), chips, nav(1, "Later dates", "›", (page+1)*size >= available.length));
    }

    function updateTimePicks() {
        const fill = (day, time, choices) => {
            setOptions(time, "Choose a time (NSW)", (choices.get(day.value) || []).map(s => new Option(timeFormat.format(new Date(s)), s)));
            time.disabled = !day.value;
        };
        fill(firstDay, first, days);
        renderCalendar(firstDay, byId("tweed-first-calendar"));
        secondRow.hidden = !isPair();
        if (isPair()) {
            const later = [...secondDays.keys()].filter(day => firstDay.value && hasFutureDates(firstDay.value, day));
            setOptions(secondDay, "Choose a date", later.map(d => new Option(dayFormat.format(new Date(secondDays.get(d)[0])), d)));
            secondDay.disabled = !firstDay.value;
            fill(secondDay, second, secondDays);
            renderCalendar(secondDay, byId("tweed-second-calendar"));
        } else {
            secondDay.disabled = second.disabled = true;
        }
        button.disabled = sending || !first.value || (isPair() && !second.value);
    }
    for (const pick of [firstDay, first, secondDay, second]) pick.addEventListener("change", updateTimePicks);

    async function load() {
        const requestNumber = ++fetchNumber;
        const selectedOffer = offer.value;
        total.textContent = tally();
        byId("tweed-weekly-policy").hidden = !weekly();
        for (const key of Object.keys(names)) byId("tweed-offer-" + key).hidden = selectedOffer !== key;
        byId("tweed-first-day-label").textContent = isPair() ? "First session date" : "Session date";
        byId("tweed-first-label").textContent = isPair() ? "First session time" : "Session time";
        form.hidden = true;
        status.textContent = "Loading live availability…";
        try {
            const get = async key => {
                const result = await fetch("/api/booking?source=tweed_south_pt&offer=" + encodeURIComponent(key), { cache: "no-store", signal: AbortSignal.timeout(15000) });
                if (!result.ok) throw Error();
                return result.json();
            };
            const mixed = selectedOffer === "full" && isPair();
            const [a, b] = await Promise.all([get(selectedOffer), mixed ? get("followup") : Promise.resolve(null)]);
            const { calendarConnected, slots, checkoutEnabled } = a;
            if (requestNumber !== fetchNumber) return;
            if (!calendarConnected || !Array.isArray(slots) || (mixed && (!b?.calendarConnected || !Array.isArray(b?.slots)))) throw Error();
            days = new Map();
            const valid = slots.map(s => s.start).filter(s => typeof s === "string" && !Number.isNaN(Date.parse(s)));
            const walls = new Set(weekly() ? valid.map(start => keyFor(start) + "|" + recurAt.format(new Date(start))) : []);
            for (const start of valid) {
                const key = keyFor(start);
                if (weekly() && ![7,14,21].every(offset => walls.has(addDays(key, offset) + "|" + recurAt.format(new Date(start))))) continue;
                if (!days.has(key)) days.set(key, []);
                days.get(key).push(start);
            }
            secondDays = days;
            if (mixed) {
                secondDays = new Map();
                for (const { start } of b.slots) {
                    if (typeof start !== "string" || Number.isNaN(Date.parse(start))) continue;
                    const key = keyFor(start);
                    if (!secondDays.has(key)) secondDays.set(key, []);
                    secondDays.get(key).push(start);
                }
            }
            const keys = [...days.keys()].sort();
            if (!keys.length || (isPair() && !secondDays.size)) {
                status.textContent = "Not enough times are available right now. Email Shannon to ask about alternatives.";
                return;
            }
            paymentEnabled = checkoutEnabled === true && !weekly() && (!mixed || b?.checkoutEnabled === true);
            contact.hidden = !paymentEnabled;
            for (const input of contact.querySelectorAll("input")) input.disabled = !paymentEnabled;
            button.textContent = paymentEnabled ? "Continue to payment" : weekly() ? "Request a weekly spot by email" : isPair() ? "Request these times by email" : "Request this time by email";
            note.textContent = paymentEnabled
                ? "Your session dates are confirmed after payment, and you’ll receive calendar invitations."
                : weekly() ? "Shannon will confirm your regular time and payment details. No subscription starts from this request." : "This opens an email to Shannon. Your times aren't held until he confirms them.";
            const availableFirstDates = isPair() ? keys.filter(d => [...secondDays.keys()].some(b=>hasFutureDates(d,b))) : keys;
            if (!availableFirstDates.length) {
                status.textContent = "No matching start dates are available. Email Shannon to find a time.";
                return;
            }
            setOptions(firstDay, "Choose a date", availableFirstDates.map(d => new Option(dayFormat.format(new Date(days.get(d)[0])), d)));
            updateTimePicks();
            form.hidden = false;
            alternative.className = "email-alternative";
            status.textContent = weekly()
                ? "Pick the day and time you’d like to repeat each week. Times are NSW local."
                : "Choose " + (isPair() ? "two dates and times" : "a date and time") + ". Times are shown in NSW local time.";
        } catch {
            if (requestNumber === fetchNumber) status.textContent = "Live times are unavailable right now. Email Shannon to ask about sessions.";
        }
    }

    function reset() {
        firstDay.value = secondDay.value = first.value = second.value = "";
        error.textContent = "";
        pickPages.clear();
        load();
    }
    for (const control of [offer, count, frequency, addFollowup]) control.addEventListener("change", reset);

    form.addEventListener("submit", async event => {
        event.preventDefault();
        const starts = isPair() ? [first.value, second.value] : [first.value];
        if (sending || !form.reportValidity() || !starts.every(Boolean) || (isPair() && !hasFutureDates(firstDay.value,secondDay.value))) return;
        if (!paymentEnabled) {
            const mail = new URL(alternative.href);
            const request = offer.value === "followup" ? (weekly() ? "weekly Tweed PT" : "one-off Tweed PT") + " (" + tally() + ")" : offer.value === "full" && isPair() ? "the first full Tweed PT session plus a follow-up (A$215 total)" : names[offer.value];
            mail.searchParams.set("body", "Hi Shannon, could I book " + request + " for " + (isPair() ? "these times" : "this time") + " (NSW)?\n\n" + starts.map(display).join("\n") + (weekly() ? "\n\nPlease confirm whether the same time works each week." : ""));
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
                body: JSON.stringify({ name: data.get("name"), email: data.get("email"), website: data.get("website"), starts, offer: offer.value, frequency: "once" }) });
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
