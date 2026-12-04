const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(require('node:path').join(__dirname, '..', file), 'utf8');
const source = read('js/dashboard/pbb-startup-quiz.js');

function startQuiz(localStorage) {
    function element() {
        return { dataset: {}, textContent: '', removeAttribute() {}, setAttribute() {} };
    }

    const labels = new Map(['topic', 'progress', 'question', 'feedback'].map(name => [name, element()]));
    const buttons = ['true', 'false'].map(answer => {
        const button = element();
        button.dataset.quizAnswer = answer;
        button.addEventListener = (_, handler) => { button.click = handler; };
        return button;
    });
    const steps = Array.from({ length: 5 }, element);
    const panel = {
        hidden: true,
        isConnected: true,
        querySelector: (selector) => labels.get(selector.slice(11, -1)),
        querySelectorAll: (selector) => selector === '[data-quiz-answer]' ? buttons : steps,
        dataset: {},
        removeAttribute: () => { delete panel.dataset.answerState; },
        hasAttribute: () => !!panel.dataset.answerState
    };
    const events = [];
    const window = { localStorage, trackBalanceActivity: (...entry) => events.push(entry) };
    const overlay = { style: {}, classList: { contains: () => false } };
    const document = { getElementById: (id) => id === 'startup-quiz' ? panel : overlay };
    let clock = 0;
    let timer;
    vm.runInNewContext(source, {
        window, document, performance: { now: () => clock },
        setTimeout: (pending) => { timer = pending; },
        clearTimeout: () => { timer = null; }
    });
    return {
        window, labels, buttons, panel, document, events,
        advance: () => { clock += 360; timer?.(); },
        setClock: (value) => { clock = value; }
    };
}

const bank = vm.runInNewContext('(' + source.match(/const bank = (\{[\s\S]*?\n    \});/)[1] + ')');
const course = read('lib/learning-inline.js');
const answers = new Map(Object.values(bank).flat());

