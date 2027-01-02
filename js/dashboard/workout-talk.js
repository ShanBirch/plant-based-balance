(function () {
    'use strict';

    const words = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
    const tens = 'x x twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
    function number(s) {
        if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s);
        if (words.includes(s)) return words.indexOf(s);
        const [ten, unit, extra] = s.split(' ');
        const n = tens.indexOf(ten);
        if (n >= 2 && !extra && (!unit || words.slice(1, 10).includes(unit)))
            return n * 10 + (unit ? words.indexOf(unit) : 0);
        return NaN;
    }

    function parse(text, last, draft) {
        const s = text.toLowerCase().replace(/([a-z])-([a-z])/g,'$1 $2').replace(/,/g, ' ').replace(/[.!?]$/, '').trim().replace(/\s+/g, ' ');
        if (['confirm','cancel','pause','stop','repeat','skip this set'].includes(s)) return s;
        if (/^(?:let['’]?s |can we |i want to )(?:stop|pause)(?: here| the workout)?$/.test(s)) return 'pause';
        if (/^(?:done|set done|set complete|finished|i['’]?m done|i finished (?:my|the) set|that['’]?s (?:it|done))$/.test(s)) return 'done';
        if (/^(?:what did i (?:do|get) (?:last time|last week)|last time)$/.test(s)) return 'history';
        if (/^(?:what['’]?s (?:the|my) target|what am i aiming for|target)$/.test(s)) return 'goal';
        if (/^how many (?:sets )?(?:are )?left$/.test(s)) return 'left';
        if (/^(?:what['’]?s next|what comes next)$/.test(s)) return 'next';
        if (/^that (?:was|felt) (?:tough|hard|heavy)$/.test(s)) return 'tough';
        const full = s.match(/^(?:(?:set )?done )?(?:got |i got |i did )?(.+?)(?: reps?)? (?:at|@) (.+?)\s*(?:kg|kgs|kilos?|kilograms?)$/);
        const same = s.match(/^same weight (.+?)(?: reps?)?$/);
        const edit = s.match(/^actually (.+?)(?: reps?)?$/);
        if (!full && !same && !edit) return null;
        const reps = number((full || same || edit)[1]);
        const kg = full ? number(full[2]) : same ? last : draft?.kg;
        if (!Number.isInteger(reps) || reps < 1 || reps > 100 || !Number.isFinite(kg) || kg < 0 || kg > 500) return null;
        return { reps, kg };
    }
    function historyFor(summary, index, today = new Date()) {
        const entry = summary?.sets?.find(item => Number(item.set) === index + 1);
        if (!entry || !/^[1-9]\d*$/.test(entry.reps) || !/^\d+(\.\d+)?$/.test(entry.kg) || +entry.kg === 0) return null;
        const date = String(summary.date).slice(0,10);
        const now = Date.UTC(today.getFullYear(),today.getMonth(),today.getDate());
        const days = (now - Date.parse(date + 'T00:00:00Z')) / 86400000;
        const when = days === 7 ? 'Last week' : 'Last time';
        return {kg:+entry.kg, reps:+entry.reps, line:when + ' you got ' + entry.reps + ' reps at ' + entry.kg + ' kilos.'};
    }

    function feedback(result, history) {
        if (history && result.kg === history.kg) {
            const gain = result.reps - history.reps;
            if (gain > 0) return gain === 1 ? 'One more rep than last time!' : gain + ' more reps than last time!';
            if (!gain) return 'Right on your last mark.';
        }
        return 'Nice work.';
    }

    function planFor(card) {
        const goal = (card.dataset.coachReps || card.dataset.prescribedReps || '').trim();
        const weight = card.dataset.coachKg;
        const label = goal && goal !== 'Log each set' ? goal.replace(/(\d)\s*[-–]\s*(\d)/g,'$1 to $2') : '';
        const reps = label && (/^\d+( to \d+)?$/.test(label) ? label + ' reps' : label);
        const load = /^\d+(\.\d+)?$/.test(weight) && +weight > 0 ? weight + ' kilos' : '';
        return [reps,load].filter(Boolean).join(' at ');
    }
    function collect(s, pending, last) {
        const r = s.match(/^(?:i got |got |i did )?([a-z ]+|\d+)(?: reps?)?$/);
        const w = s.match(/^(?:at |with )?(.+?)\s*(?:kg|kgs|kilos?|kilograms?)$/);
        const value = number(s.replace(/^(?:i got |got |i did )/,'').replace(/ reps?$/,''));
        const fields = {...pending};
        if (w || s === 'same weight') {
            const kg = w ? number(w[1]) : last;
            if (kg == null) return {fields, ask:'Which weight did you use, in kilos?'};
            if (!Number.isFinite(kg) || kg < 0 || kg > 500) return null;
            fields.kg = kg;
        } else if (r && Number.isFinite(value)) {
            if (pending?.reps && !/reps?$/.test(s) && !/^(i got|got|i did) /.test(s)) {
                if (value < 0 || value > 500) return null;
                fields.kg = value;
            } else {
                if (!Number.isInteger(value) || value < 1 || value > 100) return null;
                fields.reps = value;
            }
        } else return null;
        if (!fields.reps) return {fields,ask:fields.kg + ' kilos. How many reps did you get?'};
        if (fields.kg == null) return {fields,ask:fields.reps + ' reps. What weight did you use, in kilos?'};
        return {fields};
    }

    function discomfort(text) {
        const s = text.toLowerCase().replace(/[’']/g,'');
        if (/\b(chest pain|chest pressure|chest (?:really )?hurts|cant breathe|cannot breathe|going to faint|about to pass out)\b/.test(s)) return 'urgent';
        if (/\b(no pain|doesnt hurt|didnt hurt|pain free|does not hurt)\b/.test(s) && !/\b(but|except|now|sharp)\b/.test(s)) return null;
        if (!/\b(hurt(?:s|ing)?|pain(?:ful)?|sore|ache[sd]?|aching|pinch(?:ing|ed)?|twinge|injured|tweaked|numb(?:ness)?|dizzy|dizziness|felt (?:a )?pop|feels? (?:off|wrong))\b/.test(s)) return null;
        return s.match(/\b((?:lower |upper )?back|shoulders?|knees?|hips?|wrists?|elbows?|neck|ankles?)\b/)?.[0] || 'pain';
    }

    if (typeof module !== 'undefined') module.exports = { discomfort, number, parse, collect, historyFor, feedback };
    if (typeof document === 'undefined') return;
    let authorized = () => false, home = false;
    const view = document.getElementById('view-active-workout');
    if (!view) return;
    const panel = document.createElement('section');
    panel.id = 'balance-talk';
    panel.innerHTML = `
        <style>
        #balance-talk {background:#fff9eb;color:#312916;border:1px solid #c49b42;border-radius:18px;padding:10px 14px;margin:10px auto;font:15px/1.45 system-ui;max-width:510px}
        #balance-talk .coach-controls {display:grid;grid-template-columns:minmax(0,1fr) 116px;gap:10px;align-items:center;margin-bottom:5px}
        #balance-talk .coach-controls button {touch-action:manipulation}
        #balance-talk [hidden]{display:none!important}
        #balance-talk * {color:inherit;-webkit-text-fill-color:currentColor}
        #balance-talk button {background:transparent;border:1px solid #ac893a;border-radius:24px;padding:10px 14px;font:600 14px system-ui;min-height:44px;cursor:pointer}
        #balance-talk button:first-of-type {background:#362d1d;color:#fff9eb}
        #balance-talk strong {font-size:12px;letter-spacing:.09em;text-transform:uppercase}
        #balance-talk p {margin:8px 0;color:inherit!important;overflow-wrap:anywhere}
        #balance-talk {box-sizing:border-box;scroll-margin-block:max(86px,env(safe-area-inset-top, 0px)) max(110px,env(safe-area-inset-bottom, 0px))}
        #balance-talk[data-home=true]{width:calc(100% - 32px);text-align:left;margin:14px auto}
        #balance-talk[data-home=true] :is([data-coach-toggle],[data-sample]){display:none}
        #balance-talk:not([data-home=true]) [data-title]{display:none}
        #balance-talk [data-title]{font:600 19px/1.2 Georgia,serif}
        #balance-talk [data-privacy]{display:block;margin-top:6px;font:12px/1.4 system-ui}
        #balance-talk form{display:flex;gap:6px;margin:8px 0}
        #balance-talk input{flex:1;color:inherit!important}
        #balance-talk button{-webkit-text-fill-color:currentColor!important}
        #balance-talk[data-home=true] [data-talk]{background:#362d1d;color:#fff9eb}
        #balance-talk [data-live=true] {color:#156344}
        @media(prefers-color-scheme:dark){#balance-talk{background:#302a21;color:#fff6dc}#balance-talk [data-live=true]{color:#91ebbf}#balance-talk button:first-of-type{background:#eaca80;color:#231f18}}
        html[data-pbb-theme=dark] #balance-talk{background:#302a21;color:#fff6dc}
        html[data-pbb-theme=dark] #balance-talk [data-live=true]{color:#91ebbf}
        html[data-pbb-theme=dark] #balance-talk :is([data-talk],[data-coach-toggle]){background:#eaca80;color:#231f18}
        html[data-pbb-theme=light] #balance-talk{background:#fff9eb;color:#312916}
        html[data-pbb-theme=light] #balance-talk [data-live=true]{color:#156344}
        </style>
        <div class="coach-controls">
            <span data-title></span>
            <button type="button" data-coach-toggle>Voice Coach</button>
            <button type="button" data-talk style="padding:8px">Tap to talk</button>
            <button type="button" style="grid-column:1/-1" data-coach-stop hidden>Stop</button>
        </div>
        <strong role="status">Mic off</strong>
        <p aria-live="polite" hidden></p>
        <div id="phone-setup" hidden>
            <p>Download local English recognition to use your phone or headset mic. Audio stays on this device.</p>
            <button type="button">Enable phone mic · 45 MB</button>
        </div>
        <form hidden>
            <input aria-label="Set report" autocomplete="off" placeholder="Tell me how it went" style="width:62%;min-width:0;font:16px system-ui;border:1px solid #ac893a;border-radius:12px;padding:10px;background:transparent">
            <button type="submit">Send</button>
        </form>
        <small data-privacy>Audio stays here. Text and recent context go to OpenAI for app actions.</small>
        <details data-sample>
            <summary>ElevenLabs voice sample</summary>
            <small>Example only · uses ElevenLabs credits. Mic stays off.</small>
            <button type="button">Play example</button>
            <span role="status"></span>
        </details>`;
    panel.hidden = true;
    const talk = panel.querySelector('[data-talk]');
    let single = false, preparing = false;
    const fallback = panel.querySelector('form');
    const setup = panel.querySelector('#phone-setup');
    const install = setup.querySelector('button');
    const sample = panel.querySelector('[data-sample]');
    const play = sample.querySelector('button');
    const sampleStatus = sample.querySelector('span');
    let preview, request;
    function stopExample() {
        request?.abort();
        request = null;
        if (preview) {
            preview.onended = preview.onerror = null;
            preview.pause();
            URL.revokeObjectURL(preview.src);
            preview = null;
        }
        play.textContent = 'Play example';
        sampleStatus.textContent = '';
    }
    play.onclick = async event => {
        if (request) return stopExample();
        if (!event.isTrusted || !authorized() || active || document.hidden) return;
        const controller = request = new AbortController();
        play.textContent = 'Cancel';
        sampleStatus.textContent = 'Preparing sample…';
        const fail = () => {
            if (request !== controller) return;
            stopExample();
            sampleStatus.textContent = 'Sample unavailable. Mic off.';
        };
        const timer = setTimeout(fail,15000);
        try {
            const session = (await window.supabaseClient.auth.getSession()).data?.session;
            if (!session?.access_token || session.user?.id !== window.currentUser?.id || !authorized()) return fail();
            const response = await fetch('/.netlify/functions/workout-voice-preview',{
                method:'POST',signal:controller.signal,cache:'no-store',
                headers:{authorization:'Bearer '+session.access_token,'x-balance-preview':'1'}
            });
            if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/mpeg')) return fail();
            const blob = await response.blob();
            if (controller.signal.aborted || !authorized() || active || document.hidden) return fail();
            preview = new Audio();
            preview.src = URL.createObjectURL(blob);
            preview.onended = stopExample;
            preview.onerror = fail;
            sampleStatus.textContent = 'Example only';
            play.textContent = 'Stop sample';
            await preview.play();
        } catch { fail(); }
        finally { clearTimeout(timer); }
    };
    sample.ontoggle = () => { if (!sample.open) stopExample(); };
    let localInput = null;
    // Even reading the constructor can terminate Android WebView (Mojo error 123).
    const nativeInput = () => embeddedAndroid ? null : window.SpeechRecognition || window.webkitSpeechRecognition;
    const defaultInput = () => localInput || nativeInput();
    // The previous opt-in must never boot a large worker on workout entry.
    // Keep that fallback out of the Android WebView pending device validation.
    const embeddedAndroid = /FitGotchi-Native/i.test(navigator.userAgent) || !!window.NativePermissions ||
        window.Capacitor?.getPlatform?.() === 'android' ||
        /Android.*; wv\)/i.test(navigator.userAgent);
    const micSetting = 'balance.voice.local.en.v1';
    // Persist only a short-lived checkpoint. A WebView process kill can
    // happen before the normal activity queue has a chance to flush.
    const checkpoint = 'balance.coach.start.v3';
    let tracing = false, traceId = 0;
    function stage(step) {
        if (!tracing || !authorized()) return;
        try { localStorage.setItem(checkpoint, JSON.stringify({step,at:Date.now()})); } catch {}
        try { window.trackBalanceActivity?.('coach_start', {step,embedded:embeddedAndroid}, {immediate:true}); } catch {}
    }
    function finishTrace() {
        if (!tracing) return;
        tracing = false;
        try { localStorage.removeItem(checkpoint); } catch {}
    }
    function textInput(message) {
        textMode = true;
        fallback.hidden = false;
        setup.hidden = !navigator.mediaDevices?.getUserMedia || !window.AudioContext || !window.AudioWorkletNode;
        try {
            if (!setup.hidden && localStorage.getItem(micSetting)) install.textContent = 'Use phone mic';
        } catch {}
        show(setup.hidden ? 'Text mode · mic unavailable' : embeddedAndroid ? 'Ready · mic off' : 'Text mode · mic off',message);
        fallback.querySelector('input').placeholder = home ? 'Type your request' : 'Type your set here';
    }
    let micCheck = false;
    function micStage(step) {
        if (!embeddedAndroid || !authorized() || !micCheck) return;
        try { window.trackBalanceActivity?.('coach_mic_stage',{step},{immediate:true}); } catch {}
        if (step !== 'loading' && step !== 'model_ready') micCheck = false;
    }
    async function enablePhone(event) {
        if (!event.isTrusted || !active || !authorized() || !textMode || setup.hidden) return;
        micCheck = true;
        micStage('loading');
        const prompt = line.hidden || localInput ? '' : line.textContent;
        silence();
        const id = turn;
        setup.hidden = fallback.hidden = true;
        show('Loading local speech · mic off');
        try {
            const module = await import('./workout-phone-mic.js?v=1');
            if (turn !== id || !active || !authorized()) return;
            const input = await module.loadPhoneSpeech();
            if (turn !== id || !active || !authorized()) return;
            micStage('model_ready');
            localInput = input;
            try { localStorage.setItem(micSetting,'enabled'); } catch {}
            textMode = false;
            if (!valid()) return pause();
            if (!single && embeddedAndroid && prompt) say(prompt,!!resting);
            else listen(id);
        } catch {
            if (id === turn) {
                micStage('load_failed');
                textInput('Couldn’t load local speech. Check your connection and try again.');
            }
        }
    }
    install.onclick = enablePhone;
    window.BalanceVoicePilot = {
        open(check,screen) {
            home = screen === 'home';
            panel.dataset.home = String(home);
            panel.querySelector('[data-title]').textContent = home ? 'Voice Coach' : '';
            fallback.querySelector('input').setAttribute('aria-label',home ? 'Voice Coach request' : 'Set report');
            authorized = check;
            if (!authorized()) return;
            if (home) {
                document.getElementById('balance-level-bar').after(panel);
                show('Mic off','Start today’s workout, track a meal or record your weight.');
                notes.hidden = true;
            } else view.querySelector('#workout-content-wrapper').prepend(panel);
            panel.hidden = false;
            if (!home) {
                renderNotes();
                if (Date.now()-window.BalanceVoiceTools.startRequested<20000) {
                    window.BalanceVoiceTools.startRequested = 0;
                    const first = list.querySelector('.workout-swipe-active');
                    if (first) show('Mic off',first.dataset.exerciseName+'. '+planFor(first)+' Tell me how you go.');
                }
            }
        },
        close() {
            window.BalanceVoiceTools.clear();
            authorized = () => false;
            pause('',true);
            line.textContent = '';
            fallback.reset();
            resting = false;
            restCard = null;
            notes.querySelector('ul').replaceChildren();
            panel.remove();
        }
    };
    const toggle = panel.querySelector('[data-coach-toggle]');
    const stop = panel.querySelector('[data-coach-stop]');
    const status = panel.querySelector('strong'), line = panel.querySelector('p');
    const list = view.querySelector('#workout-exercises-list');
    const skipped = new WeakSet();
    let active = false, turn = 0, recognition, speech, timeout, draft, target, resting = false;
    let textMode = false, pending = null, reminded = false, waitingSince = 0;

    const audioPlugin = !embeddedAndroid && window.Capacitor?.isPluginAvailable?.('WorkoutAudio') ? window.Capacitor.Plugins.WorkoutAudio : null;
    let lowered = false, releaseTimer;
    function duck(enabled) {
        clearTimeout(releaseTimer);
        if (lowered === enabled) return;
        lowered = enabled;
        audioPlugin?.duck({enabled}).catch(() => {
            if (enabled && lowered && active) pause('Audio focus interrupted. Tap Resume when ready.');
        });
    }
    function restoreSoon() {
        clearTimeout(releaseTimer);
        releaseTimer = setTimeout(()=>duck(false),180);
    }
    audioPlugin?.addListener('interrupted',interrupt);

    function current() {
        const card = list.querySelector(':scope > .workout-swipe-active');
        if (!authorized() || window.isAdminViewing || !card || !view.getClientRects().length) return null;
        const rows = [...card.querySelectorAll('.set-wrapper')];
        const index = rows.findIndex(r => !skipped.has(r) && !r.classList.contains('workout-focus-set-complete'));
        const row = rows[index];
        const name = card.dataset.exerciseName;
        const reps = row?.querySelector('.input-reps'), kg = row?.querySelector('.input-kg');
        if (!name || !row || !reps || !kg || !row.querySelector('.workout-focus-set-done') ||
            card.matches('.workout-rest-timed') || row.querySelector('.drop-set-toggle.active') ||
            row.querySelector('.input-time')?.value) return null;
        const previous = rows.slice(0,index).reverse().find(r => r.matches('.workout-focus-set-complete'));
        const weight = previous ? previous.querySelector('.input-kg')?.value : kg.value;
        const last = /^\d+(\.\d+)?$/.test(weight) ? Number(weight) : null;
        const history = historyFor(window.getPreviousWorkoutSummary?.(name),index);
        const key = JSON.stringify([window.currentWorkoutKey,history,planFor(card),name,index,rows.length,reps.value,kg.value,last,card.dataset.prescribedReps]);
        return {card,row,name,index,reps,kg,last,history,key,count:rows.length, previous};
    }

    function valid() {
        if (home) return active && !document.hidden && authorized();
        if (openCard) return active && !document.hidden && authorized() && openCard.isConnected && openCard.matches('.workout-swipe-active');
        if (held) return active && !document.hidden && authorized() && held.isConnected && held.matches('.workout-swipe-active');
        if (resting) return active && !document.hidden && authorized() && restCard?.isConnected &&
            restCard.matches('.workout-swipe-active');
        const c = current();
        return active && !document.hidden && c && c.row === target?.row && c.key === target.key &&
            c.kg === target.kg && c.reps === target.reps;
    }
    function show(state, message) {
        talk.textContent = single && recognition ? 'Cancel mic' : 'Tap to talk';
        status.textContent = state;
        status.dataset.live = state === 'Listening';
        if (message) {
            line.hidden = false;
            line.textContent = message;
        }
    }
    function silence() {
        turn++;
        restoreSoon();
        clearTimeout(timeout);
        const old = recognition;
        recognition = null;
        old?.abort();
        if (speech) window.speechSynthesis.cancel();
        speech = null;
    }
    function pause(reason = 'Paused. Check the current set before resuming.', end = false) {
        if (end) window.BalanceVoiceTools.clear();
        micStage('paused');
        finishTrace();
        sample.hidden = false;
        stopExample();
        report = openCard = null;
        active = single = false;
        held = null;
        silence();
        duck(false);
        pending = draft = target = null;
        toggle.textContent = end ? 'Voice Coach' : 'Resume';
        stop.hidden = end;
        if (end && embeddedAndroid) localInput = null;
        setup.hidden = fallback.hidden = true;
        if (end) line.hidden = true;
        show('Mic off',reason);
    }
    function cue(prefix = '') {
        pending = draft = null;
        const cardInView = list.querySelector(':scope > .workout-swipe-active');
        const prior = renderNotes();
        if (holds.has(cardInView)) return holdForPain(cardInView,holds.get(cardInView).area);
        if (cardInView && !seenNotes.has(cardInView) && prior?.length) {
            seenNotes.add(cardInView);
            const region = prior[0].split(' · ').at(-2);
            if (/^(?:back|shoulders?|knees?|hips?|wrists?|elbows?|neck|ankles?|pain|lower back|upper back|urgent symptoms)$/.test(region)) {
                const row = current();
                holds.set(cardInView,{area:region,stage:'recall',limit:Number(cardInView.dataset.coachKg)||row?.last});
                held = cardInView;
                const symptom = region === 'pain' || region === 'urgent symptoms' ? 'discomfort' : region + ' discomfort';
                return say('You mentioned ' + symptom + ' on ' + cardInView.dataset.exerciseName +
                    ' before. How does it feel today? Has it settled?',true);
            }
        }
        if (cardInView) seenNotes.add(cardInView);
        target = current();
        if (!target && single && cardInView) {
            openCard = cardInView;
            return show('Mic off','Tell me your next exercise or ask about your workout.');
        }
        if (!target) return pause('Review your sets manually. Swipe to another exercise or finish when ready.');
        const {name,index,count,card,last,previous,history} = target;
        const adjustment = adjustments.get(card);
        if (adjustment) {
            target.offered = adjustment.kg;
            return say('Use ' + adjustment.kg + ' kilos for ' + name + '. Slow and controlled. Stop if discomfort comes back. Tell me how that feels.');
        }
        const goal = planFor(card);
        const opener = index === 0 ? name + ', first set of ' + count + '.' : name + '. Set ' + (index+1) + ' of ' + count + '.';
        const comparison = previous && last !== null ? 'Your last set was at ' + last + ' kilos.' :
            history?.line || (last > 0 && !card.dataset.coachKg ? 'The logger shows ' + last + ' kilos.' : '');
        // Only this set's stated load may fill an omitted weight. History alone never can.
        const kg = Number(card.dataset.coachKg);
        target.offered = kg > 0 && kg <= 500 && goal.includes(kg + ' kilos') ? kg : null;
        const dumbbells = target.offered && /dumbbell/i.test(name) && /^\d+$/.test(card.dataset.prescribedReps);
        const plan = dumbbells ? 'Grab the ' + kg + 's and aim for ' + card.dataset.prescribedReps + ' reps.' : goal ? 'Today, let’s go for ' + goal + '.' : '';
        say(prefix + [opener,comparison,plan,index === 0 ? 'Tell me when you’re done.' : 'Go when you’re ready.'].filter(Boolean).join(' '));
    }

    function formAdvice(card,text,adjusting=false) {
        const name = card.dataset.exerciseName;
        const prescribed = card.querySelector('.exercise-coach-cue-text')?.textContent.trim();
        const tip = card.querySelector('.workout-exercise-tip')?.textContent.trim();
        const instructions = window.getExerciseTechniqueData?.(name);
        const specific = instructions && instructions.key !== 'general' && !instructions.hidePanel && instructions.family !== 'Whole-body lift';
        const lists = card.querySelectorAll('.exercise-technique-columns ul');
        const bullets = index => Array.from(lists[index]?.querySelectorAll('li') || [],li => li.textContent.trim());
        const setup = specific ? instructions.setup : instructions ? [] : bullets(0);
        const move = specific ? instructions.move : instructions ? [] : bullets(1);
        const focus = /set ?up|position|stance|grip/i.test(text) ? setup :
            /movement|how (do|should) i move/i.test(text) ? move : [setup?.[0],move?.[0],move?.[1]];
        const cues = adjusting && focus?.some(Boolean) ? focus.slice(0,1) : [prescribed,tip && !/^(added via|added from|user added|custom exercise)/i.test(tip) ? tip : '',...(focus || [])];
        const selected = [];
        for (const cue of new Set(cues.filter(Boolean))) {
            if (selected.length >= 3 || selected.join(' ').length + cue.length > 270) break;
            selected.push(cue);
        }
        if (!selected.length) return 'I don’t have a specific form cue here for ' + name + '.';
        return 'For ' + name + '. ' + selected.map(c => /[.!?]$/.test(c) ? c : c+'.').join(' ');
    }

    function isFormRequest(text) {
        return /\b(?:technique|form (?:tips?|cues?|advice)|any tips|how (?:do|should|can) i (?:do|perform|set up|move|position|hold)|talk me through|walk me through|what should i focus on|check my form|help (?:me )?with (?:my )?form|set ?up cues?)\b/i.test(text);
    }
    function question(cmd) {
        const {card,history,name} = target;
        const remaining = [...card.querySelectorAll('.set-wrapper')].filter(r => !skipped.has(r) && !r.matches('.workout-focus-set-complete')).length;
        const next = card.nextElementSibling?.dataset.exerciseName;
        if (cmd === 'history') return history?.line || 'I don’t have a previous result for this set.';
        if (cmd === 'goal' && adjustments.has(card)) return 'We adjusted to ' + adjustments.get(card).kg + ' kilos.';
        if (cmd === 'goal') return planFor(card) ? 'We’re aiming for ' + planFor(card) + '.' : 'There’s no target listed for this set.';
        if (cmd === 'left') return remaining === 1 ? 'Last set of ' + name + '.' : remaining + ' sets of ' + name + ', including this one.';
        if (cmd === 'next') return remaining > 1 ? 'Another set of ' + name + ' after this.' :
            next ? 'After this, we’ve got ' + next + '.' : 'This is the last exercise on the list.';
        if (cmd === 'done' && target.offered) return 'How many reps did you get?';
        if (cmd === 'done') return 'How’d that go? Give me your reps and kilos.';
        if (cmd === 'tough') return 'Take your time. We can pause here. If you’re done, what did you get?';
    }

    function readBack(prefix = '') {
        say(prefix + target.name + ', set ' + (target.index+1) + '. ' +
            (draft.skip ? 'Skip and clear this row?' : draft.reps + ' reps at ' + draft.kg + ' kilos?') +
            (draft.inferred ? ' Sound right?' : ' Say confirm or cancel.'));
    }
    function say(message, restOnly = false, pauseAfter = false) {
        silence();
        const id = turn;
        if (!restOnly && !valid()) return pause();
        if (preparing && !pauseAfter) return show('Mic off', message);
        if (single && !textMode) {
            if (pauseAfter) return pause(message);
            return show('Mic off', message);
        }
        fallback.hidden = !textMode;
        if (embeddedAndroid && textMode) {
            if (pauseAfter) return pause(message);
            return textInput(message);
        }
        const synth = window.speechSynthesis;
        const voice = synth?.getVoices?.().find(v => v.localService && /^en[-_]/i.test(v.lang));
        if (!voice) {
            if (pauseAfter) return pause(message);
            if (textMode) return textInput(message);
            show('Opening mic',message);
            return listen(id);
        }
        if (synth.speaking || synth.pending) return pause('Local English voice unavailable or busy. Try again or log manually.');
        duck(true);
        show(restOnly ? 'Resting · mic off' : 'Speaking · mic off',message);
        speech = new SpeechSynthesisUtterance(message);
        speech.voice = voice;
        speech.lang = voice.lang;
        speech.onend = () => {
            if (turn !== id) return;
            speech = null;
            restoreSoon();
            clearTimeout(timeout);
            if (pauseAfter) return pause(message);
            if (textMode) return textInput();
            timeout = setTimeout(() => listen(id), 350);
        };
        speech.onerror = () => { if (turn === id) pause('Speech interrupted. Check your audio route.'); };
        timeout = setTimeout(() => { if (turn === id) pause(); }, 25000);
        synth.speak(speech);
    }
    function listen(id) {
        if (turn !== id) return;
        if (!valid() || window.speechSynthesis?.speaking) return pause();
        const R = defaultInput();
        if (!R || !('processLocally' in R.prototype)) return pause('On-device recognition unavailable.');
        const r = recognition = new R();
        r.lang = 'en-US';
        r.processLocally = true;
        r.interimResults = false;
        show('Opening mic');
        r.onstart = () => {
            if (id !== turn) return;
            if (!valid() || (embeddedAndroid && !document.hasFocus())) return pause();
            micStage('listening');
            show(resting ? 'Rest · Listening' : 'Listening');
        };
        // Leave the music up while lifting. Lower it during speech capture.
        r.onspeechstart = () => { if (id === turn) duck(true); };
        r.onspeechend = () => { if (id === turn) restoreSoon(); };
        r.onresult = event => {
            if (turn !== id || !event.results[0]?.isFinal) return;
            const text = event.results[0][0].transcript;
            silence();
            handle(text);
        };
        r.onerror = e => {
            if (turn !== id) return;
            if (e.error === 'language-not-supported' || e.error === 'service-not-allowed') {
                silence();
                return textInput();
            }
            if (embeddedAndroid && localInput && ['not-allowed','audio-capture'].includes(e.error)) {
                silence();
                micStage(e.error === 'not-allowed' ? 'permission_denied' : 'capture_failed');
                return textInput(e.error === 'not-allowed' ? 'Allow microphone access in Android settings for Balance, then try again.' : 'Mic unavailable. Check the audio connection and try again.');
            }
            if (e.error === 'audio-capture') return pause('Mic unavailable. Check Balance microphone access and tap Resume.');
            if (e.error === 'no-speech' && !draft) return retry(id);
            pause(e.error === 'not-allowed' ? 'Microphone denied. Allow access or use manual logging.' : 'Listening interrupted. Check mic and offline English support.');
        };
        r.onend = () => { if (turn === id) draft ? pause('Confirmation expired. No changes.') : retry(id); };
        if (single) timeout = setTimeout(() => retry(id), 30000);
        else if (draft) timeout = setTimeout(() => { if (turn === id) pause('Confirmation expired. No changes.'); }, 12000);
        try { r.start(); } catch { pause('Microphone unavailable. Log manually.'); }
    }
    function retry(id) {
        if (turn !== id) return;
        if (single) {
            silence();
            return show('Mic off · tap to retry');
        }
        if (pending && !reminded && Date.now() - waitingSince >= 8000) {
            reminded = true;
            return say(pending.reps ? 'Just the weight when you’re ready.' :
                pending.kg != null ? 'Just the rep count when you’re ready.' :
                'When you’re ready, how many reps did you get?');
        }
        silence();
        const next = turn;
        show('Waiting · mic off');
        timeout = setTimeout(() => listen(next),600);
    }
    function advance(card) {
        if (!active || !card.matches('.workout-swipe-active') || !card.isConnected) return pause();
        if (![...card.querySelectorAll('.set-wrapper')].some(r => !skipped.has(r) && !r.matches('.workout-focus-set-complete'))) {
            if (!card.nextElementSibling?.matches('.exercise-logger-card')) return pause('Review your workout and finish manually.',true);
            window.PBBWorkoutSwipePlayer.next();
        }
        cue('Ready. ');
    }
    const holds = new WeakMap(), adjustments = new WeakMap();
    let held = null;
    const notes = document.createElement('details');
    notes.innerHTML = '<summary>Private notes · this device</summary><ul></ul><button type="button">Clear notes</button>';
    notes.hidden = true;
    panel.append(notes);
    const noteKey = () => 'balance.coach.local.v1.' + window.currentUser.id + '.' +
        list.querySelector('.workout-swipe-active')?.dataset.exerciseName;
    const seenNotes = new WeakSet();
    function renderNotes(entry) {
        if (!authorized()) return;
        let rows = [];
        try {
            const saved = JSON.parse(localStorage.getItem(noteKey()) || '[]');
            if (Array.isArray(saved)) rows = saved.filter(r => typeof r === 'string').slice(0,20);
        } catch {}
        if (entry) {
            rows.unshift(new Date().toLocaleDateString() + ' · ' + entry);
            rows = rows.slice(0,20);
            try { localStorage.setItem(noteKey(),JSON.stringify(rows)); }
            catch { rows[0] += ' (not saved)'; }
        }
        notes.hidden = !rows.length;
        notes.querySelector('ul').replaceChildren(...rows.map(row=>{
            const item = document.createElement('li');
            item.textContent = row;
            return item;
        }));
        return rows;
    }
    notes.querySelector('button').onclick = () => {
        if (!authorized() || !confirm('Clear private Voice Coach notes on this device?')) return;
        try { localStorage.removeItem(noteKey()); renderNotes(); } catch {}
    };
    function record(card,action) {
        const state = holds.get(card) || adjustments.get(card);
        const label = state?.area === 'urgent' ? 'urgent symptoms' : state?.area || 'discomfort';
        renderNotes(card.dataset.exerciseName + ' · ' + label + ' · ' + action);
    }
    function spokenPause(message) {
        say(message,true,true);
    }
    function holdForPain(card,area,report='') {
        silence();
        const previous = adjustments.get(card);
        const state = holds.get(card) || {area,stage:'ask',limit:draft?.kg ?? previous?.kg ?? target?.offered ??
            (resting ? Number([...card.querySelectorAll('.workout-focus-set-complete .input-kg')].at(-1)?.value) : target?.last)};
        held = card;
        pending = draft = target = null;
        holds.set(card,state);
        if (resting) {
            resting = false;
            window.stopRestTimer?.();
        }
        if (report) record(card,'Reported discomfort');
        if (area === 'urgent' || state.area === 'urgent') {
            state.stage = 'stop';
            state.area = 'urgent';
            record(card,'Stopped for urgent symptoms');
            return spokenPause('Stop exercising and get help now. Call local emergency services.');
        }
        if (state.stage === 'stop' || (previous && report) || concerning(report)) return stopForPain();
        const region = area === 'pain' ? 'that' : 'your ' + area;
        say('Let’s pause. How bad is ' + region + '? Is it getting worse, or has it settled? Do you want to stop or adjust?',true);
    }
    function concerning(s) {
        return /\b(severe|sharp|really bad|very bad|unbearable|worsening|getting worse|still hurts|swollen|numb|weakness|dizzy|can.t move|[89] out of 10|10 out of 10)\b/i.test(s);
    }
    function stopForPain() {
        holds.get(held).stage = 'stop';
        record(held,'Stopped after persistent, severe or worsening symptoms');
        return spokenPause('Let’s stop here, mate. Don’t push through it. Get medical advice promptly, and urgent help for severe symptoms.');
    }
    function heldReply(text) {
        const choice = text.trim().toLowerCase().replace(/[.!?]$/,'');
        const state = holds.get(held);
        if (concerning(choice) || /\b(?:worse|worsening)\b/.test(choice) || /^(?:worse|bad|it hurts|not better|still painful|worse and worse)$/.test(choice)) return stopForPain();
        if (/\b(pause|stop|finish for today|call it|end the workout)\b/.test(choice)) {
            record(held,'Chose to pause');
            return spokenPause('All good, mate. Let’s pause it here. Your confirmed sets are still there.');
        }
        if (state.stage === 'stop') return stopForPain();
        if (isFormRequest(text)) return say(formAdvice(held,text) + ' We’re still paused.',true);
        const settled = /\b(no pain|pain free|pain.free|doesn.t hurt anymore|gone|settled|feels fine|all good now|fine now|no longer hurts)\b/.test(choice) &&
            !/\b(not|hasn.t|isn.t|still|worse|except|but)\b/.test(choice);
        if (state.stage === 'recall' && (settled || /^(?:fine|good|great)$/.test(choice))) {
            state.settled = true;
            state.stage = 'ask';
            if (!/adjust|lighter|move on|switch/.test(choice)) {
                return say(formAdvice(held,'setup',true) + ' Would you like to adjust, move on or pause?',true);
            }
        }
        if (state.stage === 'check') {
            if (settled || /^(?:good|fine|great)$/.test(choice)) {
                const card = held;
                record(card,'Comfortable after adjusted set');
                held = null;
                holds.delete(card);
                if (resting) return say('Good to hear. Take the rest of your break.',true);
                return advance(card);
            }
            if (discomfort(choice) || /same|again|still|worse|not good/.test(choice)) return stopForPain();
            return say('Are you pain free now, or is it still bothering you?',true);
        }
        if (settled) state.settled = true;
        else if (discomfort(choice)) return stopForPain();
        if (/\b(adjust|lighter|reduce|drop the weight|lower the weight)\b/.test(choice)) state.choice = 'adjust';
        if (/\b(move on|next exercise|skip this exercise|do arms|switch exercises)\b/.test(choice)) state.choice = 'move';
        if (state.stage === 'load' && state.choice !== 'move') {
            const kg = number(choice.replace(/^(?:try |let.s try |the |go with )/,'').replace(/\s*(?:kg|kilos?|kilograms?)$/,''));
            if (!(kg > 0 && kg < state.limit) || discomfort(choice)) return say('Choose a lower weight in kilos or say pause.',true);
            const card = held;
            record(card,'Chose ' + kg + ' kg and a slower pace');
            adjustments.set(card,{area:state.area,kg});
            holds.delete(card);
            held = null;
            return cue('Okay, ' + kg + ' kilos. ');
        }
        if (!state.settled) return say('Stay paused for now. Is the discomfort completely gone, or is it still there?',true);
        if (state.choice === 'move') {
            const cards = [...list.querySelectorAll(':scope > .exercise-logger-card')];
            const next = cards.slice(cards.indexOf(held)+1).find(c=>!holds.has(c));
            if (!next) return spokenPause('There’s nothing else lined up. Let’s pause here.');
            record(held,'Moved on to review ' + next.dataset.exerciseName);
            pause('Review the next exercise and check any prefilled rows before saving.');
            window.PBBWorkoutSwipePlayer.goTo(cards.indexOf(next));
            return;
        }
        if (state.choice !== 'adjust') return say('Would you like to adjust, move on, or pause?',true);
        if (!current() || !(state.limit > 0)) return say('I don’t have a clear starting weight or an open set. Say move on or pause.',true);
        state.stage = 'load';
        return say('Let’s slow it down. ' + formAdvice(held,'setup',true) + ' What lighter weight would you choose, in kilos?',true);
    }

    let report = null, openCard = null;
    function logReport(text) {
        const cards = [...list.querySelectorAll('.exercise-logger-card')];
        const currentName = (target?.card || openCard)?.dataset.exerciseName || '';
        const library = typeof EXERCISE_VIDEOS === 'undefined' ? [] : Object.keys(EXERCISE_VIDEOS);
        const names = [...new Set([...cards.map(c=>c.dataset.exerciseName), ...library])];
        if (report?.append && !/^(?:cancel|never mind|start over|add more)[.!]?$/i.test(text.trim()))
            return say('Say “add more” or “cancel”.');
        const result = report?.append && /^add more[.!]?$/i.test(text.trim()) ? {fields:report} :
            window.BalanceReports.readWorkoutReport(text, names, report || {}, currentName);
        if (result.cancel) {
            report = null;
            return say('Cancelled. Nothing added.');
        }
        report = result.fields;
        if (result.ask) return say(result.ask);
        return insertReport(report);
    }
    function insertReport({name,sets,reps,kg,entries,append}) {
        const cards = [...list.querySelectorAll('.exercise-logger-card')];
        const library = typeof EXERCISE_VIDEOS === 'undefined' ? [] : Object.keys(EXERCISE_VIDEOS);
        let card = cards.find(c=>c.dataset.exerciseName===name);
        if (card && (holds.has(card) || adjustments.has(card) || card.matches('.workout-rest-timed') ||
            card.querySelector('.drop-set-toggle.active'))) return pause('Please review this exercise manually.');
        const rows = card ? [...card.querySelectorAll('.set-wrapper')] : [];
        const completed = rows.filter(row=>row.matches('.workout-focus-set-complete'));
        const available = rows.filter(row=>!completed.includes(row) && !skipped.has(row) &&
            (row.dataset.prefilled==='true' || [...row.querySelectorAll('input')].every(input=>!input.value)));
        if (available.length < rows.length && !append) {
            report = {name,sets,reps,kg,entries,append:true};
            return say(name + ' already has entries. Say “add more” to append ' + sets + ' sets or “cancel”.');
        }
        if (!card) {
            if (!window.addExerciseToUI || !library.includes(name)) return pause('Add the exercise from the library first.');
            window.addExerciseToUI({name,sets,reps});
            card = list.lastElementChild;
            if (card?.dataset.exerciseName !== name) return pause();
            card.querySelector('.sets-list-container').replaceChildren();
        }
        const container = card.querySelector('.sets-list-container');
        const written = [];
        for (let i=0;i<sets;i++) {
            let row = available[i];
            if (!row) {
                container.insertAdjacentHTML('beforeend',window.getSetRowHtml(name,container.children.length+1,false));
                row = container.lastElementChild;
                row.addEventListener('input', () => {
                    window.updateVolumeDisplay?.(card);
                    window.updateTotalWorkoutVolume?.();
                });
            }
            row.querySelector('.input-time').value = '';
            const entry = entries ? entries[i] : {reps,kg};
            row.querySelector('.input-reps').value = entry.reps;
            row.querySelector('.input-kg').value = entry.kg ?? '';
            written.push({row,entry});
            row.removeAttribute('data-prefilled');
            row.classList.add('workout-focus-set-complete');
            row.querySelector('.workout-focus-set-done')?.setAttribute('aria-pressed','true');
        }
        const verified = written.every(({row,entry})=>row.isConnected &&
            row.querySelector('.input-reps').value===String(entry.reps) &&
            row.querySelector('.input-kg').value===String(entry.kg ?? ''));
        list.voiceFirstCard = list.firstElementChild;
        const detail = entries && entries.some(e=>e.reps!==reps || e.kg!==kg)
            ? entries.map(e=>e.reps+(e.kg==null?'':' at '+e.kg+' kg')).join(', ')
            : sets+' × '+reps+(kg==null?'':' at '+kg+' kg');
        pause(verified ? name+' · '+detail+' in this workout. Finish to save.' : 'Check the set rows before finishing.');
        window.PBBWorkoutSwipePlayer.sync({focusName:name});
        window.updateVolumeDisplay?.(card);
        window.updateTotalWorkoutVolume?.();
        window.backupWorkoutData?.();
    }
    let restCard;
    function voiceContext() {
        const screen = home ? 'home' : 'workout';
        // Prescriptions and coaching cues are not evidence of completed loads.
        // Keep them local. The planner only needs a pending clarification or draft.
        const prompt = draft && !line.hidden ? line.textContent : '';
        if (home) return {screen,prompt};
        const card = list.querySelector('.workout-swipe-active');
        const last = [...card.querySelectorAll('.workout-focus-set-complete')].at(-1);
        const lastSet = last ? last.querySelector('.input-reps').value+' reps, kg '+(last.querySelector('.input-kg').value || 'unknown') : '';
        return {screen,prompt,active:card.dataset.exerciseName,lastSet,
            exercises:[...list.querySelectorAll('.exercise-logger-card')].map(c=>c.dataset.exerciseName)};
    }

    function workoutTool({tool,args}) {
        if (home) return 'Start today’s workout first, then tell me your sets.';
        const cards = [...list.querySelectorAll('.exercise-logger-card')];
        const card = list.querySelector('.workout-swipe-active');
        if (tool==='read') {
            if (args.topic==='form') return formAdvice(card,'how do I do this exercise');
            if (args.topic==='session') return cards.map(c=>c.dataset.exerciseName+': '+c.querySelectorAll('.workout-focus-set-complete').length+' done').join('. ');
            return target && question(args.topic) || 'Check the exercise card for your targets.';
        }
        if (tool==='move') {
            const index = args.direction==='named' ? cards.findIndex(c=>c.dataset.exerciseName===args.exercise)
                : cards.indexOf(card)+(args.direction==='previous' ? -1 : 1);
            if (!cards[index]) return 'I couldn’t find that exercise in this session.';
            pause('Moving to '+cards[index].dataset.exerciseName+'.');
            resting = false;
            window.stopRestTimer?.();
            window.PBBWorkoutSwipePlayer.goTo(index);
            return;
        }
        if (tool==='clarify' && args.missing==='skip' && target && !resting) {
            draft = {skip:true};
            return readBack();
        }
        if (tool==='finish') {
            if (draft || report) return 'Confirm or cancel the pending sets first.';
            if (!list.querySelector('.workout-focus-set-complete')) return 'I can’t see any completed sets yet.';
            list.voiceFirstCard = list.firstElementChild;
            pause('Finishing your workout.');
            return window.finishWorkout();
        }
        if (tool!=='sets') return 'Please use the workout controls for that.';
        const {exercise:name,rows,append} = args;
        if (!Array.isArray(rows) || !rows.length || rows.length>20 ||
            rows.some(r=>!Number.isInteger(r.reps) || r.reps<1 || r.reps>100 ||
                (r.kg!==null && (!Number.isFinite(r.kg) || r.kg<0 || r.kg>500)))) return 'Check the reps and kilos for me.';
        const {kg,reps} = rows[0];
        if (rows.length===1 && target?.name===name && !resting) {
            if (kg===null && target.offered==null) {
                pending = {reps};
                return 'What weight did you use?';
            }
            pending = null;
            draft = {reps,kg:kg ?? target.offered,inferred:kg===null};
            return readBack();
        }
        pending = draft = null;
        const previous = cards.find(c=>c.dataset.exerciseName===name);
        const library = typeof EXERCISE_VIDEOS === 'undefined' ? [] : Object.keys(EXERCISE_VIDEOS);
        if (!previous && !library.includes(name)) return 'Which exercise? Please give the library name.';
        return insertReport({name,sets:rows.length,reps,kg,entries:rows,append});
    }

    async function handle(text) {
        if (!active) return;
        if (!valid()) return pause();
        const pain = discomfort(text) || (concerning(text) ? 'pain' : null);
        if (pain) window.BalanceVoiceTools.clear();
        if (home && pain) return say(pain==='urgent' ? 'Stop exercising and get help now. Call local emergency services.' :
            'Please pause and check how you feel. No entry made.');
        if (pain && (!held || pain === 'urgent')) return holdForPain(held || openCard || (resting ? restCard : target.card),pain,text);
        const destination = window.directWorkoutCommand?.(text);
        if (destination) {
            window.BalanceVoiceTools.clear();
            pause('No pending set saved.');
            return window.handleBalanceShortcutAction(destination);
        }
        if (held) return heldReply(text);
        if (/^(stop|pause)[.!]?$/i.test(text.trim())) return pause('Coach off.',/^stop/i.test(text));
        // Keep safety, direct interruptions and explicit confirmations local.
        // For everything else the planner gets first choice before the offline parser.
        if (!line.hidden && /^repeat[.!]?$/i.test(text.trim())) return say(line.textContent,resting);
        const confirming = draft && /^(confirm|yes|yeah|yep|correct|that['’]?s right|yes please|cancel|repeat)[.!]?$/i.test(text.trim());
        const appending = report?.append && /^(add more|cancel)[.!]?$/i.test(text.trim());
        if (!confirming && !appending && !adjustments.has(target?.card)) {
            const id = turn;
            const live = () => id===turn && valid();
            const context = voiceContext();
            show('Thinking · mic off');
            let reply;
            try {
                const interruptDraft = () => { draft = pending = report = null; };
                reply = await window.BalanceVoiceTools.run({text,context,valid:live,interruptDraft,workout:call=>{
                    if (call.tool==='sets' && call.args.append &&
                        !/\b(another|additional|again|more|extra|next|also|further)\b/i.test(text)) call.args.append = false;
                    return workoutTool(call);
                }});
            }
            catch { if (live()) pause('I couldn’t verify that request. Check your account and try again.'); return; }
            if (!live() || reply === undefined) return;
            if (reply) {
                if (reply==='Cancelled.') { draft = pending = report = null; }
                if (draft) return readBack(reply+' ');
                return say(reply,resting);
            }
            if (home) return say('Voice Coach is offline. Please try again or use the app controls.');
        }
        if (report || openCard || (!isFormRequest(text) && /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\s*(?:sets?\b|x\s*\d)|\bsets of\b/i.test(text))) {
            pending = draft = null;
            return logReport(text);
        }
        if (isFormRequest(text)) {
            const card = resting ? restCard : target.card;
            const advice = formAdvice(card,text);
            if (draft) return readBack(advice + ' ');
            return say(advice,resting);
        }
        if (resting) {
            const control = text.trim().toLowerCase().replace(/[.!?]$/, '');
            if (control === 'pause' || control === 'stop') return pause('Coach off.',control === 'stop');
            if (!textMode) retry(turn);
            return;
        }
        let cmd = parse(text,target.last,draft);
        if (draft && /^(?:yes|yeah|yep|that['’]?s right|yes please|correct)[.!]?$/i.test(text.trim())) cmd = 'confirm';
        const clean = text.toLowerCase().trim().replace(/[.!?]$/, '').replace(/^(?:set )?done,? /,'').replace(/([a-z])-([a-z])/g,'$1 $2');
        let part = !cmd ? collect(clean,pending,target.last) : null;
        if (!cmd && !part && clean.startsWith('same weight') && target.last == null && !draft) {
            const reps = number(clean.slice(11).replace(/^,?\s*/, '').replace(/ reps?$/, ''));
            pending = Number.isInteger(reps) && reps > 0 && reps <= 100 ? {reps} : {};
            return say('I don’t have a weight for this exercise. What did you use?');
        }
        if (!cmd && !part && window.BalanceCoachAI) {
            const id = turn;
            show('Thinking · mic off');
            const answer = await window.BalanceCoachAI.interpret(text,{
                exercise:target.name,set:target.index+1,offeredKg:target.offered,
                pending,draft,coach:line.textContent
            },number);
            if (turn !== id || !valid()) return;
            if (answer?.intent === 'changed') {
                target.offered = null;
                const knownReps = draft?.reps || pending?.reps;
                pending = knownReps ? {reps:knownReps} : {};
                draft = null;
                return say('What weight did you switch to?');
            }
            if (answer?.reps || answer?.kg != null) {
                const fields = {...pending};
                if (answer.reps) fields.reps = answer.reps;
                if (answer.kg != null) fields.kg = answer.kg;
                part = {fields,ask:!fields.reps ? 'How many reps did you get?' :
                    fields.kg == null ? 'What weight did you use?' : null};
            } else if (answer) cmd = answer.intent;
        }
        if (part?.fields.reps && part.fields.kg == null && target.offered && !draft) {
            part = {fields:{...part.fields,kg:target.offered,inferred:true}};
        }
        if (draft && !draft.skip && part?.fields.kg != null) {
            part = {fields:{...draft,...part.fields,inferred:false}};
            draft = null;
        }
        waitingSince = Date.now();
        reminded = false;
        if (cmd === 'stop' || cmd === 'pause') return pause('Voice off. Manual logging is available.',cmd === 'stop');
        if (cmd === 'cancel') return cue('Cancelled. ');
        if (cmd === 'repeat') return draft ? readBack() : say(line.textContent);
        const response = question(cmd);
        if (response) {
            if (draft) return readBack(cmd === 'done' ? '' : response + ' ');
            if (cmd === 'done' || cmd === 'tough') {
                pending ||= {};
                if (pending.reps) return say('What weight did you use, in kilos?');
                if (pending.kg != null) return say('How many reps did you get?');
            }
            return say(response);
        }
        if (cmd === 'confirm' && draft) {
            const confirmationTurn = turn;
            const session = await window.supabaseClient.auth.getSession().catch(() => null);
            if (!valid() || turn !== confirmationTurn) return;
            if (session?.data?.session?.user?.id !== window.currentUser?.id) return pause('Please sign in again.',true);
            const {row,card,reps,kg,history} = target;
            const result = draft;
            pending = draft = target = null;
            silence();
            if (result.skip) skipped.add(row);
            if (!result.skip) list.voiceFirstCard = list.firstElementChild;
            row.removeAttribute('data-prefilled');
            reps.value = result.skip ? '' : result.reps;
            kg.value = result.skip ? '' : result.kg;
            for (const field of [reps,kg]) field.dispatchEvent(new Event('input',{bubbles:true}));
            if (result.skip) return advance(card);
            restCard = card;
            resting = true;
            const seconds = window.getWorkoutRestSeconds(card);
            const message = feedback(result,history) + ' Rest for ' + seconds + ' seconds.';
            show('Resting · mic off',message);
            row.querySelector('.workout-focus-set-done').click();
            window.backupWorkoutData?.();
            if (!row.matches('.workout-focus-set-complete') || Number(reps.value)!==result.reps || Number(kg.value)!==result.kg)
                return pause('Check this set in the workout before continuing.');
            const adjusted = adjustments.get(card);
            if (adjusted) {
                held = card;
                holds.set(card,{...adjusted,stage:'check'});
                const region = adjusted.area === 'pain' ? 'that' : 'your ' + adjusted.area;
                return say('Set logged. How does ' + region + ' feel after that lighter set? Has the discomfort gone?',true);
            }
            if (!textMode) say(message,true);
            return;
        }
        if (cmd === 'skip this set') draft = {skip:true};
        else if (cmd && typeof cmd === 'object') draft = cmd;
        else {
            if (draft) return readBack('I didn’t catch that. ');
            if (!part && !pending && single) return say('Did you want to log reps, get form tips or build a workout?');
            if (!part && !pending && !textMode && !single && !/^same weight/.test(clean)) return retry(turn);
            if (!part) return say(pending?.reps ? 'What weight did you use, in kilos?' :
                pending?.kg != null ? 'How many reps?' : 'Please repeat your reps and kilos.');
            if (part.ask) {
                pending = part.fields;
                return say(part.ask);
            }
            draft = part.fields;
        }
        pending = null;
        readBack();
    }

    function begin() {
        if (!authorized()) return;
        stage('begin');
        stopExample();
        sample.hidden = true;
        const R = defaultInput();
        textMode = !R?.prototype || !('processLocally' in R.prototype);
        active = true;
        toggle.textContent = 'Pause';
        stop.hidden = false;
        if (home) return;
        if (resting && holds.has(restCard)) { held = restCard; return say('Has the discomfort settled?',true); }
        if (resting) return say('Still resting. Ask me for form tips any time.',true);
        stage('cue');
        cue(single ? '' : 'Yo, yo! Alright, let’s go. ');
    }
    talk.onclick = event => {
        event.stopPropagation();
        if (!event.isTrusted || !authorized()) return;
        const cancel = single && recognition;
        silence();
        single = true;
        if (cancel) return show('Mic off');
        if (!active) {
            preparing = true;
            try { begin(); }
            finally { preparing = false; }
        }
        if (!active || !valid()) return;
        if (textMode) {
            textInput();
            try {
                if (localStorage.getItem(micSetting) === 'enabled') return enablePhone(event);
            } catch {}
            return;
        }
        const id = turn;
        if (window.speechSynthesis?.speaking) {
            show('Opening mic');
            timeout = setTimeout(() => listen(id), 250);
        } else listen(id);
    };
    let lastTap = -Infinity;
    toggle.onclick = event => {
        event.stopPropagation();
        const now = performance.now();
        if (now - lastTap < 400) return;
        lastTap = now;
        if (active) return pause();
        tracing = true;
        stage('tap');
        try {
            begin();
            if (!active) return;
            const epoch = ++traceId;
            stage(textMode ? 'text_ready' : 'voice_ready');
            requestAnimationFrame(() => {
                if (tracing && traceId === epoch) stage('paint');
            });
            setTimeout(() => {
                if (tracing && traceId === epoch) {
                    stage('stable');
                    finishTrace();
                }
            }, 4000);
        }
        catch (error) {
            stage('failed');
            window.reportBalanceAppError?.('coach_start',error);
            pause('Coach couldn’t start. Your workout is unchanged.'); }
    };
    stop.onclick = event => {
        event.stopPropagation();
        if (!event.isTrusted || stop.hidden || !authorized()) return;
        pause('',true);
        line.textContent = '';
        fallback.reset();
        lastTap = -Infinity;
    };
    fallback.onsubmit = e => {
        e.preventDefault();
        const input = fallback.querySelector('input');
        if (!active || !authorized()) return;
        if (!fallback.hidden && input.value && active) {
            silence();
            textMode = true;
            handle(input.value);
        }
        input.value = '';
    };
    window.addEventListener('balance-rest-end',() => {
        if (!resting) return;
        resting = false;
        if (held) return;
        if (active) {
            silence();
            const ready = turn;
            timeout = setTimeout(() => { if (ready === turn && active) advance(restCard); },350);
        }
    });
    function interrupt(event) {
        // Android's permission dialog can blur the window before a stream exists.
        // Still pause on backgrounding, late callbacks and every active capture.
        if (event?.type === 'blur' && embeddedAndroid && recognition && !recognition.stream && !document.hidden) return;
        if (request) stopExample();
        if (active) pause('Interrupted. Check your audio and set, then resume.');
    }
    for (const event of ['pagehide','blur','offline']) window.addEventListener(event,interrupt);
    document.addEventListener('visibilitychange',interrupt);
    navigator.mediaDevices?.addEventListener('devicechange',() => {
        if (!embeddedAndroid || recognition?.stream) interrupt();
    });
    list.addEventListener('input',event => {
        if (event.isTrusted) skipped.delete(event.target.closest('.set-wrapper'));
        if (!home && (target || openCard || resting)) interrupt();
    });
    let scheduled = false;
    function refresh() {
        scheduled = false;
        if (!panel.isConnected || home) return;
        if (panel.isConnected && !authorized()) { if (active) interrupt(); panel.hidden = true; return; }
        if (authorized()) {
            const card = list.querySelector('.workout-swipe-active');
            if (card && notes.dataset.exercise !== (card.dataset.exerciseName || '')) {
                notes.dataset.exercise = card?.dataset.exerciseName || '';
                notes.open = false;
                renderNotes();
            }
        }
        if (active && (((held || openCard) && !valid()) || !view.getClientRects().length || (target && !valid()) ||
            (resting && !restCard?.matches('.workout-swipe-active')))) interrupt();
    }
    // Workout timers and videos can mutate on every frame. Do not re-scan
    // history or mutate the coach panel synchronously in their observer.
    new MutationObserver(records => {
        if (scheduled || !panel.isConnected || records.every(r => panel.contains(r.target))) return;
        scheduled = true;
        requestAnimationFrame(refresh);
    }).observe(view,{subtree:true,childList:true,attributes:true,attributeFilter:['class','style']});
    if (!embeddedAndroid) window.speechSynthesis?.getVoices();
})();
