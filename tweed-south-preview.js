'use strict';
const selected = new URLSearchParams(location.search).get('option');
const selectedDemo = selected === 'call' ? 'call' : selected === 'session' ? 'pt' : '';
document.querySelectorAll('[data-demo]').forEach(panel => {
  if (panel.dataset.demo === selectedDemo) panel.open = true;
  const fields = [...panel.querySelectorAll('select')];
  const output = panel.querySelector('output');
  const review = () => {
    const times = fields.map(field => field.value);
    if (times.some(time => !time)) return 'Choose an example time for each appointment.';
    if (new Set(times).size !== times.length) return 'Choose two different appointment times.';
    return panel.dataset.demo === 'pt'
      ? 'Example: ' + times.join(' and ') + ' NSW time. Total: A$75 once. No appointment or payment has been made.'
      : 'Example: ' + times[0] + ' NSW time. Total: A$0. No call has been booked.';
  };
  panel.querySelector('button').addEventListener('click', () => { output.textContent = review(); });
  fields.forEach(field => field.addEventListener('change', () => { output.textContent = ''; }));
});
