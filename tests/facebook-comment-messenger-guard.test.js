const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { operate, draftPreflight } = require('../scripts/community-messenger-guard.cjs');

const now = Date.parse('2026-12-12T21:00:00Z');
function evidence() {
  return {
    account: 'shazbirch', recipient: 'https://www.facebook.com/profile.php?id=22111',
    thread: 'https://www.facebook.com/messages/e2ee/t/33333', source_id: 'facebook:comment:12345',
    evidence_ref: 'native-fixture', reviewed_at: new Date(now).toISOString(), folder: 'comment_entry',
    identity_verified: true, history_reviewed: true, holds_checked: true, business_enquiry: true,
    empty_thread_verified: true, inbound: [], preceding_outbound: null, final_text: 'Thanks for your comment.',
    comment_source: {
      id: '12345', post_id: '34567', author: 'https://www.facebook.com/people/Fixture/22111',
      permalink: 'https://www.facebook.com/shazbirch/posts/34567?comment_id=12345',
      text_sha256: 'f'.repeat(64), verified_at: new Date(now).toISOString(),
      own_post_verified: true, public_route: 'messenger',
    },
  };
}

function sandbox(t, state = {actions: [], holds: []}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'facebook-comment-'));
  const root = path.join(folder, 'primary');
  const legacyRoot = path.join(folder, 'legacy');
  for (const [directory, ledger] of [[root, state], [legacyRoot, {actions: [], holds: []}]]) {
    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, 'state.json'), JSON.stringify(ledger));
  }
  t.after(() => {
    for (const directory of [root, legacyRoot]) {
      for (const name of ['state.json', 'journal.jsonl']) {
        const file = path.join(directory, name);
        if (fs.existsSync(file)) fs.unlinkSync(file);
      }
      fs.rmdirSync(directory);
    }
    fs.rmdirSync(folder);
  });
  const lease = {operate(directory, command, token, timestamp, lane) {
    if (directory !== legacyRoot || command !== 'check' || token !== 'fixture-owner' || lane !== 'community_messenger') {
      throw Error('Wrong owner');
    }
  }};
  return {root, legacyRoot, run: (command, data, token = 'fixture-owner') =>
    operate({root, legacyRoot, lease, token, command, data, now})};
}

test('same owner reserves and activates once, then reads back the canonical opener', (t) => {
  const fixture = sandbox(t);
  const data = evidence();
  const draft = draftPreflight({...fixture, data, now});
  assert.throws(() => fixture.run('reserve', data, 'foreign-owner'), /Wrong owner/);
  const reserved = fixture.run('reserve', data);
  assert.equal(reserved.source_hash, draft.source_hash);
  assert.throws(() => fixture.run('reserve', data), /Unresolved|Prior/);
  assert.throws(() => fixture.run('activate', {...data, id: reserved.id, final_text: 'Changed'}), /changed/);
  assert.equal(fixture.run('activate', {...data, id: reserved.id}).one_native_send_only, true);
  assert.throws(() => fixture.run('activate', {...data, id: reserved.id}), /unused reservation/);
  assert.throws(() => fixture.run('confirm', {...data, id: reserved.id, outbound_id: 'new-out'}), /proof required/);
  fixture.run('confirm', {...data, id: reserved.id, outbound_id: 'new-out', native_reload_verified: true});
  assert.deepEqual(fixture.run('receipt', {id: reserved.id}),
    {id: reserved.id, outbound_id: 'new-out', status: 'confirmed'});
  assert.throws(() => fixture.run('reserve', data), /Prior Messenger/);
});

test('existing contact and uncertain sends prevent a new opener across native aliases', (t) => {
  for (const status of ['confirmed', 'activated', 'uncertain']) {
    const fixture = sandbox(t, {holds: [], actions: [{id: 'existing', status, source_id: 'inbound',
      recipient: 'https://www.facebook.com/people/Fixture/22111', thread: 'https://www.messenger.com/t/33333'}]});
    assert.throws(() => fixture.run('reserve', evidence()), /Unresolved|Prior/);
  }
});

test('holds, fresh source, private disposition and empty native history are independent gates', (t) => {
  const fixture = sandbox(t);
  for (const details of [{empty_thread_verified: false}, {inbound: [{text: 'New inbound'}]}]) {
    assert.throws(() => fixture.run('reserve', {...evidence(), ...details}), /empty/);
  }
  for (const details of [
    {public_route: 'public_review'}, {own_post_verified: false}, {id: '12346'},
    {verified_at: '2026-12-12T20:00:00Z'}, {author: 'https://www.facebook.com/profile.php?id=99999'},
  ]) {
    const data = evidence();
    assert.throws(() => fixture.run('reserve', {...data, comment_source: {...data.comment_source, ...details}}),
      /current own-post/);
  }
});

test('an actual inbound turn can still continue a verified comment-led thread', (t) => {
  const original = evidence();
  const fixture = sandbox(t, {holds: [], actions: [
    {id: 'prior', status: 'confirmed', source_id: original.source_id, recipient: original.recipient, thread: original.thread},
  ]});
  const {comment_source, ...reply} = original;
  reply.source_id = 'native-inbound';
  reply.latest_inbound_unanswered = true;
  reply.inbound = [{sender: 'Fixture', time: 'today', text: 'I want to start next week'}];
  assert.equal(fixture.run('reserve', reply).status, 'reserved');
});
