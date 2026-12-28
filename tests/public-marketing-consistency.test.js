const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const visible = file => read(file).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const legacyOffers = ['fitness-coaching.html', 'plant-based-challenge.html'];
const legal = ['terms.html', 'client-agreement.html', 'refund-policy.html'];
const pages = ['coaching.html', ...legacyOffers, ...legal, 'plant-based-fitness.html', 'bio.html', 'balance.html', 'index.html', 'book.html', 'learning.html'];

test('legacy campaign pages retain their agreed starting packages and minimum totals', () => {
    for (const file of legacyOffers) {
        const text = visible(file);
        for (const fact of ['Balance Learn', 'Zoom Personal Training', 'Programming & Nutrition', '$125', '$75', '$120', '$1,370', '$870', 'Ten-week minimum', 'GST included']) assert.ok(text.includes(fact), `${file}: ${fact}`);
        const cards = [...read(file).matchAll(/<article class="offer-card[^>]*" id="(learn|zoom-pt|programming-nutrition)">([\s\S]*?)<\/article>/g)];
        assert.equal(cards.length, 3, file);
        for (const [, id, card] of cards) {
            assert.match(card, /A meal plan/);
            assert.match(card, /workout program updated weekly/);
            assert.match(card, /weekly voice-note check-in inside Balance/);
            assert.match(card, new RegExp(`href="/book\\?offer=${id}"`));
            assert.match(card, /data-track="cta_click"/);
            assert.match(card, id === 'programming-nutrition' ? /No live teaching lesson or supervised session/ : /45-minute/);
            if (id === 'learn') assert.match(card, /teaching lesson/);
            if (id === 'zoom-pt') assert.match(card, /supervised Zoom workout.*replacing the teaching lesson/);
        }
    }
});

test('ongoing coaching is separate without an invented repeat upfront charge or renewal', () => {
    for (const file of ['fitness-coaching.html']) {
        const section = read(file).match(/<section id="ongoing-coaching">([\s\S]*?)<\/section>/)[1];
        for (const fact of ['three-month minimum', '$75', '$125', '45-minute supervised Zoom PT', 'Existing clients keep their agreed rates and terms']) assert.ok(section.toLowerCase().includes(fact.toLowerCase()), `${file}: ${fact}`);
        assert.doesNotMatch(section, /Plus.*\$120|data-plan=/);
        assert.match(section, /repeat upfront fee and automatic renewal are not (?:part|assumed)/);
        assert.match(section, /Group coaching.*not currently available to purchase/);
    }
});

test('current public pages cannot start mismatched legacy checkout or replace prices dynamically', () => {
    for (const file of pages) {
        assert.doesNotMatch(read(file), /data-plan=|src="\/?checkout\.js|src="\/learn-course-pricing-ui\.js|data-learn-upfront/, file);
        assert.doesNotMatch(visible(file), /\$149\b|\$450\b|\$24\.83\b|\$29\.99\b|\$74\.99\b|Starts 5 October 2026/, file);
        assert.doesNotMatch(visible(file), /FitGotchi|—|\bAI\b|household budget|personal allowance/i, file);
    }
});

test('legal copy preserves legacy teaching and coaching terms', () => {
    for (const file of legal) {
        const text = visible(file);
        for (const fact of ['$125/week', '$120', '$1,370', 'ten learning sections', '45-minute Zoom teaching lesson']) assert.ok(text.includes(fact), `${file}: ${fact}`);
    }
    for (const file of legal) {
        assert.match(visible(file), /Existing clients keep their agreed rates, billing and terms/);
        assert.match(visible(file), /three-month minimum/);
        assert.match(visible(file), /automatic renewal.*not assumed/);
    }
});

test('primary entries and menus lead to current packages while campaign evidence is retained', () => {
    for (const offer of ['zoom','online']) assert.ok(read('bio.html').includes('href="/coaching#' + offer + '"'));
    assert.match(read('bio.html'), /href="\/book-now#intro" data-bio-link="face-to-face"/);
    assert.match(read('balance.html'), /href="\/online-coaching\.html"/);
    assert.doesNotMatch(read('site-navigation.js'), /textContent = 'Summer Ready Shred'|set\('source', 'plant_based_challenge'\)/);
    assert.match(read('public-offer-links.js'), /utm_source.*utm_medium.*utm_campaign/);
    assert.match(read('public-offer-links.js'), /analytics_test/);
    for (const file of pages) assert.doesNotMatch(read(file), /href="\/plant-based-challenge"[^>]*>Summer Ready Shred/);
});

test('PT includes a flexible 12-week example before the separate Learn upgrade', () => {
    const html = read('coaching.html');
    const section = html.match(/<section id="foundation"[^>]*>([\s\S]*?)<\/section>/)[1];
    assert.ok(html.indexOf('id="foundation"') > html.lastIndexOf('</article>'));
    assert.ok(html.indexOf('id="foundation"') < html.indexOf('class="pt-learn"'));
    assert.deepEqual([...section.matchAll(/<dt>Weeks (.*?)<\/dt>/g)].map(m => m[1]),
        ['1–2','3–4','5–6','7–8','9–10','11–12']);
    assert.match(section, /Included in A\$125\/week PT/);
    assert.match(section, /One with me and two on your own/);
    assert.match(section, /one day a week[\s\S]*three days a week[\s\S]*five days a week/);
    assert.match(section, /20 minutes checking in and 45 minutes training/);
    assert.doesNotMatch(section, /<form|<select|<input|coaching-agreement/);
});

