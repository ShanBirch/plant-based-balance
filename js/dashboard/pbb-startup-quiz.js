(function(root) {
    'use strict';

    // A small selection from Balance Learn (lib/learning-inline.js). Keeping it here
    // lets the opening quiz run without loading the full course or waiting for auth.
    const bank = {
        Brain: [
            ["Your brain waits for all the sensory information before starting to predict.", false],
            ["You can change how a concept feels by creating new experiences.", true],
            ["Missing one day completely undoes a habit.", false],
            ["If your habits were shaped by environment, they can be reshaped by changing your environment.", true],
            ["Feeling like 'this won't work' before starting is always an accurate assessment.", false]
        ],
        Nutrition: [
            ["Protein only matters if you're a bodybuilder.", false],
            ["All carbohydrates are bad for you.", false],
            ["Micronutrients provide significant calories.", false],
            ["Different food colors provide the same nutrients.", false],
            ["Consistency matters more than perfection in nutrition.", true]
        ],
        Exercise: [
            ["Your heart is also a muscle that contracts.", true],
            ["Soreness is required for muscle growth.", false],
            ["The pelvic floor is part of your core.", true],
            ["Standing on one leg requires core engagement.", true],
            ["Progressive overload means adding weight every single session.", false]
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

    const pools = shuffle(Object.entries(bank)).map(([topic, entries]) =>
        shuffle(entries).map(([prompt, correct]) => ({ topic, prompt, correct }))
    );
    const questions = pools.map(pool => pool[0]).concat(shuffle(pools.flatMap(pool => pool.slice(1))).slice(0, 2));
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
        const { correct } = questions[answered];
        const right = (button.dataset.quizAnswer === 'true') === correct;
        steps[answered].dataset.done = '';
        answered++;
        if (right) score++;
        if (answered === total) {
            showResult();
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
})(window);
