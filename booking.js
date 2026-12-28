(function () {
    'use strict';

    // Retired marketing links must not offer or book new home-visit PT.
    if (new URLSearchParams(window.location.search).get('source') === 'home_pt') {
        window.location.replace('/coaching');
        return;
    }
    const endpoint = '/api/booking';
    const bookingWindowDays = 5;
    const localTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const state = { dates: [], selectedDateIndex: 0, selectedSlot: null, settings: null };

    const byId = (id) => document.getElementById(id);
    const loading = byId('booking-loading');
    const unavailable = byId('booking-unavailable');
    const flow = byId('booking-flow');
    const dateList = byId('booking-date-list');
    const slots = byId('booking-slots');
    const calendarMonth = byId('booking-calendar-month');
    const calendarEarlier = byId('booking-calendar-earlier');
    const calendarLater = byId('booking-calendar-later');
    const calendarProgress = byId('booking-calendar-progress');
    const calendarTimeLabel = byId('booking-calendar-time-label');
    const calendarMore = byId('booking-calendar-more');
    const datesPerPage = 5;
    const previewTimes = 9;
    const weekdayFormat = new Intl.DateTimeFormat('en-AU', { weekday: 'short' });
    const dayFormat = new Intl.DateTimeFormat('en-AU', { day: 'numeric' });
    const monthFormat = new Intl.DateTimeFormat('en-AU', { month: 'long', year: 'numeric' });
    let calendarPage = 0;
    let showAllTimes = false;
    if (calendarMonth) state.selectedDateIndex = -1;
    const form = byId('booking-form');
    const outsideForm = byId('booking-outside-form');
    const selectedSlot = byId('booking-selected-slot');
    const error = byId('booking-error');
    const outsideError = byId('booking-outside-error');
    const success = byId('booking-success');
    const duration = byId('booking-duration');
    const outsideToggle = byId('booking-outside-toggle');
    const outsidePanel = byId('booking-outside-panel');
    const urlParams = new URLSearchParams(window.location.search);
    const bookingSource = urlParams.get('source') || '';
    const isPtCheckin = bookingSource === 'pt_accountability'||bookingSource==='signed_checkin';
    const learnCall=bookingSource==='learn_call';
    const combinedFirst=['member_zoom_first','member_local_first'].includes(bookingSource);
    const localPt = bookingSource === 'member_local_pt'||bookingSource==='member_local_first';
    const memberPt = combinedFirst || localPt || bookingSource === 'member_zoom_pt'||learnCall||bookingSource==='signed_checkin';
    const isClientCoaching = memberPt || bookingSource === 'client_coaching' || isPtCheckin;
    if (isClientCoaching) {
        document.body.classList.add('client-coaching-booking');
        document.title = 'Book Your Coaching Session | Balance';
        byId('booking-intro-kicker').textContent = 'Your Balance coaching';
        byId('booking-intro-title').textContent = 'Book your next coaching session.';
        byId('booking-intro-copy').textContent = 'Choose a 45-minute video session with Shannon from the next two weeks of available weekdays. We will review your course, practise movement and plan your next steps together.';
        byId('booking-card-title').textContent = 'Choose your session time.';
        for (const targetForm of [form, outsideForm]) {
            const callType = targetForm?.querySelector('[name="callType"]');
            const goal = targetForm?.querySelector('[name="goal"]');
            if (callType) callType.value = 'video';
            if (goal) goal.placeholder = 'Anything you would like to work through in our coaching session.';
        }
        const submitLabel = form?.querySelector('.booking-submit span:first-child');
        if (submitLabel) submitLabel.textContent = 'Confirm my coaching session';
        const fallback = byId('booking-unavailable-action');
        byId('booking-unavailable-title').textContent = 'Arrange your next coaching session.';
        byId('booking-unavailable-copy').textContent = 'No bookable times are showing right now. Send Shannon your preferred days and times in Balance so we can arrange your session.';
        fallback.textContent = 'Message Shannon in Balance';
        fallback.href = '/dashboard.html?action=open_dm&sender_id=00a6605e-8edb-4917-85ba-24a23f179059';
    }
    // Keep old Zoom enquiry links and their requested frequency on the shared free calendar.
    if (bookingSource === 'zoom_pt' && !byId('booking-start')) {
        window.location.replace('/book-now?' + urlParams.toString() + '#call');
        return;
    }
    if (memberPt) {
        if(byId('weekly-packages'))byId('weekly-packages').hidden=true;
        byId('booking-intro-title').textContent = localPt ? 'Snap Fitness Tweed South' : 'Zoom PT';
        byId('booking-intro-copy').textContent = combinedFirst?'Book your first weekly appointment. We start with a 20-minute accountability check-in, then 45 minutes of PT. Choose a time before any extra sessions in that Sydney week.':'Book each 45-minute session separately within your paid period using your Balance account email. Give 24 hours’ notice for a replacement in the same Monday–Sunday week (Sydney time). Late cancellations and no-shows forfeit that session. Message Shannon for changes or exceptions.';
    }
    if(learnCall){
        byId('booking-intro-title').textContent='Book a Balance Learn call';
        byId('booking-intro-copy').textContent='Choose your dedicated 60-minute coaching call during your Learn upgrade.';
    }
    if (isPtCheckin) {
        document.title = 'Weekly PT check-in | Balance';
        byId('booking-intro-kicker').textContent = 'Face-to-face and Zoom PT';
        byId('booking-intro-title').textContent = 'Book your weekly check-in.';
        byId('booking-intro-copy').textContent = 'Choose a separate 20-minute time to review your week with Shannon. This check-in is included in your PT package and is separate from your 45-minute training session.';
        byId('booking-card-title').textContent = 'Choose your check-in time.';
        const label = form?.querySelector('.booking-submit span:first-child');
        if (label) label.textContent = 'Book my check-in';
        show(document.querySelector('.booking-outside-hours'), false);
    }
    const isPlantBasedChallenge = bookingSource === 'plant_based_challenge';
    function trackChallengeBooking(event, details = {}) {
        if (!isPlantBasedChallenge && bookingSource) return;
        const send = () => window.trackBalanceEvent?.(event, { source: isPlantBasedChallenge ? 'plant_based_challenge' : 'public_booking_page', offer: selectedOfferKey || null, ...details });
        if (window.trackBalanceEvent) send();
        else if (document.readyState !== 'complete') document.addEventListener('DOMContentLoaded', send, { once: true });
    }
    if (isPlantBasedChallenge) {
        document.documentElement.setAttribute('data-bio-theme', 'light');
        document.body.classList.add('challenge-booking');
        document.body.dataset.landingVariant = 'coaching_ten_week_20261021';
        document.title = 'Book Your 60-Minute Call | Balance';
        byId('booking-call-type-choice').hidden = false;
        byId('booking-intro-kicker').textContent = 'Balance · Ten-week starting packages';
        byId('booking-intro-title').textContent = 'Book a 60-minute call with Shannon.';
        byId('booking-intro-copy').textContent = 'Choose a phone or video call. In your 60-minute consultation, we will talk through your goals, your routine and the support that fits you. Shannon will explain the options and pricing before you choose a package.';
        byId('booking-card-title').textContent = 'Choose your call time.';
        const submitLabel = form?.querySelector('.booking-submit span:first-child');
        if (submitLabel) submitLabel.textContent = 'Confirm my 60-minute call';
        const menuBooking = document.querySelector('.balance-menu-drawer a[aria-current="page"]');
        if (menuBooking) { menuBooking.href = '/book?' + urlParams.toString(); menuBooking.textContent = 'Book a Consultation'; }
        byId('booking-unavailable-title').textContent = 'Arrange your consultation with Shannon.';
        byId('booking-unavailable-copy').textContent = 'Online times are unavailable right now. Email Shannon your goal, timezone and a few times that suit, and he can arrange a consultation with you.';
        const fallback = byId('booking-unavailable-action');
        fallback.textContent = 'Email about my consultation';
        fallback.href = 'mailto:shannon@balanceneurosciencefitness.com?subject=' + encodeURIComponent('Balance coaching consultation') + '&body=' + encodeURIComponent('Hi Shannon, I am interested in the ten-week Balance starting packages.\n\nMy goal:\n\nMy timezone:\n\nTimes that suit:');
        fallback.dataset.track = 'cta_click';
        fallback.dataset.cta = 'challenge_consultation_email';
        byId('booking-success-primary').href = '/plant-based-challenge';
        byId('booking-success-primary').textContent = 'Back to the challenge';
    }
    const currentOfferNames = {
        'learn': 'Balance Learn', 'zoom': 'Zoom coaching', 'online': 'Online coaching',
        'face-to-face': 'Face-to-face coaching', 'zoom-pt': 'Zoom Personal Training',
        'programming-nutrition': 'Programming & Nutrition',
        'ongoing-programming': 'Ongoing Programming & Nutrition', 'ongoing-zoom': 'Ongoing coaching with Zoom PT'
    };
    const selectedOfferKey = Object.hasOwn(currentOfferNames, urlParams.get('offer')) ? urlParams.get('offer') : null;
    const selectedOffer = currentOfferNames[selectedOfferKey];
    if (!bookingSource) {
        byId('booking-unavailable-title').textContent = byId('booking-start') ? 'Arrange a free consultation with Shannon.' : 'Arrange a call with Shannon.';
        byId('booking-unavailable-copy').textContent = 'Email Shannon your timezone and a few times that suit.';
        const fallback = byId('booking-unavailable-action');
        fallback.textContent = 'Email Shannon';
        fallback.addEventListener('click', () => trackChallengeBooking('cta_click', { cta: 'booking_email_fallback' }));
        fallback.href = 'mailto:shannon@balanceneurosciencefitness.com?subject=' + encodeURIComponent('Call with Shannon' + (selectedOffer ? ': ' + selectedOffer : ''))
            + '&body=' + encodeURIComponent('Hi Shannon, I would like to arrange a call.\n\nMy timezone:\n\nTimes that suit:');
    }
    if (selectedOffer) {
        byId('booking-intro-kicker').textContent = selectedOffer;
        for (const targetForm of [form, outsideForm]) {
            const goal = targetForm?.querySelector('[name="goal"]');
            if (goal && !goal.value) goal.value = 'Interested in ' + selectedOffer + '. ';
        }
    }
    const requestedPtSessions = ['1', '3', '5'].includes(urlParams.get('pt_sessions'))
        ? urlParams.get('pt_sessions')
        : null;
    const isFirstPtSession = bookingSource === 'first_pt_session';
    const isZoomPtEnquiry = bookingSource === 'zoom_pt';
    const ptAddon = ['zoom_pt_1_upgrade', 'extra_zoom_pt'].includes(urlParams.get('addon'))
        ? urlParams.get('addon')
        : null;
    const isWeeklyCheckinPt = bookingSource === 'weekly_checkin_pt' && Boolean(ptAddon);
    const isAnyZoomPt = isZoomPtEnquiry || isWeeklyCheckinPt || isFirstPtSession;
    const isFirstCoachingCall = urlParams.get('first_call') === '1'
        && bookingSource === 'coaching_calls_purchase';

    if (isFirstPtSession) {
        document.title = 'Book Your First PT Session | Balance';
        byId('booking-intro-kicker').textContent = '1:1 personal training';
        byId('booking-intro-title').textContent = 'Book your first PT session.';
        byId('booking-intro-copy').textContent = 'Choose a 45-minute online training session with Shannon. Tell us about your goals, equipment and any injuries or limitations. Booking only reserves a time. New weekly coaching is A$125/week plus A$99 onboarding (A$224 initially, 12 weekly payments minimum, A$1,599 total).';
        byId('booking-card-title').textContent = 'Choose your first session.';
        const label = form?.querySelector('.booking-submit span:first-child');
        if (label) label.textContent = 'Book my first PT session';
        show(document.querySelector('.booking-outside-hours'), false);
    }
    if (isZoomPtEnquiry) {
        document.title = 'Book a free consultation | Balance';
        byId('booking-intro-kicker').textContent = requestedPtSessions
            ? `${requestedPtSessions} live session${requestedPtSessions === '1' ? '' : 's'} each week`
            : '1:1 Zoom PT options';
        byId('booking-intro-title').textContent = 'Book a free consultation';
        byId('booking-intro-copy').textContent = 'Book a free consultation to discuss your goals and training times. New Zoom PT starts each week with one 65-minute appointment (20-minute accountability check-in then 45 minutes of PT). Shannon also reviews your data in a weekly voice note. A$125/week plus A$99 onboarding. A$224 initially, 12 weekly payments minimum (A$1,599 total). Extra sessions are A$90 each.';
        byId('booking-card-title').textContent = 'Pick your time';
    }

    if (isWeeklyCheckinPt) {
        const isUpgrade = ptAddon === 'zoom_pt_1_upgrade';
        document.title = 'Choose Your Weekly Zoom PT Time | Balance';
        byId('booking-intro-kicker').textContent = isUpgrade ? 'Zoom PT 1 · $125/week total' : 'Extra Zoom PT · $90/week';
        byId('booking-intro-title').innerHTML = 'Choose your weekly<br><span>Zoom PT time.</span>';
        byId('booking-intro-copy').textContent = isUpgrade
            ? 'Choose your weekly 45-minute Zoom PT session. Your separate 20-minute accountability check-in is included. Changing your existing coaching plan starts a 12-payment minimum (A$1,500 at A$125/week). No repeat onboarding fee.'
            : 'Choose an extra 45-minute Zoom PT session each week. This adds A$90 per week until cancelled. Your current plan stays separate.';
        byId('booking-card-title').textContent = 'Choose your recurring time.';
        const submitLabel = form?.querySelector('.booking-submit span:first-child');
        if (submitLabel) submitLabel.textContent = 'Choose this time and continue to payment';
        show(document.querySelector('.booking-outside-hours'), false);
    }

    if (isFirstCoachingCall) {
        document.title = 'Book Your First Coaching Call | Balance';
        byId('booking-intro-kicker').textContent = 'Coaching + Calls';
        byId('booking-intro-title').innerHTML = 'Book your first call<br><span>with Shannon.</span>';
        byId('booking-intro-copy').textContent = 'Choose a time for your first coaching call. We will use it to get clear on your goal, your plan, and the support you need.';
        byId('booking-card-title').textContent = 'Choose your first call.';
        const successPrimary = byId('booking-success-primary');
        successPrimary.textContent = 'Create my Balance account';
        successPrimary.href = 'login.html?action=signup&source=coaching_calls_booking';
        successPrimary.classList.remove('secondary');
        successPrimary.classList.add('primary');
        show(byId('booking-success-existing'), true);
    }

    function show(el, visible) {
        if (el) el.hidden = !visible;
    }

    function friendlyTimeZone() {
        return localTimeZone.replace(/_/g, ' ');
    }

    function formatParts(value, options) {
        return new Intl.DateTimeFormat(undefined, { timeZone: localTimeZone, ...options }).format(new Date(value));
    }

    function localDateKey(value) {
        const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone: localTimeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        }).formatToParts(new Date(value));
        const get = (type) => parts.find((part) => part.type === type)?.value || '';
        return `${get('year')}-${get('month')}-${get('day')}`;
    }

    function dateLabel(value) {
        return formatParts(value, { weekday: 'short', day: 'numeric', month: 'short' });
    }

    function timeLabel(value) {
        return formatParts(value, { hour: 'numeric', minute: '2-digit', hour12: true });
    }

    function dateTimeLabel(value) {
        return formatParts(value, { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true });
    }

    function selectedDate() {
        return state.dates[state.selectedDateIndex] || null;
    }

    function clearError(target = error) {
        if (!target) return;
        target.hidden = true;
        target.textContent = '';
    }

    function showError(message, target = error) {
        if (!target) return;
        target.hidden = false;
        target.textContent = message;
    }

    function currentCallType(targetForm) {
        const value = String(targetForm?.querySelector('[name="callType"]')?.value || 'video').toLowerCase();
        return ['phone', 'video', 'whatsapp'].includes(value) ? value : 'video';
    }

    function updateCallTypeFields(targetForm, phoneLabelId, noteId) {
        const callType = currentCallType(targetForm);
        const phoneInput = targetForm?.querySelector('[name="phone"]');
        const phoneLabel = byId(phoneLabelId);
        const callTypeNote = byId(noteId);
        if (phoneInput) phoneInput.required = true;
        const formNote = targetForm?.querySelector('.booking-form-note');
        if (formNote) formNote.textContent = callType === 'phone' ? 'Shannon will call the mobile number you enter at your booked time.' : 'Your calendar invitation will include your Google Meet link.';
        if (phoneLabel) {
            phoneLabel.innerHTML = 'Mobile number <em>so Shannon can contact you if needed</em>';
        }
        if (callTypeNote) {
            callTypeNote.textContent = callType === 'video'
                ? 'Your Google Meet link will be included in your calendar invitation.'
                : callType === 'whatsapp'
                    ? 'Shannon will give you a WhatsApp call on this number. We will also text your confirmation and reminder.'
                    : 'Shannon will call you on this number. We will also text your confirmation and reminder.';
        }
    }

    function prepareZoomPtForm(targetForm) {
        if (!isAnyZoomPt || !targetForm) return;
        const callType = targetForm.querySelector('[name="callType"]');
        const goal = targetForm.querySelector('[name="goal"]');
        if (callType) callType.value = 'video';
        if (goal) {
            goal.placeholder = (isWeeklyCheckinPt || isFirstPtSession)
                ? 'Add any injuries, limitations, or notes Shannon should know before your live session.'
                : requestedPtSessions
                ? `I am interested in Zoom PT ${requestedPtSessions}. Add your main goal, current injuries or limitations, and the days or times that usually work.`
                : 'I am interested in 1:1 Zoom PT. Add your main goal, current injuries or limitations, and the days or times that usually work.';
        }
    }

    function prepareZoomPtFallback() {
        if (!isAnyZoomPt) return;
        const packageName = isWeeklyCheckinPt
            ? (ptAddon === 'zoom_pt_1_upgrade' ? 'Zoom PT 1' : 'an extra Zoom PT session')
            : requestedPtSessions ? `Zoom PT ${requestedPtSessions}` : '1:1 Zoom PT';
        const title = byId('booking-unavailable-title');
        const copy = byId('booking-unavailable-copy');
        const action = byId('booking-unavailable-action');
        const subject = encodeURIComponent(`${packageName} availability`);
        const body = encodeURIComponent(`Hey Shannon, I am interested in ${packageName}.\n\nMy main goal:\n\nCurrent injuries or limitations:\n\nDays and times that usually work:`);
        if (title) title.textContent = isWeeklyCheckinPt ? 'No payment taken.' : 'Send me your preferred times.';
        if (copy) copy.textContent = isWeeklyCheckinPt
            ? 'The live calendar is unavailable right now, so your plan has not changed. Message Shannon and he will open a time for you.'
            : 'The live calendar is unavailable right now. Email your goal, injury notes and preferred weekly times, and I will check the schedule personally.';
        if (action) {
            action.textContent = isWeeklyCheckinPt ? 'Message Shannon' : 'Email my availability';
            action.href = `mailto:shannon@plantbased-balance.org?subject=${subject}&body=${body}`;
        }
    }

    function groupSlotsInLocalTime(serverDates) {
        const grouped = new Map();
        (serverDates || []).flatMap((date) => Array.isArray(date.slots) ? date.slots : [])
            .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
            .forEach((slot) => {
                const key = localDateKey(slot.start);
                if (!grouped.has(key)) grouped.set(key, { key, label: dateLabel(slot.start), slots: [] });
                grouped.get(key).slots.push({ ...slot, label: timeLabel(slot.start) });
            });
        return Array.from(grouped.values());
    }

    function renderTimeZone() {
        const display = friendlyTimeZone();
        const label = byId('booking-timezone-label');
        const note = byId('booking-timezone-note');
        if (label) label.textContent = `Your time: ${display}`;
        if (note) note.textContent = calendarMonth ? display : `Times are shown in your timezone: ${display}`;
    }

    function renderDates() {
        if (!dateList) return;
        const pageStart = calendarMonth ? calendarPage * datesPerPage : 0;
        const visible = calendarMonth ? state.dates.slice(pageStart, pageStart + datesPerPage) : state.dates;
        if (calendarMonth) {
            const first = visible[0]?.slots[0]?.start;
            const last = visible.at(-1)?.slots[0]?.start;
            const from = first ? monthFormat.format(new Date(first)) : '';
            const to = last ? monthFormat.format(new Date(last)) : '';
            calendarMonth.textContent = from === to ? from : from + ' – ' + to;
            calendarEarlier.disabled = calendarPage === 0;
            calendarLater.disabled = pageStart + datesPerPage >= state.dates.length;
        }
        dateList.innerHTML = visible.map((date, index) => {
            const dateIndex = pageStart + index;
            const active = dateIndex === state.selectedDateIndex;
            const timePicked = active && Boolean(state.selectedSlot);
            const localStart = new Date(date.slots[0].start);
            const label = calendarMonth
                ? escapeHtml(weekdayFormat.format(localStart)) + '<strong>' + escapeHtml(dayFormat.format(localStart)) + '</strong>'
                : escapeHtml(date.label);
            return `<button class="booking-date-button${active ? ' active' : ''}${timePicked ? ' has-session' : ''}" type="button" data-date-index="${dateIndex}" aria-pressed="${active}" aria-label="${escapeHtml(date.label)}${timePicked ? ', time selected' : ''}">${label}</button>`;
        }).join('');
    }

    function renderSlots(reset = true) {
        const date = selectedDate();
        if (reset) {
            state.selectedSlot = null;
            showAllTimes = false;
            show(form, false);
            clearError();
        }
        if (!slots) return;
        if (calendarTimeLabel) {
            calendarTimeLabel.textContent = date ? date.label : 'Choose a date to see available times.';
            calendarProgress.textContent = state.selectedSlot ? '1 of 1 selected' : '0 of 1 selected';
            calendarMore.hidden = !date || date.slots.length <= previewTimes;
            calendarMore.textContent = showAllTimes ? 'Show fewer times' : 'Show all times';
            calendarMore.setAttribute('aria-expanded', String(showAllTimes));
        }
        if (!date) {
            slots.innerHTML = '';
            return;
        }
        slots.innerHTML = date.slots.map((slot, index) => {
            const active = state.selectedSlot === slot;
            if (calendarMore && !showAllTimes && index >= previewTimes && !active) return '';
            return `<button class="booking-slot${active ? ' active' : ''}" type="button" data-slot-index="${index}" aria-pressed="${active}">${escapeHtml(slot.label)}</button>`;
        }).join('');
    }

    function selectSlot(index) {
        const date = selectedDate();
        const slot = date && date.slots[index];
        if (!slot) return;
        state.selectedSlot = slot;
        trackChallengeBooking('booking_slot_selected');
        slots.querySelectorAll('.booking-slot').forEach(button => {
            const active = Number(button.dataset.slotIndex) === index;
            button.classList.toggle('active', active);
            button.setAttribute('aria-pressed', String(active));
        });
        if (calendarMonth) {
            calendarProgress.textContent = '1 of 1 selected';
            renderDates();
        }
        selectedSlot.textContent = `${dateTimeLabel(slot.start)} (${friendlyTimeZone()})`;
        show(form, true);
        clearError();
        form.querySelector('input[name="name"]')?.focus();
    }

    function escapeHtml(value) {
        return String(value || '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[character]));
    }

    function setOutsideDateMinimum() {
        const input = outsideForm?.querySelector('[name="outsideDate"]');
        if (!input) return;
        const formatDateInput = (value) => [value.getFullYear(), String(value.getMonth() + 1).padStart(2, '0'), String(value.getDate()).padStart(2, '0')].join('-');
        const now = new Date();
        const maxDate = new Date(now);
        maxDate.setDate(maxDate.getDate() + bookingWindowDays - 1);
        input.min = formatDateInput(now);
        input.max = formatDateInput(maxDate);
    }

    function setOutsidePanel(open) {
        show(outsidePanel, open);
        if (outsideToggle) outsideToggle.setAttribute('aria-expanded', String(open));
        if (open) {
            clearError(outsideError);
            outsideForm?.querySelector('[name="outsideDate"]')?.focus();
        }
    }

    async function loadAvailability() {
        try {
            const response = await fetch(isClientCoaching ? `${endpoint}?source=${bookingSource}` : (isWeeklyCheckinPt || isFirstPtSession) ? `${endpoint}?source=${isFirstPtSession ? 'first_pt_session' : 'weekly_checkin_pt'}` : endpoint, { headers: { Accept: 'application/json' } });
            const data = await response.json();
            state.settings = data;
            state.dates = groupSlotsInLocalTime(Array.isArray(data.dates) ? data.dates : []);
            const earliestDate = urlParams.get('from') || '';
            if (isClientCoaching && /^\d{4}-\d{2}-\d{2}$/.test(earliestDate)) state.dates = state.dates.filter(date => date.key >= earliestDate);
            show(loading, false);
            duration.textContent = isPlantBasedChallenge
                ? `${data.durationMinutes || 60}-minute phone or video call`
                : data.durationMinutes ? `${data.durationMinutes} min ${(isFirstPtSession || isWeeklyCheckinPt || isClientCoaching) ? 'session' : 'call'}` : 'Call times';
            renderTimeZone();
            if (!data.ok || !data.bookingEnabled || !state.dates.length) {
                trackChallengeBooking('booking_unavailable', { reason: data.calendarReconnectRequired ? 'calendar_reconnect_required' : 'no_available_times' });
                show(unavailable, true);
                return;
            }
            show(flow, true);
            trackChallengeBooking('booking_available');
            const preferred=memberPt&&Date.parse(urlParams.get('preferred'));
            const day=preferred?state.dates.findIndex(d=>d.slots.some(s=>Date.parse(s.start)===preferred)):-1;
            if(day>=0)state.selectedDateIndex=day;
            renderDates();
            renderSlots();
            if(day>=0)selectSlot(state.dates[day].slots.findIndex(s=>Date.parse(s.start)===preferred));
            else if(preferred)byId('booking-intro-copy').textContent='Your preferred time is no longer available. Choose another session in your paid week.';

        } catch (_) {
            trackChallengeBooking('booking_unavailable', { reason: 'availability_request_failed' });
            show(loading, false);
            duration.textContent = 'Call times';
            show(unavailable, true);
        }
    }

    function validateDetails(targetForm, targetError) {
        const data = new FormData(targetForm);
        const name = String(data.get('name') || '').trim();
        const email = String(data.get('email') || '').trim();
        const callType = currentCallType(targetForm);
        const phone = String(data.get('phone') || '').trim();
        if (!name || !email) {
            showError('Add your name and email to confirm this call.', targetError);
            return null;
        }
        if (phone.replace(/\D/g, '').length < 6) {
            showError('Add a mobile number so Shannon can contact you if needed.', targetError);
            return null;
        }
        return { data, name, email, callType, phone };
    }

    async function submitBooking(targetForm, startsAt, bookingMode, targetError) {
        clearError(targetError);
        const details = validateDetails(targetForm, targetError);
        if (!details) return;

        const button = targetForm.querySelector('button[type="submit"]');
        button.disabled = true;
        button.classList.add('loading');
        trackChallengeBooking('booking_started');
        try {
            const response = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json',
                    ...(memberPt ? {Authorization:'Bearer '+((await window.supabaseClient.auth.getSession()).data.session?.access_token || '')} : {}) },
                body: JSON.stringify({
                    startsAt,
                    name: details.name,
                    email: details.email,
                    phone: details.phone,
                    callType: details.callType,
                    goal: String(details.data.get('goal') || '').trim(),
                    company: String(details.data.get('company') || '').trim(),
                    visitorTimeZone: localTimeZone,
                    bookingMode,
                    metaRef: urlParams.get('meta_ref') || '',
                    source: isClientCoaching ? bookingSource : isPlantBasedChallenge ? 'plant_based_challenge' : isFirstPtSession ? 'first_pt_session' : isWeeklyCheckinPt ? 'weekly_checkin_pt' : isZoomPtEnquiry ? 'zoom_pt' : 'public_booking_page',
                    ...((isPlantBasedChallenge || !bookingSource) ? { attribution: window.getAttributionData?.() || {} } : {}),
                    ptSessionsPerWeek: isZoomPtEnquiry && requestedPtSessions ? Number(requestedPtSessions) : null,
                    addonType: isWeeklyCheckinPt ? ptAddon : null,
                }),
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok || !result.ok) {
                if (memberPt && [401,403,409].includes(response.status)) {
                    showError(result.error==='first_session_required'?'Book your 65-minute session first. Extras must be later in the same Sydney week.':result.error==='pt_week_full'?'This weekly allowance has already been used or booked. Contact Shannon about replacements.':'Sign in with your membership email and choose an available time within your paid period.',targetError);
                    return;
                }
                if (result.error === 'slot_no_longer_available') {
                    trackChallengeBooking('booking_error', { reason: 'slot_no_longer_available' });
                    showError('That time is no longer free. Try another time and we will check it again.', targetError);
                    await loadAvailability();
                    return;
                }
                throw new Error(result.error || 'booking_failed');
            }
            if (isWeeklyCheckinPt) {
                const next = new URL('/dashboard.html', window.location.origin);
                next.searchParams.set('pt_addon_checkout', ptAddon);
                next.searchParams.set('booking_id', result.booking.id);
                window.location.assign(next.toString());
                return;
            }
            show(flow, false);
            show(success, true);
            trackChallengeBooking('booking_confirmed');
            if (isFirstCoachingCall) byId('booking-success-title').textContent = 'First call booked.';
            byId('booking-success-time').textContent = `${dateTimeLabel(result.booking.startsAt)} (${friendlyTimeZone()})`;
            const bookingCallType = result.booking?.callType || details.callType;
            const meetingUrl = result.booking?.meetingUrl || '';
            const smsNote = result.smsConfirmationSent ? ' A text confirmation is on its way too.' : '';
            if (isPtCheckin) {
                byId('booking-success-title').textContent = 'Weekly check-in booked.';
                byId('booking-success-copy').textContent = 'Your 20-minute accountability check-in is confirmed. Your training session stays separate.';
            } else if(learnCall){byId('booking-success-title').textContent='60-minute Learn call booked.';byId('booking-success-copy').textContent='Check your calendar invitation for the video link.';
            } else if (memberPt) {
                byId('booking-success-title').textContent = combinedFirst?'65-minute check-in and PT booked.':'45-minute PT booked.';
                byId('booking-success-copy').textContent = (localPt ? 'Meet Shannon at Snap Fitness Tweed South.' : 'Check your calendar invite for the video link.') + (result.calendarEventCreated ? '' : ' Calendar invite pending. Contact Shannon in Balance.');
            } else if (isFirstPtSession) {
                byId('booking-success-title').textContent = 'First PT session booked.';
                byId('booking-success-copy').textContent = 'Your 45-minute training session is confirmed. Your Google Meet link is in your calendar invitation. Your membership has not been changed.';
            } else if (isPlantBasedChallenge) {
                byId('booking-success-title').textContent = bookingCallType === 'phone' ? 'Your phone call is booked.' : 'Your video call is booked.';
                byId('booking-success-copy').textContent = bookingCallType === 'phone'
                    ? 'Your 60-minute phone call with Shannon is confirmed. Shannon will call the number you entered at your booked time.'
                    : meetingUrl
                    ? 'Your 60-minute video call with Shannon is confirmed. Your Google Meet link is in your calendar invitation. We will talk through your goals and the right support before you choose a package.'
                    : 'Your 60-minute video call with Shannon is confirmed. Shannon will send the video link shortly. We will talk through your goals and the right support before you choose a package.';
            } else if (isZoomPtEnquiry) {
                byId('booking-success-title').textContent = 'Consultation booked.';
                byId('booking-success-copy').textContent = 'Your free consultation is confirmed. We’ll discuss your goals and training times. Check your calendar invitation for the video link.';
            } else {
                byId('booking-success-copy').textContent = bookingCallType === 'video'
                    ? (meetingUrl
                        ? `Your video call is confirmed. Your Google Meet link is in your calendar invitation.${smsNote}`
                        : `Your video call is confirmed. Shannon will send the video link shortly.${smsNote}`)
                    : bookingCallType === 'whatsapp'
                        ? `Your WhatsApp call is confirmed. Shannon will call the number you entered.${smsNote}`
                        : `Your phone call is confirmed. Shannon will call the number you entered.${smsNote}`;
            }
        } catch (_) {
            trackChallengeBooking('booking_error', { reason: 'confirmation_failed' });
            showError('Could not confirm that call just now. Please try again in a moment.', targetError);
        } finally {
            button.disabled = false;
            button.classList.remove('loading');
        }
    }

    function submitRegularBooking(event) {
        event.preventDefault();
        if (!state.selectedSlot) return showError('Choose a call time first.');
        submitBooking(form, state.selectedSlot.start, 'standard', error);
    }

    function submitOutsideBooking(event) {
        event.preventDefault();
        const data = new FormData(outsideForm);
        const date = String(data.get('outsideDate') || '');
        const time = String(data.get('outsideTime') || '');
        const localDateTime = new Date(`${date}T${time}:00`);
        if (!date || !time || Number.isNaN(localDateTime.getTime())) {
            return showError('Choose the date and start time that works for you.', outsideError);
        }
        submitBooking(outsideForm, localDateTime.toISOString(), 'outside_hours', outsideError);
    }

    dateList?.addEventListener('click', (event) => {
        const button = event.target.closest('[data-date-index]');
        if (!button) return;
        state.selectedDateIndex = Number(button.dataset.dateIndex || 0);
        renderSlots();
        renderDates();
        if (calendarMonth) dateList.querySelector('[data-date-index="' + state.selectedDateIndex + '"]')?.focus({ preventScroll: true });
    });

    for (const [button, offset] of [[calendarEarlier, -1], [calendarLater, 1]]) {
        button?.addEventListener('click', () => {
            calendarPage += offset;
            state.selectedDateIndex = -1;
            renderSlots();
            renderDates();
            if (button.disabled) dateList.querySelector('button')?.focus({ preventScroll: true });
        });
    }
    calendarMore?.addEventListener('click', () => {
        showAllTimes = !showAllTimes;
        renderSlots(false);
    });

    slots?.addEventListener('click', (event) => {
        const button = event.target.closest('[data-slot-index]');
        if (button) selectSlot(Number(button.dataset.slotIndex || 0));
    });

    outsideToggle?.addEventListener('click', () => setOutsidePanel(Boolean(outsidePanel?.hidden)));
    form?.addEventListener('submit', submitRegularBooking);
    outsideForm?.addEventListener('submit', submitOutsideBooking);
    form?.querySelector('[name="callType"]')?.addEventListener('change', () => updateCallTypeFields(form, 'booking-phone-label', 'booking-call-type-note'));
    outsideForm?.querySelector('[name="callType"]')?.addEventListener('change', () => updateCallTypeFields(outsideForm, 'booking-outside-phone-label', 'booking-outside-call-type-note'));
    updateCallTypeFields(form, 'booking-phone-label', 'booking-call-type-note');
    updateCallTypeFields(outsideForm, 'booking-outside-phone-label', 'booking-outside-call-type-note');
    prepareZoomPtForm(form);
    prepareZoomPtForm(outsideForm);
    updateCallTypeFields(form, 'booking-phone-label', 'booking-call-type-note');
    updateCallTypeFields(outsideForm, 'booking-outside-phone-label', 'booking-outside-call-type-note');
    prepareZoomPtFallback();
    setOutsideDateMinimum();
    loadAvailability();
}());