test('online Foundation uses independent workouts and voice reviews without PT sessions', () => {
    const html = read('coaching.html');
    const section = html.match(/<section id="foundation"[^>]*>([\s\S]*?)<\/section>/)[1];
    const online = section.replace(/<(\w+)[^>]*data-foundation="pt"[^>]*>[\s\S]*?<\/\1>/g, '');
    assert.match(online, /Included in A\$75\/week online coaching/);
    assert.match(online, /one workout a week[\s\S]*second workout[\s\S]*three workouts a week/);
    assert.match(online, /independently[\s\S]*voice note in Balance/);
    assert.doesNotMatch(online.replace(/<[^>]*>/g, ''), /session|with me|A\$125|45 minutes|20 minutes/i);
    assert.match(read('online-coaching.html'), /href="\/coaching#online-foundation"/);
});

test('public coaching separates Zoom consultations, online signup and Tweed South sessions', () => {
    const html = read('coaching.html');
    const cards = Object.fromEntries([...html.matchAll(/<article id="(zoom|online|face-to-face)"[\s\S]*?<\/article>/g)].map(match=>[match[1],match[0]]));
    assert.deepEqual(Object.keys(cards), ['face-to-face','online','zoom']);
    assert.deepEqual([...html.matchAll(/data-offer="(zoom|online|face-to-face)"/g)].map(match => match[1]), Object.keys(cards));
    for (const [mode,panel] of Object.entries(cards)) {
        assert.equal(panel.split('A$99 one-time onboarding').length-1,3);
        assert.equal(panel.split(mode==='online'?'A$174 initially':'A$224 initially').length-1,3);
        assert.equal(panel.split(mode==='online'?'A$999 minimum total':'A$1,599 minimum total').length-1,3);
    }
    const pt = cards['face-to-face'];
    assert.match(pt, /Snap Fitness Tweed South[\s\S]*?Keen to get started\?[\s\S]*?Claim your first two sessions for <strong>\$75 AUD<\/strong>[\s\S]*?Two 45-minute sessions from 4 January 2027[\s\S]*?href="\/book-now#intro"/);
    assert.equal(pt.match(/\$75/g).length, 1);
    assert.deepEqual([...pt.matchAll(/<h4>(.*?)<\/h4>/g)].map(m => m[1]), [
        'Women’s Glutes &amp; Core', 'Men’s Strength &amp; Muscle', 'Balance &amp; Stability'
    ]);
    const learn = html.slice(html.lastIndexOf("</article>"));
    assert.match(learn, /Optional 12-week upgrade[\s\S]*?Balance Learn[\s\S]*?AUD \$30\/week[\s\S]*?\$249 upfront[\s\S]*?AUD \$90\/week[\s\S]*?60-minute coaching call each week/);
    assert.match(learn, /Weekly check-in support[\s\S]*Talk them through with me during our weekly check-in/);
    assert.match(learn, /<video controls muted loop playsinline[^>]*brain-mri-slices\.webp[\s\S]*brain-mri-slices\.mp4[\s\S]*Christian R. Linder/);
    assert.doesNotMatch(html, /In-session support|\$60\/week|30-minute coaching call/);
    const styles = [...pt.matchAll(/<section>\s*<h4>([\s\S]*?)<\/section>/g)];
    assert.equal(styles.length, 3);
    for (const [, style] of styles) {
        assert.match(style, /A\$125<\/strong> per week/);
        assert.match(style, /First weekly session \(65 minutes\) includes a 20-minute accountability check-in followed by 45 minutes of PT/);
        assert.match(style, /Training program[\s\S]*?Calorie-tracking support[\s\S]*?Balance app access/);
        assert.match(style, /Extra 45-minute sessions <strong>A\$90 each/);
    }
    assert.doesNotMatch(pt, /Coach Yourself|checkout|<form/i);
    assert.equal((html.match(/class="pt-learn"/g) || []).length, 1);
    assert.match(html, /<footer class="public-footer">/);
    for (const mode of ['online', 'zoom']) {
        const panel = cards[mode];
        assert.doesNotMatch(panel, /Snap Fitness|#intro|first two sessions|first session|Tweed South/);
        assert.deepEqual([...panel.matchAll(/<h4>(.*?)<\/h4>/g)].map(m => m[1]), [...pt.matchAll(/<h4>(.*?)<\/h4>/g)].map(m => m[1]));
        const options = [...panel.matchAll(/<section>([\s\S]*?)<\/section>/g)];
        assert.equal(options.length, 3);
        for (const [, option] of options) {
            assert.match(option, /Personalised meal plan[\s\S]*Balance app access/);
            if (mode === 'online') {
                assert.match(option, /A\$75<\/strong> per week[\s\S]*12 weekly payments[\s\S]*A\$999 minimum[\s\S]*updated weekly[\s\S]*Weekly voice-note check-in/);
            } else {
                assert.match(option, /A\$125<\/strong> per week[\s\S]*First weekly Zoom session \(65 minutes\) includes a 20-minute accountability check-in followed by 45 minutes of PT[\s\S]*Extra Zoom sessions <strong>A\$90 each/);
            }
        }
    }
    for (const panel of [cards.zoom, cards.online]) assert.match(panel, /href="\/book-now#call"[^>]*>Book a free consultation<\/a>/);
    assert.match(cards.online, /12 weekly payments[\s\S]*?Weekly voice-note check-in[\s\S]*?href="\/online-coaching\.html"/);
    assert.doesNotMatch(html, /free.challenge|four-week|home_pt|\$120/i);
    assert.doesNotMatch(html, /Included with online and Zoom coaching/);
});
