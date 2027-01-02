(() => {
  function setTheme(value) {
    document.documentElement.dataset.theme = value;
    document.querySelector('meta[name=theme-color]').content = value === 'dark' ? '#151512' : '#faf7ef';
    document
      .querySelectorAll('.theme button')
      .forEach((b) => b.setAttribute('aria-pressed', b.value === value));
    try {
      localStorage.setItem('balance.coaching.theme', value);
    } catch {}
  }
  let preferred = 'light';
  try {
    if (localStorage.getItem('balance.coaching.theme') === 'dark') preferred = 'dark';
  } catch {}

  const ui = document.querySelector('.goal-ui'),
    cards = ui.querySelector('#cards'),
    terms = ui.querySelector('#terms'),
    sheet = ui.querySelector('#sheet'),
    tag = ui.querySelector('#tag');
  setTheme(preferred);
  const incoming = new URLSearchParams(location.search);
  const practice = incoming.has('practice');
  const tiers = ['local', 'voice', 'zoom'],
    fragments = ['face-to-face', 'online', 'zoom'];
  const styles = ['first-five', 'last-five', 'add-five', 'stability'];
  const learnKeys = ['none', 'weekly', 'upfront', 'call'];
  const aliases = {
    'zoom-pt': 'zoom',
    'programming-nutrition': 'online',
    'ongoing-coaching': 'online',
    'online-foundation': 'online',
  };
  if (practice) {
    ui.querySelector('h1').textContent = 'Preview packages · No charge';
    document.querySelectorAll('.offer-panel,.pt-mri a').forEach((node) => node.remove());
  }
  const modes = ['Face-to-face', 'Online', 'Zoom'],
    goals = [
      [
        'Your First Five',
        'New to training? Build a routine that fits your week, then work towards losing your first 5 kg.',
        'M3 21h6v-6h6V9h6V3',
      ],
      [
        'Your Last Five',
        'Already training and ready to get into the best shape of your life? Work towards losing your last 5 kg.',
        'M21 12a9 9 0 1 1-9-9 M17 12a5 5 0 1 1-5-5 M12 12L21 3m-5 0h5v5',
      ],
      [
        'Add Five',
        'Want more muscle? Progress your lifts and build eating habits that support a 5 kg weight gain goal.',
        'M2 12h20M5 7v10M8 4v16M16 4v16M19 7v10',
      ],
      [
        'Balance & Stability',
        'Build leg strength and confidence on stairs and uneven ground. Includes its own stability track.',
        'M2 12h20M7 20l5-8 5 8zM16 6a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
      ],
    ];
  let mode = 0,
    rate;
  const dlg = ui.querySelector('dialog'),
    nav = ui.querySelector('nav');
  nav.innerHTML = modes
    .map(
      (m, i) =>
        `<button id="${fragments[i]}" data-mode="${i}" data-track="cta_click" data-cta="coaching_select_${fragments[i]}">${m}</button>`,
    )
    .join('');
  const picks = Array.from({ length: 3 }, () => goals.map(() => ({ extra: 0, learn: 0, program: 0 })));
  const programIds = ['', 'glutes', 'strength'];
  const programs = ['Match at onboarding', 'Women’s Glutes & Core', 'Men’s Strength & Muscle'];
  const plansLearn = [
    'No Learn upgrade',
    'A$30/week · Check-in',
    'A$249 upfront · Check-in',
    'A$90/week · Guided lesson',
  ];
  const money = (x) => 'A$' + x.toLocaleString('en-AU');
  function prices(k) {
    const { extra, learn } = picks[mode][k],
      w = rate + 90 * extra + [0, 30, 0, 90][learn],
      a = 99 + (learn === 2 ? 249 : 0);
    return (
      '<strong>' +
      money(w) +
      '</strong> / week<br>' +
      money(w + a) +
      ' initially · ' +
      money(12 * w + a) +
      ' minimum total'
    );
  }
  function options(k, key) {
    const list =
      key === 'program'
        ? programs
        : key === 'learn'
          ? plansLearn
          : ['None · 1 included', ...[1, 2, 3, 4].map((n) => '+' + n + ' · ' + (n + 1) + ' sessions/week')];
    return (
      '<select aria-label="' +
      (key === 'program'
        ? 'Training program'
        : key === 'learn'
          ? 'Balance Learn option'
          : 'Extra weekly sessions') +
      '" data-key="' +
      key +
      '" data-card="' +
      k +
      '" autocomplete="off">' +
      list
        .map(
          (txt, n) =>
            '<option value="' +
            n +
            '" ' +
            (picks[mode][k][key] === n ? 'selected' : '') +
            '>' +
            txt +
            '</option>',
        )
        .join('') +
      '</select>' +
      (key === 'learn'
        ? '<span class="call-note">A weekly one-hour call with your coach for a guided lesson.</span>'
        : '')
    );
  }
  function caption(k, key) {
    const n = picks[mode][k][key];
    if (key === 'program') return n ? programs[n] : 'Pick your program';
    if (key === 'extra') return n ? n + 1 + ' sessions/week · +A$' + n * 90 : 'Add a session';
    return n ? 'Balance Learn · ' + ['', 'A$30/wk', 'A$249 once', 'A$90/wk'][n] : 'Add Balance Learn';
  }
  function chooser(k, key) {
    return (
      '<div class="addon ' +
      key +
      '"><button aria-expanded="false" aria-controls="' +
      key +
      k +
      '" data-chooser>' +
      caption(k, key) +
      '</button><div hidden id="' +
      key +
      k +
      '">' +
      (key === 'program'
        ? 'Choose your training focus or we’ll match you during onboarding.'
        : key === 'extra'
          ? 'One included. Add up to four 45-minute sessions at A$90 each per week.'
          : 'Explore how habits form, why motivation changes, and how to restart after a busy week.') +
      options(k, key) +
      '</div></div>'
    );
  }
  function toggleChoice(b) {
    const panel = b.nextElementSibling;
    panel.hidden = !panel.hidden;
    b.setAttribute('aria-expanded', !panel.hidden);
    if (!panel.hidden) panel.scrollIntoView({ block: 'nearest' });
  }
  function update(k, el) {
    const key = el.dataset.key,
      card = cards.children[k];
    if (key === 'program') {
      // A goal's training focus can follow the client between delivery formats.
      for (const format of picks) format[k].program = Number(el.value);
    } else {
      picks[mode][k][key] = Number(el.value);
    }
    card.querySelector('.' + key + ' button').textContent = caption(k, key);
    card.querySelector('.' + key + ' select').value = el.value;
    card.querySelector('.pt-rate').innerHTML = prices(k);
    agreementLink(k);
  }
  function render(i) {
    mode = i;
    rate = i === 1 ? 75 : 125;
    document
      .querySelectorAll('.offer-panel')
      .forEach((panel) => (panel.hidden = panel.dataset.format !== fragments[i]));
    Array.from(nav.children).forEach((b, k) => b.setAttribute('aria-pressed', i === k));
    terms.textContent =
      (i === 0 ? 'Snap Fitness Tweed South' : i === 1 ? 'Train on your schedule' : 'Live PT on Zoom') +
      ' · 12 weekly payments minimum · A$99 onboarding included in initial payment with week one' +
      (i === 1 ? '' : ' · Extra 45-min sessions A$90/week each');
    cards.innerHTML = goals
      .map(
        (
          [name, desc, path],
          k,
        ) => `<section><svg viewBox="0 0 24 24" fill=none stroke=currentColor stroke-width=1.8 stroke-linejoin=round stroke-linecap=round aria-hidden=true><path d="${path}"/></svg><h2>${name}</h2><p>${desc}</p>
<button class=sample data-sample="${k}">See how we do it ↗</button>
<div class=pt-rate aria-live=polite>${prices(k)}</div>
<details><summary>What’s included each week</summary><ul>${i === 1 ? '' : '<li>One 65-minute session with a 20-minute accountability check-in followed by 45 minutes of PT</li>'}<li>${i ? 'Weekly personalised training program and meal plan' : 'Training program'}</li>${i === 1 ? '' : '<li>Calorie-tracking support</li>'}<li>Voice-note review from Shannon</li><li>Balance app access</li></ul></details>
${i === 1 ? '' : chooser(k, 'extra')}${k === 3 ? '<div class="addon program"><button data-chooser aria-expanded="false" aria-controls="program3">Balance &amp; Stability</button><div hidden id="program3">This goal includes its own program for strength, steadiness and confidence.</div></div>' : chooser(k, 'program')}${chooser(k, 'learn')}
<a class=pt-sign data-book="${k}">Review &amp; Sign</a></section>`,
      )
      .join('');
    styles.forEach((_, k) => agreementLink(k));
  }
  function show(k, label, html) {
    tag.textContent = label;
    sheet.innerHTML = '<h2 id=title>' + goals[k][0] + '</h2>' + html;
    dlg.showModal();
    dlg.scrollTop = 0;
  }
  const plans = [
    [
      'I want to lose my first 5 kg and feel at home in the gym.',
      'Changing shifts and trying to change everything at once.',
      `Show up for one workout|Tuesday after work worked.
Repeat that one session|Swapped to Friday after a late shift.
Try a second workout on my own|I managed 20 minutes.
Repeat both sessions|Both done with a shorter second session.
Try a third workout|Only two fit. I’ll try Saturday next.
Repeat three workouts|Saturday morning made the difference.
Log meals for one day|I noticed I often skip lunch.
Repeat one day of logging|Packed lunch before my shift.
Log three days|Two done. I forgot Sunday.
Try three days again|A reminder after dinner helped.
Try five days if useful|Four felt manageable.
Choose a routine I can keep|Three workouts and three diary days suit me.`,
      'I’m training consistently. We’ll review the weight trend together and keep the routine that worked before adding anything else.',
    ],
    [
      'I train four days a week and want to lose my last 5 kg while keeping my strength.',
      'Weekend meals vary and I often change my plan after one weigh-in.',
      `Baseline 1 · Record normal meals and training|Four lifts logged. Weekend notes missing.
Baseline 2 · Include the weekend and compare averages|Weight stable. Lunches varied on days off.
Plan Saturday lunch and review the trend|Lunch worked. My lifts stayed steady.
Keep lunch and compare weekly averages|Trend edged down. No change needed.
Review energy before evening lifts|I felt flat after late meetings.
Move my snack nearer training|Better energy and the same reps.
Review weekend hunger|Sunday was harder after an early breakfast.
Plan a Sunday afternoon snack|Less hungry at dinner. Strength stable.
Compare two weeks of progress|Trend held steady during travel.
Try a short walk after lunch|Three walks fit my work week.
Review lifts and energy before changing meals|Reps held and the trend moved again.
Review averages and choose what to maintain|Weekend planning was the biggest help.`,
      'My lifts held steady. We’ll compare the two baseline weeks with the final two and decide whether to maintain or keep working towards the goal.',
    ],
    [
      'I want to build muscle and work towards gaining 5 kg while improving my lifts.',
      'I miss meals at work and rarely record my sets.',
      `Baseline 1 · Record usual food and working sets|Logged all lifts but missed two lunches.
Baseline 2 · Compare weight averages and reps|Weight steady. My row stayed at eight reps.
Pack lunch for work and review intake|Four lunches packed. Weight steady.
Add a regular afternoon snack|More energy for training.
Review weight trend and row technique|Trend edged up. Eight reps felt easier.
Try one more clean rep on rows|Nine on the first set.
Review recovery and appetite|Sleep dipped. We held loads steady.
Repeat the same loads after a quieter week|Nine reps across all row sets.
Compare two weeks of weight and training|Weight level. Lunches still consistent.
Try a bigger breakfast on workdays|Easier than adding another snack.
Review the trend and repeat my best sets|Weight rose slightly and rows felt strong.
Compare key lifts and review the next block|More reps on rows and presses.`,
      'My lifts improved. We’ll review my average weight, appetite and recovery before changing portions or loads again.',
    ],
    [
      'I want to take the stairs and walk on uneven paths with more confidence.',
      'I avoid steps when I’m tired and find long sessions hard to fit in.',
      `Choose a familiar step with my coach|I used the rail.
Repeat supported step-ups|My left side felt less sure.
Practise an even pace|Slowing down helped.
Review a familiar staircase|I took fewer pauses.
Try supported weight shifts|Short sets felt best.
Review confidence on each side|I still preferred the rail.
Repeat controlled step-ups|I felt more even.
Try a short familiar path with support|I paused at the kerb.
Review the kerb with my coach|A slower approach helped.
Repeat the same path|I felt more confident.
Practise stairs at my usual pace|I used the rail comfortably.
Revisit the first step and compare|Both sides felt steadier.`,
      'I feel more confident on familiar steps. We’ll choose the next walking goal together.',
    ],
  ];
  function sample(k) {
    let [goal, barrier, rows, end] = plans[k];
    show(
      k,
      'Fictional example · 12 weeks',
      `<p><b>Personal goal</b> · ${goal}</p><p><b>Obstacles</b> · ${barrier}</p><p>${k === 0 ? (mode === 1 ? 'Train independently with weekly voice feedback.' : 'One coached workout each week. The others are on your own.') + ' Repeat a step whenever you need to.' : 'Each week we review what happened and adapt the next goal.'}</p><table><thead><tr><th>Week</th><th>My goal for the week</th><th>How it went</th></tr></thead><tbody>${rows
        .split('\n')
        .map((r, i) => '<tr><td>' + (i + 1) + '</td><td>' + r.replace('|', '</td><td>') + '</td></tr>')
        .join(
          '',
        )}</tbody></table><b>12-week checkpoint</b><p>${end}</p><button class=pt-sign data-close>Back to packages</button>`,
    );
  }

  // One validated identifier travels through the existing calendar, agreement and checkout.
  const [incomingGoal, incomingTrack] = (incoming.get('style') || '').split('_');
  const editIndex = styles.indexOf(incomingGoal);
  const editMode = tiers.indexOf(incoming.get('tier'));
  // Legacy links carry a training track, so let the client choose a goal without losing their extras.
  const legacyTrack = ['glutes', 'strength'].includes(incoming.get('style'));
  const matchesEdit = (i, k) => i === editMode && (legacyTrack || k === editIndex);
  function agreementLink(k) {
    const { extra, learn } = picks[mode][k];
    const link = cards.children[k].querySelector('.pt-sign');
    const url = new URL('/coaching-agreement.html', location.origin);
    const editing = matchesEdit(mode, k);
    url.searchParams.set('tier', tiers[mode]);
    const trackId = k === 3 ? '' : programIds[picks[mode][k].program];
    url.searchParams.set('style', styles[k] + (trackId ? '_' + trackId : ''));
    if (extra) url.searchParams.set('extras', extra);
    if (learn) url.searchParams.set('learn', learnKeys[learn]);
    if (practice) url.searchParams.set('practice', '1');
    if (editing && incoming.get('guest') === '1') url.searchParams.set('guest', '1');
    if (editing && learn === 3 && incoming.get('call')) url.searchParams.set('call', incoming.get('call'));
    if ((editing || (!incoming.has('tier') && mode === 0)) && mode !== 1 && incoming.get('times'))
      url.searchParams.set(
        'times',
        incoming
          .get('times')
          .split(',')
          .slice(0, extra + 1)
          .join(','),
      );
    link.href = url.href;
    link.textContent = practice ? 'Preview & sign · No charge' : 'Review & Sign';
  }
  tiers.forEach((tier, i) =>
    picks[i].forEach((pick, k) => {
      const editing = matchesEdit(i, k);
      const n = incoming.get(editing ? 'extras' : tier + '_extras');
      if (i !== 1 && /^[1-4]$/.test(n)) pick.extra = Number(n);
      if ((legacyTrack || k === editIndex) && k !== 3) pick.program = Math.max(0, programIds.indexOf(incomingTrack || incomingGoal));
      if (editing) pick.learn = Math.max(0, learnKeys.indexOf(incoming.get('learn')));
    }),
  );
  function selectFromUrl() {
    const hash = location.hash.slice(1);
    const index = fragments.indexOf(Object.hasOwn(aliases, hash) ? aliases[hash] : hash);
    render(index < 0 ? Math.max(0, editMode) : index);
    if (hash === 'online-foundation' || hash === 'foundation')
      cards.querySelector('.sample').scrollIntoView({ block: 'center' });
  }
  ui.addEventListener('click', (event) => {
    const b = event.target.closest('button');
    if (!b) return;
    if (b.closest('.theme')) setTheme(b.value);
    if (b.hasAttribute('data-mode')) {
      const hash = '#' + fragments[b.dataset.mode];
      if (location.hash !== hash) history.pushState(null, '', hash);
      selectFromUrl();
    }
    if (b.hasAttribute('data-chooser')) toggleChoice(b);
    if (b.hasAttribute('data-sample')) sample(Number(b.dataset.sample));
    if (b.hasAttribute('data-close')) dlg.close();
  });
  ui.addEventListener('change', (event) => {
    if (event.target.matches('select[data-card]')) update(Number(event.target.dataset.card), event.target);
  });
  for (const week of document.querySelectorAll('.learn-outline details')) {
    week.addEventListener('toggle', () => {
      if (week.open) week.querySelector('summary').scrollIntoView({ block: 'start' });
    });
  }
  window.addEventListener('popstate', selectFromUrl);
  window.addEventListener('hashchange', selectFromUrl);
  selectFromUrl();
  document.documentElement.classList.add('packages-ready');
  if (editIndex >= 0 && mode === editMode) cards.children[editIndex].scrollIntoView({ block: 'center' });
})();
// Keep the poster still for reduced motion and leave playback controls available.
const lectureClip = document.querySelector('.pt-mri video');
if (lectureClip && 'IntersectionObserver' in window) {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const visibility = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) lectureClip.pause();
    else if (!reducedMotion.matches) lectureClip.play().catch(() => {});
  });
  visibility.observe(lectureClip);
  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) lectureClip.pause();
  });
}
