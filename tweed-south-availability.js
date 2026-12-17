(() => {
    const status = document.getElementById("tweed-times-status");
    const list = document.getElementById("tweed-times");
    const form = document.getElementById("tweed-booking");
    const first = document.getElementById("tweed-first");
    const second = document.getElementById("tweed-second");
    const error = document.getElementById("tweed-error");
    const alternative = document.getElementById("tweed-email-alternative");
    const contact = document.getElementById("tweed-contact");
    const checkoutNote = document.getElementById("tweed-checkout-note");
    const button = form.querySelector("button");
    const format = new Intl.DateTimeFormat("en-AU", {
        timeZone: "Australia/Sydney",
        weekday: "short", day: "numeric", month: "short",
        hour: "numeric", minute: "2-digit", timeZoneName: "short",
    });
    let options = [];
    let sending = false;
    let paymentEnabled = false;
    const url = "/api/booking/tweed-checkout";
    const label = start => format.format(new Date(start));
    const option = ({ start }) => new Option(label(start), start);

    function updateSecond() {
        const selection = second.value;
        second.replaceChildren(new Option("Choose a later time (NSW)", ""), ...options.filter(s => s.start > first.value && first.value).map(option));
        if ([...second.options].some(s => s.value === selection)) second.value = selection;
        second.disabled = !first.value;
        button.disabled = sending || !first.value || !second.value;
    }
    first.addEventListener("change", updateSecond);
    second.addEventListener("change", updateSecond);

    async function load() {
        try {
            const response = await fetch("/api/booking?source=tweed_south_pt", { cache: "no-store", signal: AbortSignal.timeout(10000) });
            if (!response.ok) throw Error();
            const { calendarConnected, slots, checkoutEnabled } = await response.json();
            if (!calendarConnected || !Array.isArray(slots)) throw Error();
            options = slots.filter(s => typeof s.start === "string" && !Number.isNaN(Date.parse(s.start)));
            paymentEnabled = checkoutEnabled === true;
            if (options.length >= 2) {
                contact.hidden = !paymentEnabled;
                for (const input of contact.querySelectorAll("input")) input.disabled = !paymentEnabled;
                button.textContent = paymentEnabled ? "Continue to payment" : "Request these times by email";
                checkoutNote.textContent = paymentEnabled
                    ? "Both dates are confirmed after one A$75 payment. You’ll receive two calendar invitations."
                    : "This opens an email to Shannon. Your times aren't held until he confirms them.";
                // Leave at least one later date for the second visit.
                first.replaceChildren(new Option("Choose a time (NSW)", ""), ...options.slice(0, -1).map(option));
                updateSecond();
                form.hidden = false;
                list.hidden = true;
                alternative.className = "email-alternative";
                status.textContent = "Choose two available dates. All times are NSW local time.";
            } else {
                form.hidden = true;
                list.replaceChildren(...options.map(({ start }) => {
                    const item = document.createElement("li");
                    item.textContent = label(start);
                    return item;
                }));
                list.hidden = !options.length;
                status.textContent = options.length
                    ? "Email Shannon to request a time. It isn't held until confirmed."
                    : "No upcoming times are available right now. Email Shannon to ask about alternatives.";
            }
        } catch {
            form.hidden = true;
            list.hidden = true;
            status.textContent = "Live times are unavailable right now. Email Shannon to ask about sessions.";
        }
    }

    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (sending || !form.reportValidity() || first.value >= second.value) return;
        if (!paymentEnabled) {
            const mail = new URL(alternative.href);
            mail.searchParams.set("body", "Hi Shannon, could I book the Tweed South intro pack for these two times (NSW)?\n\n1. " + label(first.value) + "\n2. " + label(second.value));
            window.location.assign(mail.href);
            return;
        }
        sending = true;
        button.disabled = true;
        error.textContent = "";
        try {
            const data = new FormData(form);
            const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name: data.get("name"), email: data.get("email"), website: data.get("website"), starts: [first.value, second.value] }) });
            const result = await response.json();
            if (response.status === 409 && result.error === "slot_taken") {
                error.textContent = "A time just became unavailable. Please choose two fresh times.";
                await load();
                return;
            }
            if (!response.ok || new URL(result.checkoutUrl).origin !== "https://checkout.stripe.com") throw Error();
            window.location.assign(result.checkoutUrl);
            return;
        } catch {
            error.textContent = "Couldn't open payment. You haven't been charged on this page. Refresh or email Shannon for help.";
        } finally {
            sending = false;
            updateSecond();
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
            } catch { /* The webhook can still confirm without the return page. */ }
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
        status.textContent = "Your booking isn't confirmed here yet. Check for your calendar invitations, or email Shannon before trying to pay again.";
    }
    const receipt = new URLSearchParams(location.hash.slice(1)).get("receipt");
    function openChoice() {
        const id = location.hash.slice(1);
        if (id === "call" || id === "sessions") document.getElementById(id).open = true;
    }
    window.addEventListener("hashchange", openChoice);
    if (receipt) {
        document.getElementById("sessions").open = true;
        checkReceipt(receipt);
    } else {
        openChoice();
        if (location.pathname === "/tweed-south" && !location.hash) document.getElementById("sessions").open = true;
        if (location.hash === "#cancelled") {
            document.getElementById("sessions").open = true;
            error.textContent = "Checkout was cancelled. Unpaid times will be released when the hold expires.";
        }
        load();
    }
})();
