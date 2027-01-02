const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../js/dashboard/dashboard-script-5-initialize_stripe_for_inapp_pu.js'), 'utf8');
test('week arrows keep the displayed local week within today through six ahead', () => {
    const grid = { dataset: {}, style: {} };
    const range = {}, reset = {};
    const nav = { firstElementChild: {}, lastElementChild: {}, querySelector: id => id.endsWith('range') ? range : reset };
    const ctx = { window: {}, document: { getElementById: id => id === 'weekly-calendar' ? grid : nav },
        renderWeeklyCalendar() {
            const offset = Number(grid.dataset.weekOffset);
            ctx.updateCalendarWeekNav(grid, new Date(2026, 11, 28 + offset * 7), offset);
        }
    };
    vm.runInNewContext(source.slice(source.indexOf('const CALENDAR_WEEKS_AHEAD'), source.indexOf('function renderWeeklyCalendar()')), ctx);
    const move = ctx.window.navigateCalendarWeek;
    move(-1);
    assert.equal(nav.firstElementChild.disabled, true);
    assert.match(range.textContent, /Dec.*2026.*Jan.*2027/);
    for (let i = 1; i <= 6; i++) {
        move(1);
        assert.equal(grid.dataset.weekOffset, String(i));
        assert.equal(nav.lastElementChild.disabled, i === 6);
    }
    move(1);
    assert.equal(grid.dataset.weekOffset, '6');
    assert.match(range.textContent, /8.*14 Feb.*2027/);
    move(-1);
    assert.equal(grid.dataset.weekOffset, '5');
    move(0);
    assert.equal(grid.dataset.weekOffset, '0');
    assert.equal(reset.textContent, 'This week');
});
