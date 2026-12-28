// Keep the labels aligned with the server's capped daily category keys.
// Only the authenticated RPC can supply ticks. The public guide shows a preview.
(function (root) {
    const actions = [
        ['meals', 'Log meals', 3, '+1 each'],
        ['workouts', 'Log a workout', 4],
        ['nutrition', 'Hit nutrition targets', 2],
        ['wearables', 'Sync 10,000 steps', 2],
        ['learning', 'Ace a quiz or course lesson', 2],
        ['weigh_ins', 'Log a weigh-in', 1],
        ['diary', 'Fill in your fitness diary', 1],
        ['mood', 'Log all three moods', 1],
        ['social', 'Share a Feed photo', 2],
        ['progress_photos', 'Save private check-in photos', 2]
    ];

    function model(data) {
        const active = data.state === 'active';
        const points = data.earned;
        if (active && (!data.joined || !points || typeof points !== 'object' || Array.isArray(points) ||
            !Number.isInteger(data.moods) || data.moods < 0 || data.moods > 3)) throw Error('Missing progress');
        let daily = 0;
        const rows = actions.map(([key, label, cap, award]) => {
            const weekly = key === 'progress_photos';
            const n = active ? (points[key] ?? 0) : 0;
            if (!Number.isInteger(n) || n < 0 || n > cap) throw Error('Invalid progress');
            if (!weekly) daily += n;
            const done = active && n === cap;
            let hint = '';
            if (key === 'meals') hint = active ? n + '/3' : 'up to 3';
            if (key === 'mood' && active) hint = data.moods + '/3';
            if (key === 'wearables' && !done) hint = 'Phone or wearable';
            if (key === 'social') {
                if (n === 1) {
                    label = 'Share a Feed photo';
                    hint = '1/2 earned';
                    award = '+1';
                } else if (!done) {
                    hint = 'or +1 for other social activity';
                }
            }
            return {key, label, weekly, done, hint, award:award || '+' + cap};
        });
        let message;
        switch (data.state) {
            case 'active': {
                const next = rows.find(row => !row.done);
                message = daily + '/18 XP today · Brisbane time';
                if (!next) message += ' · All done';
                else {
                    next.next = true;
                    if (next.key === 'meals' && points.meals) next.label = 'Log another meal';
                }
                break;
            }
            case 'preview': {
                if (!data.starts) throw Error('Missing start date');
                const date = new Date(data.starts + 'T00:00:00+10:00');
                const start = date.toLocaleDateString('en-AU', {day:'numeric',month:'short',timeZone:'Australia/Brisbane'});
                message = 'Preview · ' + (data.joined ? 'You’re in. ' : 'Join to take part. ') +
                    'Scoring starts ' + start + ' (Brisbane).';
                break;
            }
            case 'unjoined': message = 'Preview · Join the challenge to start earning points.'; break;
            case 'ended': message = 'This challenge has ended. Scoring is closed.'; break;
            case 'public': message = 'Preview · Open How to Earn XP on Home to see your progress.'; break;
            case 'loading': message = 'Checking your progress…'; break;
            default: message = 'Progress unavailable. These are the activity values only.';
        }
        return {rows, message, active};
    }

    function render(container, data) {
        const {rows, message, active} = model(data);
        const status = container.querySelector('[data-today-status]');
        status.textContent = message;
        container.querySelector('[data-today-retry]').hidden = data.state !== 'error';
        const list = container.querySelector('[data-today-rows]');
        // Row labels, hints and amounts come only from local constants and validated integers.
        list.innerHTML = rows.map(row => {
            const flag = row.done ? 'done' : row.next ? 'next' : active ? 'todo' : 'preview';
            const mark = row.done ? '✓' : row.next ? '→' : '';
            return (row.weekly ? '<h4>This week · Mon–Sun</h4>' : '') +
                `<div class="xp-task" data-progress="${flag}">
                    <span class="xp-mark" aria-hidden="true">${mark}</span>
                    <span>${row.done ? '<span class="xp-sr">Completed </span>' : row.next ? '<b>Next</b> ' : ''}${row.label}${row.hint ? ' <small>' + row.hint + '</small>' : ''}</span>
                    <strong>${row.award}</strong>
                </div>`;
        }).join('');
    }
    root.LevelUpToday = {model, render};
})(typeof window === 'undefined' ? module.exports : window);
