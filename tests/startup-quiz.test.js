const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(require('node:path').join(__dirname, '..', file), 'utf8');
const source = read('js/dashboard/pbb-startup-quiz.js');

function startQuiz() {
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
    const window = { trackBalanceActivity: (...entry) => events.push(entry) };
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
    assert.equal(answers.size, 15);
    for (const [question, answer] of answers) {
        assert.ok(course.includes('type: GAME_TYPES.SWIPE_TRUE_FALSE, question: ' +
            JSON.stringify(question) + ', answer: ' + answer), question);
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
