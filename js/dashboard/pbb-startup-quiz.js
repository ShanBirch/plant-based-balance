(function(root) {
    'use strict';

    // Opening questions from Balance Learn (lib/learning-inline.js). Keeping this
    // selection here lets the quiz start before the full course loads.
    // Keep the topics equally sized so the rotation can cover the whole bank.
    const bank = {
        Brain: [
            ["Karl Friston is a theoretical neuroscientist whose work includes active inference.", true],
            ["Your brain waits for all the sensory information before starting to predict.", false],
            ["You can only consciously perceive a sensation when it differs from your prediction.", false],
            ["Two people can have the exact same experience in the same situation.", false],
            ["Your history is just memory—it doesn't affect how you perceive things now.", false],
            ["First impressions are easy to change with new information.", false],
            ["Your body waits until you start exercising to increase heart rate.", false],
            ["Low motivation is just laziness with no physical basis.", false],
            ["Emotions are direct, automatic responses to events.", false],
            ["Feeling tired means your body has run out of energy.", false],
            ["When you experience a 'second wind' during exercise, your body suddenly produced more energy.", false],
            ["You can only feel stressed about things currently happening.", false],
            ["Everyone experiences 'exercise' the same way because it's the same physical activity.", false],
            ["You can change how a concept feels by creating new experiences.", true],
            ["A racing heart always means you're anxious.", false],
            ["Different cultures experience and categorize emotions identically.", false],
            ["Feeling like 'this won't work' before starting is always an accurate assessment.", false],
            ["A workout is equally difficult regardless of your environment or mental state.", false],
            ["You should ignore context and just push through.", false],
            ["You're 'just doing a workout'—there's no deeper significance.", false],
            ["Habits require constant willpower to maintain.", false],
            ["Building fitness habits is fundamentally different from building any other habit.", false],
            ["Working out intensely once a week builds stronger habits than light exercise daily.", false],
            ["A 'bad' workout where you just showed up still counts for habit building.", true],
            ["A workout only 'counts' if you do it for at least 30 minutes.", false],
            ["Doing a single pushup when you're tired builds the habit more than skipping a planned full workout.", true],
            ["Willpower is more reliable than environment design for behavior change.", false],
            ["Missing one day completely undoes a habit.", false],
            ["The goal is to never miss a single day ever.", false],
            ["'I'm not an exercise person' is a permanent fact about yourself.", false],
            ["You need to feel like a fit person before you can act like one.", false],
            ["Each small action is a vote for who you are becoming.", true],
            ["Identity change requires dramatic life transformations.", false],
            ["Dramatic one-time changes create more lasting identity shift than small repeated actions.", false],
            ["Your brain naturally treats your future self as 'you.'", false],
            ["Sacrificing for your future self is like sacrificing for a stranger.", false],
            ["Your past permanently determines who you can become.", false],
            ["You're not changing who you are—you're building who you'll become.", true],
            ["Willpower is a separate mental resource that some people have more of.", false],
            ["The same person can resist a temptation in one context and give in to it in another—because context changes which prediction wins.", true],
            ["Only habits and automatic behaviors are prediction-driven. Conscious decisions are different.", false],
            ["The same person behaves completely differently in different environments because context changes which predictions fire.", true],
            ["Most of your current habits were formed through conscious, deliberate choices.", false],
            ["If your habits were shaped by environment, they can be reshaped by changing your environment.", true],
            ["Needing to redesign your environment means you're weak.", false],
            ["Making healthy choices easier through environment design is 'cheating.'", false],
            ["Your social circle has minimal impact on your health behaviors.", false],
            ["You change by immersing yourself in environments where the desired behavior is already normal—not by forcing yourself to change.", true],
            ["Minimizing prediction error is something your brain does occasionally, alongside other functions.", false],
            ["A fish out of water is in a high-surprise state—its brain's predictions about the world no longer match reality.", true],
            ["Action and perception are completely separate brain processes.", false],
            ["Attention is something separate from the brain's prediction system.", false],
            ["The same person can act on completely different predictions depending on their current context—because context changes precision weighting.", true],
            ["Your brain waits until your body needs something, then reacts to fix it.", false],
            ["Social isolation is metabolically expensive because your brain has to do all its own regulation without others helping.", true],
            ["You can meaningfully separate a person from their environment when analyzing behavior.", false],
            ["You don't change yourself—you change the system, and the system changes you.", true],
            ["Learning is metabolically free—it just requires attention.", false],
            ["Confirmation bias is a thinking error that rational people can simply avoid.", false],
            ["The smarter you are, the less susceptible you are to confirmation bias.", false],
            ["You see reality as it objectively is, and then your brain interprets it.", false],
            ["People who reject clear evidence are simply being stupid or stubborn.", false],
            ["You are immune to these information-rejection strategies because you're aware of them.", false],
            ["Radical overnight life overhauls are the most effective way to create lasting change.", false],
            ["You don't overcome your brain's resistance to learning—you work with it by keeping updates affordable.", true]
        ],
        Nutrition: [
            ["Calories are inherently bad for you.", false],
            ["Only exercise uses calories.", false],
            ["Certain foods don't count toward energy balance.", false],
            ["Exercise is the biggest component of calories burned.", false],
            ["Eating very little forever is an effective long-term weight loss strategy.", false],
            ["Calories only affect your weight.", false],
            ["Your body can produce all the amino acids it needs.", false],
            ["Protein only matters if you're a bodybuilder.", false],
            ["All carbohydrates are bad for you.", false],
            ["Eating fat makes you fat.", false],
            ["There is one ideal macro ratio that works best for everyone.", false],
            ["You must follow exact macro percentages to be healthy.", false],
            ["Micronutrients provide significant calories.", false],
            ["You need large amounts of micronutrients, like you do macros.", false],
            ["Supplements are always better absorbed than whole foods.", false],
            ["Magnesium is only important for bone health.", false],
            ["Everyone needs electrolyte supplements every day.", false],
            ["Different food colors provide the same nutrients.", false],
            ["Eating after 7pm automatically causes weight gain.", false],
            ["You must eat within exactly 30 minutes after working out or you lose all gains.", false],
            ["Fat should be completely avoided after workouts.", false],
            ["Eating 6 small meals 'stokes your metabolism' better than 3 meals.", false],
            ["Intermittent fasting is the only effective way to lose weight.", false],
            ["You must follow strict eating schedules to be healthy.", false],
            ["Extreme calorie deficits lead to faster, more sustainable fat loss.", false],
            ["Carbs are unnecessary for muscle building.", false],
            ["You should always prioritize fat loss over athletic performance.", false],
            ["Body recomposition works equally well for advanced lean athletes as it does for beginners.", false],
            ["You can build muscle AND lose fat simultaneously under certain conditions.", true],
            ["The most restrictive diet is always the most effective.", false],
            ["Consistency matters more than perfection in nutrition.", true],
            ["A food craving is a direct signal from your body telling you exactly what it needs.", false],
            ["Because cravings are predictions (not facts), they can be examined and responded to differently.", true],
            ["Craving comfort food means your brain is being irrational or weak.", false],
            ["The solution to comfort food cravings is to fight them harder with willpower.", false],
            ["Fighting cravings with willpower addresses the root cause of emotional eating.", false],
            ["Taking supplements can fully replace the need for a balanced diet.", false],
            ["Proprietary blends on supplement labels are a sign of quality and innovation.", false],
            ["Taking more than 100% Daily Value of a vitamin is always better.", false],
            ["Protein powder is a magic muscle builder that everyone needs.", false],
            ["You should take the same supplements year-round without ever reassessing.", false],
            ["Vitamin C cures the common cold.", false],
            ["Excess water-soluble vitamins (B, C) are mostly just excreted by the body.", true],
            ["All 'natural' supplements are automatically safer than synthetic ones.", false],
            ["Taking 10x the recommended dose of Vitamin E is a good preventive strategy.", false],
            ["Fatty fish like salmon is one of the best food sources of omega-3.", true],
            ["Your body needs special supplements to 'detox' and 'cleanse.'", false],
            ["If a supplement has great customer reviews on the company's website, that's strong evidence it works.", false],
            ["Iron and calcium should be taken at the same time for best absorption.", false],
            ["Your body can absorb unlimited calcium at once, so take it all in one large dose.", false],
            ["A generic multivitamin is always the best approach to supplementation.", false],
            ["Calories are units of energy your body extracts from food to power everything you do.", true],
            ["Protein builds and repairs tissue.", true],
            ["Protein is made of amino acids.", true],
            ["Your muscles store carbs as glycogen for quick energy.", true],
            ["Fats are essential for hormones, vitamin absorption, and cell function.", true],
            ["Iron carries oxygen in blood.", true],
            ["Electrolytes regulate fluids, muscles, and nerves.", true],
            ["You lose electrolytes in sweat.", true],
            ["Total intake matters more than timing for most people.", true],
            ["Pre-workout food provides fuel.", true],
            ["Meal frequency is personal preference.", true],
            ["Supplements fill gaps but can't replace a varied diet.", true],
            ["Knowing food sources for key nutrients reduces supplement dependence.", true],
            ["Different foods provide different vitamins.", true]
        ],
        Exercise: [
            ["Muscles can both push and pull.", false],
            ["Your heart is also a muscle that contracts.", true],
            ["Your nervous system automatically coordinates opposing muscle pairs.", true],
            ["A 100m sprinter would benefit from having more slow-twitch fibers.", false],
            ["Muscles grow during the workout itself.", false],
            ["Soreness is required for muscle growth.", false],
            ["Once you build muscle, your body maintains it forever automatically.", false],
            ["Muscle memory means you'll rebuild muscle faster after a break than building it the first time.", true],
            ["Your 'core' refers only to your abdominal muscles.", false],
            ["The pelvic floor is part of your core.", true],
            ["Core strength only matters for ab exercises.", false],
            ["Your core's main job is creating movement.", false],
            ["The transverse abdominis creates visible abs.", false],
            ["Standing on one leg requires core engagement.", true],
            ["Your muscles work independently of each other during movement.", false],
            ["Problems in one part of the kinetic chain stay isolated there.", false],
            ["The posterior chain is only important for athletes.", false],
            ["To throw harder, focus only on arm strength.", false],
            ["Isolation exercises are useless.", false],
            ["There is one perfect posture you should hold at all times.", false],
            ["Standing all day is perfect because sitting is bad.", false],
            ["A completely straight spine is the healthiest position.", false],
            ["Progressive overload means adding weight every single session.", false],
            ["Training more always leads to better results.", false],
            ["Elite athletes take rest days because they're lazy.", false],
            ["General strength training automatically makes you good at any physical task.", false],
            ["A great swimmer is automatically a great runner.", false],
            ["Doing twice as much training produces twice the results.", false],
            ["The goal is to train as much as possible.", false],
            ["If you don't see results in 2 weeks, the program isn't working.", false],
            ["Sleep and nutrition are as important as training for adaptation.", true],
            ["Doing the same workout indefinitely will continue producing gains.", false],
            ["You should increase training demand every single session.", false],
            ["Specificity means you should only ever do one type of exercise.", false],
            ["A powerlifter should spend most training time doing powerlifting movements.", true],
            ["Active recovery (light movement) can enhance recovery compared to complete rest.", true],
            ["You can maximize strength, endurance, and hypertrophy all at the same time.", false],
            ["Undulating periodization varies intensity within each week rather than across months.", true],
            ["Beginners can significantly increase strength without visible muscle growth.", true],
            ["Practicing specific movements improves neural efficiency for those movements.", true],
            ["Fast-twitch muscle fibers produce more force than slow-twitch fibers.", true],
            ["Compound movements are preferred for strength because they allow heavier loading.", true],
            ["Linear progression works indefinitely for all lifters.", false],
            ["The best strength program is one you'll actually follow consistently.", true],
            ["You should lift as heavy as possible from day one to maximize gains.", false],
            ["The 'pump' (metabolic stress) alone is enough to maximize muscle growth.", false],
            ["More volume always means more muscle growth.", false],
            ["Individual volume tolerance varies significantly between people.", true],
            ["Muscle can only be built in the 8-12 rep range.", false],
            ["Isolation exercises are unnecessary for hypertrophy.", false],
            ["Tracking weights and reps is important for progressive overload.", true],
            ["The aerobic system can only burn carbohydrates for fuel.", false],
            ["Only one energy system works at a time.", false],
            ["Zone 2 training means you should be breathing too hard to hold a conversation.", false],
            ["220 minus age gives an exact measurement of maximum heart rate.", false],
            ["A strong aerobic base improves recovery between high-intensity intervals.", true],
            ["HIIT should replace all other forms of cardio.", false],
            ["More cardio is always better for fitness.", false],
            ["HIIT can improve VO2max.", true],
            ["Longer work intervals (3-4 min) target different adaptations than short intervals (20-30 sec).", true],
            ["Maximum flexibility is always better.", false],
            ["Most general fitness seekers can effectively train strength and cardio concurrently.", true],
            ["There is one perfect program that works best for everyone.", false],
            ["Hip thrusts and squats train the glute in identical positions.", false],
            ["The chest is one uniform muscle that grows the same regardless of angle.", false]
        ]
    };

    const panel = document.getElementById('startup-quiz');
    const overlay = document.getElementById('login-loading-overlay');
    if (!panel || overlay.style.display === 'none' || root._appCriticalContentReady) return;

    function shuffle(items) {
        const result = [...items];
        for (let i = result.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [result[i], result[j]] = [result[j], result[i]];
        }
        return result;
    }

    const roundSize = 5;
    const questionPools = shuffle(Object.entries(bank)).map(([topic, entries]) =>
        shuffle(entries.map(([prompt, correct], index) => ({ id: topic + ':' + index, topic, prompt, correct })))
    );
    // Question IDs use bank positions. Bump the key if those positions are changed.
    const historyKey = 'pbb_startup_quiz_history_v1';
    const knownIds = new Set(questionPools.flatMap(pool => pool.map(question => question.id)));
    let history = [];
    try {
        const saved = JSON.parse(root.localStorage.getItem(historyKey));
        if (Array.isArray(saved)) history = [...new Set(saved.filter(id => knownIds.has(id)))];
    } catch (_) { /* The quiz can still use a fresh shuffle without storage. */ }

    const previousRound = new Set(history.slice(-roundSize));
    const used = new Set(history);
    let available = questionPools.map(pool => pool.filter(question => !used.has(question.id)));
    if (available.some(pool => !pool.length) || available.filter(pool => pool.length > 1).length < 2) {
        history = [];
        available = questionPools;
    }

    function takeQuestion(pool) {
        const nextIndex = pool.findIndex(question => !previousRound.has(question.id));
        return pool.splice(Math.max(nextIndex, 0), 1)[0];
    }

    // Give all topics one slot, then use the two topics with the most unseen
    // questions. This uses every question before starting the next rotation.
    const questions = available.map(takeQuestion);
    questions.push(...available.sort((a, b) => b.length - a.length).slice(0, 2).map(takeQuestion));
    try {
        root.localStorage.setItem(historyKey, JSON.stringify(history.concat(questions.map(question => question.id))));
    } catch (_) { /* Keep startup playable when storage is unavailable. */ }

    const total = questions.length;
    const topic = panel.querySelector('[data-quiz-topic]');
    const progress = panel.querySelector('[data-quiz-progress]');
    const question = panel.querySelector('[data-quiz-question]');
    const feedback = panel.querySelector('[data-quiz-feedback]');
    const buttons = panel.querySelectorAll('[data-quiz-answer]');
    const steps = panel.querySelectorAll('.startup-quiz-steps i');
    const openedAt = performance.now();
    let answered = 0;
    let score = 0;
    let nextQuestionTimer;
    let showingResult = false;
    let resultAt;
    let finished = false;
    const responses = {};
    const rewardsInFlight = new Set();
    let earnedRound;

    function syncRewards() {
        const client = root.supabaseClient;
        const userId = root.currentUser?.id;
        if (!client || !userId || !root._pbbAuthGuardReady || root.guestMode || root.isAdminViewing) return;

        const prefix = 'pbb_startup_xp:' + userId + ':';
        const saved = new Map();
        if (earnedRound && !earnedRound.owner) {
            earnedRound.owner = userId;
            try {
                root.localStorage.setItem(prefix + earnedRound.id, JSON.stringify(responses));
            } catch (_) { /* Still submit immediately if storage is unavailable. */ }
        }
        if (earnedRound?.owner === userId && !earnedRound.settled) saved.set(earnedRound.id, responses);

        try {
            const storage = root.localStorage;
            for (let i = 0; i < storage.length; i++) {
                const key = storage.key(i);
                if (!key?.startsWith(prefix)) continue;
                const id = key.slice(prefix.length);
                try { saved.set(id, JSON.parse(storage.getItem(key))); }
                catch (_) { storage.removeItem(key); }
            }
        } catch (_) { /* Storage may be unavailable during startup. */ }

        for (const [id, answers] of saved) {
            if (rewardsInFlight.has(id)) continue;
            rewardsInFlight.add(id);
            Promise.resolve().then(async () => {
                const { data, error } = await client.rpc('award_startup_quiz_xp', {
                    p_expected_user_id: userId,
                    p_round_id: id,
                    p_answers: answers
                });
                if (error || !data) return;
                try { root.localStorage.removeItem(prefix + id); } catch (_) {}
                if (id === earnedRound?.id) {
                    earnedRound.settled = true;
                    feedback.textContent = data.accepted ? '+5 XP' : '';
                }
                if (data.accepted && root.currentUser?.id === userId) root.loadPointsWidget?.();
            }).catch(() => { /* Keep the reward queued for the next online startup. */ })
                .finally(() => rewardsInFlight.delete(id));
        }
    }

    for (const event of ['pbbCurrentUserReady', 'appCriticalContentReady', 'online']) {
        root.addEventListener(event, syncRewards);
    }

    function showQuestion() {
        panel.removeAttribute('data-answer-state');
        buttons.forEach(button => button.removeAttribute('aria-disabled'));
        feedback.textContent = '';
        topic.textContent = questions[answered].topic;
        progress.textContent = 'Question ' + (answered + 1) + ' of ' + total;
        question.textContent = questions[answered].prompt;
    }

    function showResult() {
        if (showingResult) return;
        showingResult = true;
        clearTimeout(nextQuestionTimer);
        resultAt = performance.now();
        panel.dataset.result = score === total ? 'perfect' : 'score';
        topic.textContent = score === total ? 'Perfect round' : 'Your score';
        progress.textContent = answered + ' answered';
        question.textContent = score + ' out of ' + total;
        feedback.textContent = '';
    }

    buttons.forEach(button => button.addEventListener('click', () => {
        if (finished || showingResult || panel.hasAttribute('data-answer-state') || overlay.classList.contains('fade-out')) return;
        const { id, correct } = questions[answered];
        responses[id] = button.dataset.quizAnswer === 'true';
        const right = responses[id] === correct;
        steps[answered].dataset.done = '';
        answered++;
        if (right) score++;
        if (answered === total) {
            showResult();
            if (score === total && !root.guestMode && !root.isAdminViewing) {
                const roundId = root.crypto?.randomUUID?.();
                if (roundId) {
                    earnedRound = { id: roundId };
                    feedback.dataset.quizXp = '';
                    feedback.textContent = '+5 XP · saving';
                    syncRewards();
                }
            }
            return;
        }
        panel.dataset.answerState = right ? 'correct' : 'incorrect';
        buttons.forEach(choice => choice.setAttribute('aria-disabled', 'true'));
        feedback.textContent = right ? 'Correct' : 'It’s ' + (correct ? 'true' : 'false');
        nextQuestionTimer = setTimeout(showQuestion, 360);
    }));

    root.BalanceStartupQuiz = {
        finish() {
            if (finished || !panel.isConnected || overlay.style.display === 'none' || overlay.classList.contains('fade-out')) return 0;
            finished = true;
            const availableMs = Math.round(performance.now() - openedAt);
            let holdMs = 0;
            if (answered && !document.hidden) {
                showResult();
                // Bound the handoff to the time needed to read a newly shown score.
                holdMs = Math.max(0, Math.ceil((score === total ? 1000 : 760) - (performance.now() - resultAt)));
            }
            try {
                root.trackBalanceActivity?.('app_startup_quiz_finished', {
                    variant: 'startup_true_false_v1',
                    answered,
                    score,
                    available_ms: availableMs,
                    result_hold_ms: holdMs
                });
            } catch (_) {}
            return holdMs;
        }
    };

    showQuestion();
    panel.hidden = false;
    syncRewards();
})(window);
