(() => {
    const byId = id => document.getElementById(id);
    const status = byId("tweed-times-status");
    const list = byId("tweed-times");
    const form = byId("tweed-booking");
    const error = byId("tweed-error");
    const alternative = byId("tweed-email-alternative");
    const contact = byId("tweed-contact");
    const review = byId("tweed-review");
    const note = byId("tweed-checkout-note");
    const policy = byId("tweed-weekly-policy");
    const submit = byId("tweed-submit");
    const paymentNext = byId("tweed-payment-next");
    const sessions = byId("sessions");
    const quantity = byId("tweed-quantity");
    const fewer = byId("tweed-fewer");
    const weeklyQuantity = byId("tweed-weekly-quantity");
    const extras = byId("tweed-extra-mode");
    const startMenu = byId("booking-start");
    const calendar = byId("tweed-calendar");
    const dates = byId("tweed-dates");
    const times = byId("tweed-slots");
    const earlier = byId("tweed-earlier");
    const later = byId("tweed-later");
    const more = byId("tweed-more-times");
    const selection = byId("tweed-selected");
    const sessionType = byId("tweed-session-type");
    const zone = "Australia/Sydney";
    const checkoutUrl = "/api/booking/tweed-checkout";
    const refs = new URLSearchParams(location.search).getAll("ref");
    const referral = refs.length === 1 && refs[0] === "snap_newsletter" ? refs[0] : undefined;
    let memberKey = window.tweedWeeklyKey;
    if (!memberKey && location.hash === "#weekly") {
        try { memberKey = sessionStorage.getItem("balance-tweed-weekly"); } catch {}
    }
    const memberUrl = checkoutUrl + "?action=weekly";
    const memberHeaders = memberKey ? { Authorization: "Bearer " + memberKey } : {};
    const dayFormat = new Intl.DateTimeFormat("en-AU", { timeZone: zone, weekday: "short", day: "numeric", month: "short" });
    const timeFormat = new Intl.DateTimeFormat("en-AU", { timeZone: zone, hour: "numeric", minute: "2-digit" });
    const dateKey = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
    const weekday = new Intl.DateTimeFormat("en-AU", { timeZone: zone, weekday: "short" });
    const dayNumber = new Intl.DateTimeFormat("en-AU", { timeZone: zone, day: "numeric" });
    const monthLabel = new Intl.DateTimeFormat("en-AU", { timeZone: zone, month: "long", year: "numeric" });
    const display = start => dayFormat.format(new Date(start)) + ", " + timeFormat.format(new Date(start));
    const dayFor = start => dateKey.format(new Date(start));
    const datesPerPage = 5;
    const previewTimes = 9;
    let mode = "full", membership, request, availability, activeDay, page = 0, showAll = false;
    let selected = [], sending = false, paymentEnabled = false, paymentOpen = false, cancelled = false, fewerDates = false, route;

    const count = () => mode === "intro" ? 2 : recurring() && !fewerDates ? weeklyCount() : Number(quantity.querySelector(":checked").value);
    const weeklyCount = () => Number(weeklyQuantity.value);
    const recurring = () => route === "recurring";
    const offer = () => mode === "member" ? "full" : mode;
    const total = (n = count()) => mode === "intro" ? 75 : mode === "followup" ? 90 * n : 125 + 90 * (n - 1);
    const ordered = visits => [...visits].sort((a, b) => a.start.localeCompare(b.start));

    function track(event, details = {}) {
        window.trackBalanceEvent?.(event, { source: "tweed_south_pt", offer: recurring() ? "weekly" : mode, ...details });
    }

    function weekOf(start){
        const day=new Date(new Date(start).toLocaleDateString('sv-SE',{timeZone:'Australia/Sydney'})+'T00:00:00Z');
        return day.getTime()-(day.getUTCDay()+6)%7*86400000;
    }
    function sessionsFit(visits) {
        const sorted = ordered(visits);
        if (mode === "intro" && new Set(sorted.map(visit => dayFor(visit.start))).size !== sorted.length) return false;
        if(recurring()&&sorted.length&&sorted.some(v=>weekOf(v.start)!==weekOf(sorted[0].start)))return false;
        let freeAfter = 0;
        return sorted.every((visit, index) => {
            const type = mode === "member" ? visit.kind : mode === "full" && index ? "followup" : mode;
            const slot = availability[type]?.slots.get(visit.start);
            const start = Date.parse(visit.start);
            if (!slot || start < freeAfter) return false;
            freeAfter = slot.end + 15 * 60000;
            return true;
        });
    }

    function visibleStarts() {
        const offers = mode === "member" ? [sessionType.value] : mode === "full" && count() > 1 ? ["full", "followup"] : [mode];
        return [...new Set(offers.flatMap(type => [...(availability?.[type]?.slots.keys() || [])]))]
            .filter(start => !membership || dayFor(start) >= membership.firstDate)
            .sort();
    }

    function renderDates(dayStarts) {
        const dayList = [...dayStarts.keys()];
        const slice = dayList.slice(page * datesPerPage, (page + 1) * datesPerPage);
        const first = dayStarts.get(slice[0])?.[0] || (slice.length?slice[0]+'T00:00:00Z':null);
        const last = dayStarts.get(slice.at(-1))?.[0] || (slice.length?slice.at(-1)+'T00:00:00Z':null);
        const from = first ? monthLabel.format(new Date(first)) : "";
        const to = last ? monthLabel.format(new Date(last)) : "";
        byId("tweed-date-range").textContent = recurring()&&first&&last
            ? dayFormat.format(new Date(first))+' – '+dayFormat.format(new Date(last))
            : from === to ? from : from + " – " + to;
        earlier.disabled = sending || page === 0;
        later.disabled = sending || (page + 1) * datesPerPage >= dayList.length;
        const chosenDays = new Set(selected.map(visit => dayFor(visit.start)));
        dates.replaceChildren(...slice.map(day => {
            const start = new Date(dayStarts.get(day)[0] || day+'T00:00:00Z');
            const button = document.createElement("button");
            const number = document.createElement("strong");
            const chosen = chosenDays.has(day);
            button.type = "button";
            button.className = "booking-date-button";
            button.dataset.day = day;
            button.disabled = !dayStarts.get(day).length;
            button.classList.toggle("active", activeDay === day);
            button.classList.toggle("has-session", chosen);
            button.setAttribute("aria-pressed", String(activeDay === day));
            button.setAttribute("aria-label", dayFormat.format(start) + (chosen ? ", time selected" : ""));
            number.textContent = dayNumber.format(start);
            button.append(weekday.format(start), number);
            return button;
        }));
    }

    function renderTimes(dayStarts) {
        const starts = dayStarts.get(activeDay) || [];
        byId("tweed-time-heading").textContent = starts.length
            ? dayFormat.format(new Date(starts[0])) + " · NSW time"
            : recurring()? "Choose a date. Grey days are unavailable." : "Choose a date to see available times.";
        const chosen = new Set(selected.map(visit => visit.start));
        const offered = starts.filter(start => chosen.has(start) || sessionsFit([...selected, { start, kind: sessionType.value }]));
        more.hidden = offered.length <= previewTimes;
        more.textContent = showAll ? "Show fewer times" : "Show all times";
        more.setAttribute("aria-expanded", String(showAll));
        const displayTimes = showAll ? offered : offered.filter((start, i) => i < previewTimes || chosen.has(start));
        if (starts.length && !offered.length) byId("tweed-time-heading").textContent = "No times fit on this date. Choose another date.";
        times.replaceChildren(...displayTimes.map(start => {
            const button = document.createElement("button");
            const picked = chosen.has(start);
            button.type = "button";
            button.className = "booking-slot";
            button.dataset.start = start;
            button.textContent = timeFormat.format(new Date(start));
            button.classList.toggle("active", picked);
            button.setAttribute("aria-pressed", String(picked));
            if (!picked && selected.length === count() && !(recurring()&&count()===1)) button.setAttribute("aria-disabled", "true");
            return button;
        }));
    }

    function weeklyLink(){
        if(!recurring())return;
        const url=new URL('/coaching',location.origin);
        url.hash='face-to-face';
        url.searchParams.set('local_extras',weeklyCount()-1);
        const times=selected.slice(0,weeklyCount()).map(visit=>new Date(visit.start).toISOString());
        if(times.length)url.searchParams.set('times',times.join(','));
        byId('weekly-sign').href=url.href;
    }

    function renderSelected() {
        weeklyLink();
        if(recurring())byId("weekly-sign").hidden=!sessionsFit(selected);
        byId("tweed-progress").textContent = selected.length + " of " + count() + " selected";
        selection.hidden = !selected.length;
        selection.replaceChildren(...selected.map((visit, index) => {
            const item = document.createElement("li");
            const button = document.createElement("button");
            const cross = document.createElement("span");
            const label = display(visit.start);
            const coaching = mode === "member" ? visit.kind === "full" : mode === "full" && index === 0 && availability.full.slots.has(visit.start);
            const type = recurring() ? (index ? " · Extra PT 45 min" : " · Check-in + PT 65 min") : mode === "intro" ? "" : coaching ? " · Coaching" : " · Extra PT";
            button.type = "button";
            button.dataset.remove = visit.start;
            button.setAttribute("aria-label", "Remove " + label + type);
            cross.textContent = "×";
            cross.setAttribute("aria-hidden", "true");
            button.append(label + type, cross);
            item.append(button);
            return item;
        }));
        const ready = selected.length === count() && sessionsFit(selected);
        if (!ready) paymentOpen = false;
        paymentNext.hidden = !ready || !paymentEnabled || paymentOpen;
        review.hidden = !ready || (paymentEnabled && !paymentOpen);
    }

    function render(focus) {
        if (!availability) return;
        const dayStarts = new Map();
        if(recurring())for(const day of window.sessionCalendar.range(true).dates)dayStarts.set(dayFor(day),[]);
        for (const start of visibleStarts()) {
            const day = dayFor(start);
            if (!dayStarts.has(day)) dayStarts.set(day, []);
            dayStarts.get(day).push(start);
        }
        page = Math.max(0, Math.min(page, Math.ceil(dayStarts.size / datesPerPage) - 1));
        calendar.hidden = !dayStarts.size;
        if (![...dayStarts.values()].some(day=>day.length)) status.textContent = recurring() ? "No first-week times available. Choose a style to see coaching options or try again later." : "No times are available right now. Email Shannon to find a time.";
        renderDates(dayStarts);
        renderTimes(dayStarts);
        renderSelected();
        const next = focus && calendar.querySelector(focus);
        next?.focus({ preventScroll: true });
    }

    function updateOptions() {
        const repeat = recurring();
        byId("tweed-public-options").hidden = Boolean(memberKey);
        byId("tweed-session-type-label").hidden = !memberKey;
        quantity.hidden = mode === "intro" || (repeat && !fewerDates);
        quantity.querySelector("legend").textContent = repeat ? "How many sessions to book now?" : "How many sessions?";
        byId("weekly-sign").hidden = !repeat;
        weeklyLink();
        byId("tweed-weekly-quantity-label").hidden = !repeat;
        fewer.hidden = !repeat || weeklyCount() === 1;
        fewer.textContent = fewerDates ? "Book all dates now" : "Book fewer dates now";
        fewer.setAttribute("aria-expanded", String(fewerDates));
        if (repeat && count() > weeklyCount()) quantity.querySelector('[value="' + weeklyCount() + '"]').checked = true;
        for (const radio of quantity.querySelectorAll("input")) radio.disabled = repeat && Number(radio.value) > weeklyCount();
        extras.hidden = repeat || mode === "intro";
        extras.textContent = mode === "followup" ? "Include a coaching session" : "Book extras only";
        byId("tweed-price").textContent = "A$" + total(repeat ? weeklyCount() : count()) + (repeat ? "/week" : "");
        byId("tweed-price-detail").textContent = mode === "intro" ? "Intro offer · 2 × 45 min"
            : mode === "followup" ? "Extra training · A$90 each (45 min)"
            : repeat ? `Your package includes one 65-minute session each week (20-minute accountability check-in then 45 minutes of PT). Shannon also reviews your data in a weekly voice note. Extras A$90 each (45 min). A$${total(weeklyCount()) + 99} initially including A$99 onboarding. Minimum 12 weekly payments (A$${(total(weeklyCount()) * 12 + 99).toLocaleString("en-AU")} total). Then weekly until cancelled with 30 days’ notice.`
            : "One-off coaching A$125 (45 min PT + separate 20 min check-in). Extras A$90 each (45 min).";

        const available = availability?.[offer()];
        paymentEnabled = !repeat && !memberKey && Boolean(available?.checkoutEnabled)
            && (repeat || mode !== "full" || count() === 1 || availability.followup?.checkoutEnabled === true);
        contact.hidden = !paymentEnabled;
        for (const input of contact.querySelectorAll("input")) input.disabled = !paymentEnabled;
        policy.hidden = !repeat;
        submit.textContent = memberKey ? "Book selected times"
            : paymentEnabled ? "Pay A$" + (repeat ? total(weeklyCount()) + 99 : total()) : repeat ? "Choose a style and review my package" : count() === 1 ? "Request this time by email" : "Request these times by email";
        note.textContent = memberKey ? "Paid credits are used first. Future sessions are confirmed when their weekly payment clears."
            : repeat ? paymentEnabled ? "The first payment covers onboarding and week one. Your next payment is seven days later." : "Times are checked against Shannon’s calendar and held during checkout. Wait for calendar invitations after payment. Book later weeks separately."
            : paymentEnabled ? "Your calendar invitations arrive after payment." : "Shannon will confirm your booking by email.";
    }

    async function load() {
        request?.abort();
        const controller = new AbortController();
        request = controller;
        availability = undefined;
        paymentOpen = false;
        paymentNext.hidden = true;
        calendar.hidden = review.hidden = true;
        updateOptions();
        status.textContent = "Loading available times…";
        const get = async key => {
            const response = await fetch("/api/booking?source=tweed_south_pt&offer=" + key, {
                cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
            });
            if (!response.ok) throw Error();
            const data = await response.json();
            if (!data.calendarConnected || !Array.isArray(data.slots)) throw Error();
            const slots = new Map();
            const period=recurring()?window.sessionCalendar.range(true):null;
            for (const { start, end } of data.slots) {
                if(period&&(Date.parse(start)<period.start||Date.parse(end)+900000>period.until))continue;
                if (typeof start === "string" && Number.isFinite(Date.parse(start)) && Date.parse(end) > Date.parse(start)) {
                    slots.set(start, { end: Date.parse(end) });
                }
            }
            return { slots, checkoutEnabled: data.checkoutEnabled };
        };
        try {
            const key = offer();
            const keys = key === "full" ? ["full", "followup"] : [key];
            const main = recurring() ? "weekly" : mode === "member" && membership?.mainMinutes === 60 ? "legacy_main" : key;
            const results = await Promise.all(keys.map(type => get(type === "full" ? main : type)));
            if (controller !== request) return;
            availability = Object.fromEntries(keys.map((type, i) => [type, results[i]]));
            selected = selected.reduce((valid, visit) => sessionsFit([...valid, visit]) ? [...valid, visit] : valid, []);
            status.textContent = cancelled ? "Checkout was cancelled. Unpaid times are released when the hold expires." : "";
            cancelled = false;
            updateOptions();
            render();
            track("booking_available", { checkout_available: paymentEnabled });
        } catch {
            if (controller !== request) return;
            status.textContent = "Live times are unavailable right now. Try again later or contact Shannon.";
            track("booking_unavailable", { reason: "availability_request_failed" });
        }
    }

    function changeMode(next) {
        mode = next;
        selected = [];
        activeDay = undefined;
        page = 0;
        showAll = false;
        error.textContent = "";
        load();
    }

    function removeVisit(start, focus) {
        selected = selected.filter(visit => visit.start !== start);
        error.textContent = selected.length && !sessionsFit(selected) ? "Choose an earlier time for your coaching session or change one of your selections." : "";
        render(focus);
    }

    quantity.addEventListener("change", () => {
        paymentOpen = false;
        selected = selected.slice(0, count());
        updateOptions();
        render();
    });
    fewer.addEventListener("click", () => {
        paymentOpen = false;
        if (!fewerDates) quantity.querySelector('[value="' + (weeklyCount() - 1) + '"]').checked = true;
        fewerDates = !fewerDates;
        updateOptions();
        selected = selected.slice(0, count());
        render();
    });
    weeklyQuantity.addEventListener("change", () => {
        paymentOpen = false;
        if (weeklyCount() === 1) fewerDates = false;
        updateOptions();
        selected = selected.slice(0, count());
        render();
    });
    extras.addEventListener("click", () => changeMode(mode === "followup" ? "full" : "followup"));
    for (const [button, offset] of [[earlier, -1], [later, 1]]) {
        button.addEventListener("click", () => {
            page += offset;
            activeDay = undefined;
            showAll = false;
            render();
            if (button.disabled) dates.querySelector("button")?.focus({ preventScroll: true });
        });
    }
    more.addEventListener("click", () => { showAll = !showAll; render(); });
    sessionType.addEventListener("change", () => { showAll = false; render(); });
    dates.addEventListener("click", event => {
        const day = event.target.closest("button")?.dataset.day;
        if (!day) return;
        activeDay = day;
        showAll = false;
        render('[data-day="' + day + '"]');
    });
    times.addEventListener("click", event => {
        const start = event.target.closest("button")?.dataset.start;
        if (!start) return;
        const focus = '[data-start="' + start + '"]';
        if (selected.some(visit => visit.start === start)) return removeVisit(start, focus);
        if (selected.length === count() && !(recurring()&&count()===1)) return;
        const visits = ordered([...(recurring()&&count()===1?[]:selected), { start, kind: sessionType.value }]);
        if (!sessionsFit(visits)) return;
        selected = visits;
        error.textContent = "";
        track("booking_slot_selected", { visit: selected.length });
        render(focus);
    });
    selection.addEventListener("click", event => {
        const start = event.target.closest("button")?.dataset.remove;
        if (!start) return;
        const next = selected.find(visit => visit.start !== start);
        removeVisit(start, next ? '[data-remove="' + next.start + '"]' : '[data-day="' + activeDay + '"]');
    });

    paymentNext.addEventListener("click", () => {
        if (!paymentEnabled || sending || selected.length !== count() || !sessionsFit(selected)) return;
        paymentOpen = true;
        renderSelected();
        review.scrollIntoView({ block: "nearest" });
        contact.querySelector("input").focus({ preventScroll: true });
    });

    function bookableControls() {
        return [...form.querySelectorAll(":is(button,input,select):not(:disabled)")];
    }

    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (sending || form.hidden || review.hidden || !form.reportValidity()) return;
        const starts = selected.map(visit => visit.start);
        if (memberKey) return reserveMemberVisits(selected);
        if (recurring()) { weeklyLink(); location.assign(byId('weekly-sign').href); return; }
        if (!paymentEnabled) {
            const mail = new URL(alternative.href);
            const visit = starts.length === 1 ? "this time" : "these times";
            const requested = recurring() ? weeklyCount() + " weekly PT session(s) at A$" + total(weeklyCount()) + "/week plus A$99 onboarding (12 weekly payments minimum)" : count() + " " + (mode === "intro" ? "intro" : mode === "followup" ? "extra" : "in-person") + " PT session(s) (A$" + total() + " total)";
            mail.searchParams.set("body", "Hi Shannon, could I book " + requested + " for " + visit + " (NSW)?\n\n" + starts.map(display).join("\n"));
            track("cta_click", { cta: "tweed_request_session_email" });
            window.location.assign(mail.href);
            return;
        }

        sending = true;
        const locked = bookableControls();
        const data = new FormData(form);
        for (const control of locked) control.disabled = true;
        error.textContent = "";
        track("booking_started");
        try {
            const response = await fetch(checkoutUrl, {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name: data.get("name"), email: data.get("email"), website: data.get("website"), starts, offer: offer(), frequency: recurring() ? "weekly" : "once", weeklyCount: recurring() ? weeklyCount() : undefined, termsVersion: recurring() ? "tweed_12w_99_v2" : undefined, ref: referral })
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

    function showStep(next) {
        const training = ["sessions", "recurring", "intro", "member", "receipt"].includes(next);
        const faceToFace = next === "face-to-face";
        startMenu.hidden = training || next === "call" || faceToFace;
        byId("face-to-face").hidden = !faceToFace;
        const back = byId("booking-change");
        back.hidden = !startMenu.hidden;
        const fromFaceToFace = next === "sessions" || next === "recurring";
        back.href = fromFaceToFace ? "#face-to-face" : "#booking";
        back.textContent = fromFaceToFace ? "Back to face-to-face options" : "Back to booking options";
        byId("call").hidden = next !== "call";
        sessions.hidden = !training;
        if (training) {
            byId("tweed-panel-title").textContent = {
                sessions: "Book a one-off session", recurring: "Book recurring sessions", intro: "New client coaching special",
                member: "Manage your sessions", receipt: "Your booking"
            }[next];
        }
    }

    // Use one package selector and one agreement calendar for both weekly entry points.
    const practice = new URLSearchParams(location.search).has('practice');
    if (practice) {
        for (const link of document.querySelectorAll('.booking-start a[href^="/coaching#"]')) {
            link.search = '?practice=1';
        }
    }
    function openChoice(focus = false) {
        const section = location.hash.slice(1);
        if (section === "recurring") {
            const target = new URL('/coaching#face-to-face', location.origin);
            const params = new URLSearchParams(location.search);
            for (const key of ['local_extras','times','practice']) {
                if (params.has(key)) target.searchParams.set(key, params.get(key));
            }
            location.replace(target.href);
            return;
        }
        const next = ["face-to-face", "call", "sessions", "recurring", "intro"].includes(section) ? section : "";
        if (route === next) return;
        route = next;
        showStep(next);
        if (["sessions", "recurring", "intro"].includes(next)) {
            form.hidden = false;
            fewerDates = false;
            quantity.querySelector('[value="1"]').checked = true;
            weeklyQuantity.value = "1";
            changeMode(next === "intro" ? "intro" : "full");
        }
        if (focus) {
            const headingId = { "face-to-face": "face-to-face-title", call: "call-panel-title", "": "booking-start-title" }[next] || "tweed-panel-title";
            const heading = byId(headingId);
            heading.tabIndex = -1;
            heading.focus({ preventScroll: true });
            byId("booking").scrollIntoView({ block: "start" });
        }
    }

    async function loadMember() {
        const response = await fetch(memberUrl, { headers: memberHeaders, cache: "no-store" });
        if (!response.ok) throw Error();
        membership = await response.json();
        sessionType.options[0].textContent = membership.mainMinutes === 45
            ? "45 min PT + separate 20 min check-in" : "60 min PT + separate 15 min check-in";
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

    async function reserveMemberVisits(visits) {
        sending = true;
        const locked = bookableControls();
        for (const control of locked) control.disabled = true;
        error.textContent = "";
        try {
            const response = await fetch(memberUrl, {
                method: "POST", headers: { ...memberHeaders, "Content-Type": "application/json" },
                body: JSON.stringify({ visits })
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
            selected = [];
            review.hidden = true;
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
        showStep("member");
        mode = "member";
        form.hidden = false;
        updateOptions();
        status.textContent = "Loading your weekly coaching…";
        loadMember().then(load).catch(() => {
            status.textContent = "This booking link is unavailable. Email Shannon for help.";
        });
        window.addEventListener("hashchange", () => location.reload());
        return;
    }

    const receipt = new URLSearchParams(location.hash.slice(1)).get("receipt");
    if (receipt) {
        showStep("receipt");
        checkReceipt(receipt);
    } else {
        if (!location.hash && location.pathname === "/tweed-south") history.replaceState(null, "", "#sessions");
        if (location.hash === "#cancelled") {
            cancelled = true;
            const requested = new URLSearchParams(location.search).get("booking");
            history.replaceState(null, "", requested === "intro" || requested === "recurring" ? "#" + requested : "#sessions");
        }
        openChoice();
    }
    window.addEventListener("hashchange", () => openChoice(true));
})();