test('opening questions use the same true or false answers as Balance Learn', () => {
    assert.deepEqual(Object.keys(bank), ['Brain', 'Nutrition', 'Exercise']);
    assert.equal(answers.size, 195);
    for (const entries of Object.values(bank)) assert.equal(entries.length, 65);
    const sourceAnswers = new Map([...course.matchAll(/type: GAME_TYPES\.SWIPE_TRUE_FALSE,\s+question: ("(?:[^"\\]|\\.)*"),\s+answer: (true|false)/g)]
        .map(([, question, answer]) => [JSON.parse(question), answer === "true"]));
    for (const [question, answer] of answers) {
        if (sourceAnswers.has(question)) {
            assert.equal(sourceAnswers.get(question), answer, question);
        } else {
            const lessonText = question === 'You lose electrolytes in sweat.'
                ? 'They regulate fluid balance, muscle contractions, and nerve signals. You lose them in sweat.'
                : question;
            assert.ok(answer && course.includes(lessonText), question);
        }
    }
});

test('a round has five distinct questions, all topics and a perfect score state', () => {
    const quiz = startQuiz();
    const topics = new Set();
    const prompts = new Set();
    for (let i = 1; i <= 5; i++) {
        assert.equal(quiz.labels.get('progress').textContent, 'Question ' + i + ' of 5');
        const prompt = quiz.labels.get('question').textContent;
        prompts.add(prompt);
        topics.add(quiz.labels.get('topic').textContent);
        const button = quiz.buttons[answers.get(prompt) ? 0 : 1];
        button.click();
        button.click();
        if (i < 5) quiz.advance();
    }
    assert.equal(topics.size, 3);
    assert.equal(prompts.size, 5);
    assert.equal(quiz.panel.dataset.result, 'perfect');
    assert.equal(quiz.labels.get('question').textContent, '5 out of 5');
    assert.equal(quiz.window.BalanceStartupQuiz.finish(), 1000);
    assert.equal(quiz.events[0][1].answered, 5);
    assert.equal(quiz.window.BalanceStartupQuiz.finish(), 0);
    assert.equal(quiz.events.length, 1);
});

test('app readiness closes a partial round, scoring correct answers out of five', () => {
    const quiz = startQuiz();
    const correct = () => answers.get(quiz.labels.get('question').textContent);
    quiz.buttons[correct() ? 0 : 1].click();
    quiz.advance();
    quiz.buttons[correct() ? 1 : 0].click();
    assert.equal(quiz.window.BalanceStartupQuiz.finish(), 760);
    quiz.advance();
    quiz.buttons[0].click();
    assert.equal(quiz.panel.dataset.result, 'score');
    assert.equal(quiz.labels.get('question').textContent, '1 out of 5');
    assert.equal(quiz.events[0][1].answered, 2);
});

test('a launch with no answers, a background launch or an already-read score adds no wait', () => {
    const quick = startQuiz();
    assert.equal(quick.window.BalanceStartupQuiz.finish(), 0);
    assert.equal(quick.panel.dataset.result, undefined);

    const background = startQuiz();
    background.buttons[0].click();
    background.document.hidden = true;
    assert.equal(background.window.BalanceStartupQuiz.finish(), 0);

    const completed = startQuiz();
    for (let i = 0; i < 5; i++) {
        completed.buttons[0].click();
        completed.advance();
    }
    completed.setClock(4000);
    assert.equal(completed.window.BalanceStartupQuiz.finish(), 0);
});

test('startup removes an unanswered quiz immediately and leaves an earned score visible until handoff', () => {
    const startup = read('js/dashboard/dashboard-script-3-1_get_user_data.js');
    const handoff = startup.match(/\(function dismissLoginOverlay\(\) \{[\s\S]*?\n            \}\)\(\);/)[0];

    for (const [holdMs, shortcut] of [[0, false], [760, false], [1000, false], [760, true]]) {
        const jobs = [];
        const overlay = { removed: false, remove() { this.removed = true; } };
        const window = {
            _pendingBalanceShortcutAction: shortcut,
            BalanceStartupShell: { reveal() {} },
            BalanceStartupQuiz: { finish: () => holdMs },
            dispatchEvent() {},
            _pbbIsIOSSafari: true
        };
        vm.runInNewContext(handoff, {
            window, localStorage: { getItem() {} },
            document: { getElementById: () => overlay },
            updateLoginProgress() {}, Event,
            setTimeout: (job, delay) => jobs.push({ job, delay })
        });
        if (!holdMs || shortcut) {
            assert.equal(overlay.removed, true);
            assert.equal(jobs.length, 0);
        } else {
            assert.equal(overlay.removed, false);
            assert.equal(jobs.length, 1);
            assert.equal(jobs[0].delay, holdMs);
            jobs[0].job();
            assert.equal(overlay.removed, true);
        }
    }
});

test('the late dashboard palette leaves startup text on its dedicated reading surface', () => {
    const lateTheme = read('css/dashboard/pbb-premium-overlays.css');
    assert.match(lateTheme, /p:where\(:not\(#login-loading-overlay \*\)\),\s*\.calorie-widget-meta,/);

    const html = read('dashboard.html');
    assert.match(html, /\.startup-quiz-question \{\s*background: #fffdf7;/);
    assert.match(html, /\.startup-quiz-question \[data-quiz-question\] \{\s*color: #151515;\s*-webkit-text-fill-color: #151515;/);
});

test('successive opens use all 195 questions before cycling without consecutive repeats', () => {
    const saved = new Map();
    const storage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };

    function playRound() {
        const quiz = startQuiz(storage);
        const round = new Set();
        const topics = new Set();
        for (let index = 0; index < 5; index++) {
            round.add(quiz.labels.get('question').textContent);
            topics.add(quiz.labels.get('topic').textContent);
            quiz.buttons[0].click();
            quiz.advance();
        }
        assert.equal(round.size, 5);
        assert.equal(topics.size, 3);
        return round;
    }

    let previous = new Set();
    for (let cycle = 0; cycle < 3; cycle++) {
        const dealt = new Set();
        for (let roundNumber = 0; roundNumber < 39; roundNumber++) {
            const round = playRound();
            assert.ok([...round].every(prompt => !dealt.has(prompt)));
            assert.ok([...round].every(prompt => !previous.has(prompt)));
            for (const prompt of round) dealt.add(prompt);
            previous = round;
        }
        assert.equal(dealt.size, 195);
    }
});

test('unanswered opens still rotate and startup survives malformed or unavailable storage', () => {
    let saved = '{"invalid":true}';
    const storage = { getItem: () => saved, setItem: (_, value) => { saved = value; } };
    const first = startQuiz(storage);
    const firstPrompt = first.labels.get('question').textContent;
    assert.equal(first.window.BalanceStartupQuiz.finish(), 0);
    const second = startQuiz(storage);
    assert.notEqual(second.labels.get('question').textContent, firstPrompt);
    assert.equal(JSON.parse(saved).length, 10);

    const restricted = startQuiz({ getItem() { throw new Error('Unavailable'); }, setItem() { throw new Error('Unavailable'); } });
    assert.equal(restricted.panel.hidden, false);
    assert.equal(restricted.labels.get('progress').textContent, 'Question 1 of 5');
});
