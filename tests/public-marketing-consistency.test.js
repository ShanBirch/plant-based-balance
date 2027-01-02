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
    assert.match(read('bio.html'), /href="\/coaching#face-to-face" data-bio-link="face-to-face"/);
    assert.match(read('balance.html'), /href="\/online-coaching\.html"/);
    assert.doesNotMatch(read('site-navigation.js'), /textContent = 'Summer Ready Shred'|set\('source', 'plant_based_challenge'\)/);
    assert.match(read('public-offer-links.js'), /utm_source.*utm_medium.*utm_campaign/);
    assert.match(read('public-offer-links.js'), /analytics_test/);
    for (const file of pages) assert.doesNotMatch(read(file), /href="\/plant-based-challenge"[^>]*>Summer Ready Shred/);
});

test('coaching uses the goal sheets and preserves legacy Foundation deep links', () => {
    const html=read('coaching.html'), js=read('public-coaching.js');
    assert.doesNotMatch(html,/id="foundation"|12-week Foundation Program|class="tracks"/);
    assert.match(js,/See how we do it/);
    assert.match(js,/My goal for the week/);
    assert.match(js,/'online-foundation': 'online'/);
    assert.match(js,/Pick your program/);
    assert.doesNotMatch(js,/match at onboarding|match you during onboarding/i);
    assert.match(js,/key === 'program' && n === 0 \? 'disabled hidden '/);
    assert.doesNotMatch(read('coaching-goals.css'),/\.program button/);
    assert.match(js,/programIds\[picks\[mode\]\[k\].program\]/);
});

test('Learn outline matches every lesson in the twelve-week course in order',()=>{
    const window={BalanceCourseAccess:{twelve:()=>true}};
    for(const source of ['learn-curriculum','balance-curriculum','learn-predictive-content','learn-brain-foundations']) {
        require('node:vm').runInNewContext(read('lib/'+source+'.js'),{window});
    }
    const html=read('coaching.html');
    const weeks=window.BalanceLearnCurriculum.weeks('twelve_v1');
    const titles=[...html.matchAll(/<li data-lesson="([^"]+)"><strong>(.*?)<\/strong><p>(.*?)<\/p>/g)];
    assert.equal(titles.length,54);
    assert.equal(new Set(titles.map(t=>t[1])).size,54);
    assert.equal((html.match(/name="learn-week"/g)||[]).length,12);
    const ids=weeks.flatMap(w=>w.lessonIds);
    titles.forEach(([,id,title,description],i)=>{
        assert.equal(id,ids[i]);
        assert.equal(title.replaceAll('&amp;','&'),window.BalanceCurriculum.owner(id).title);
        assert(description.length>25);
    });
});

test('public coaching separates Zoom consultations, online signup and Tweed South sessions', () => {
    const html = read('coaching.html');
    const cards = Object.fromEntries([...html.matchAll(/<article data-format="(zoom|online|face-to-face)"[\s\S]*?<\/article>/g)].map(match=>[match[1],match[0]]));
    assert.deepEqual(Object.keys(cards), ['face-to-face','online','zoom']);
    const js = read('public-coaching.js');
    assert.match(js, /'face-to-face', 'online', 'zoom'/);
    assert.match(js, /A\$99 onboarding included in initial payment/);
    assert.match(js, /12 weekly payments minimum/);
    assert.match(js, /12 \* w \+ a/);
    const pt = cards['face-to-face'];
    assert.match(pt, /Snap Fitness Tweed South[\s\S]*?Keen to Get Started\?[\s\S]*?Claim your first two sessions for <strong>\$75 AUD<\/strong>[\s\S]*?Two 45-minute sessions from 4 January 2027[\s\S]*?href="\/book-now#intro"/);
    assert.equal(pt.match(/\$75/g).length, 1);
    assert.match(js,/Women’s Glutes & Core[\s\S]*Men’s Strength & Muscle/);
    for(const goal of ['Your First Five','Your Last Five','Add Five','Balance & Stability']) assert.ok(js.includes(goal));
    const learn = html.slice(html.indexOf('class="pt-learn"'));
    assert.match(learn, /Optional 12-week upgrade[\s\S]*?Balance Learn[\s\S]*?Explore all 54 lessons/);
    assert.doesNotMatch(learn, /Weekly check-in support|\$249|\$90|\$30/);
    assert.match(js,/A\$30\/week[\s\S]*A\$249 upfront[\s\S]*A\$90\/week[\s\S]*A weekly one-hour call with your coach for a guided lesson/);
    assert.match(learn, /<video controls muted loop playsinline[^>]*brain-mri-slices\.webp[\s\S]*brain-mri-slices\.mp4[\s\S]*Christian R. Linder/);
    assert.doesNotMatch(html, /In-session support|\$60\/week|30-minute coaching call/);
    assert.match(js,/20-minute accountability check-in followed by 45 minutes of PT/);
    assert.match(js,/Training program[\s\S]*Calorie-tracking support[\s\S]*Balance app access/);
    assert.match(js,/Extra 45-min sessions A\$90/);
    assert.doesNotMatch(pt, /Coach Yourself|checkout|<form/i);
    assert.equal((html.match(/class="pt-learn"/g) || []).length, 1);
    assert.match(html, /<footer class="public-footer">/);
    for (const mode of ['online', 'zoom']) {
        const panel = cards[mode];
        assert.doesNotMatch(panel, /Snap Fitness|#intro|first two sessions|first session|Tweed South/);
    }
    assert.match(js,/Weekly personalised training program and meal plan/);
    assert.match(js,/Voice-note review from Shannon/);
    for (const panel of [cards.zoom, cards.online]) assert.match(panel, /href="\/book-now#call"[^>]*>Book a free consultation<\/a>/);
    assert.match(cards.online, /href="\/online-coaching\.html"/);
    assert.doesNotMatch(html, /free.challenge|four-week|home_pt|\$120/i);
    assert.doesNotMatch(html, /Included with online and Zoom coaching/);
});
