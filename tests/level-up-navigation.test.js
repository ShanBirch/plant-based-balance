const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const pages = fs.readdirSync(root).filter(f => f.endsWith('.html'));
const links = menu => (menu.match(/href="\/level-up"/g) || []).length;

test('Level Up follows Home in each Balance drawer and is current on its own page', () => {
    const found = [];
    for (const file of pages) {
        const drawer = read(file).match(/<dialog[^>]*class="balance-menu-drawer"[\s\S]*?<\/dialog>/)?.[0];
        if (!drawer) continue;
        found.push(file);
        assert.equal(links(drawer), 1, file);
        assert.match(drawer, />Home<\/a>\s*<a href="\/level-up"[^>]*>Level Up Challenge<\/a>/, file);
        assert.equal(/href="\/level-up" aria-current="page"/.test(drawer), file === 'level-up.html', file);
        assert.match(read(file), /site-navigation\.js\?v=20261229-challenge/, file);
    }
    assert.ok(found.includes('level-up.html') && found.includes('bio.html') && found.length >= 12);
    assert.match(read('site-navigation.js'), /menuPaths = \['\/bio', '\/level-up', '\/coaching'/);
});

test('resource menus and custom public navigation each expose one direct link', () => {
    for (const file of pages) {
        const html = read(file);
        if (!html.includes('id="navLinks"')) continue;
        const menu = html.match(/<nav\b[\s\S]*?<\/nav>/)[0];
        assert.equal(links(menu), 1, file);
        assert.match(menu, /<button class="nav-toggle"[^>]*aria-controls="navLinks"/, file);
    }
    for (const file of ['learning','personal-training','apps-for-coaches','index','contact']) {
        assert.equal(links(read(file+'.html').match(/<nav\b[\s\S]*?<\/nav>/)[0]), 1, file);
    }
    for (const file of ['bio','balance','coaching','clients','learning','personal-training','journey','account','privacy','terms']) {
        assert.equal(links(read(file+'.html').match(/<footer\b[\s\S]*?<\/footer>/)[0]), 1, file);
    }
});
