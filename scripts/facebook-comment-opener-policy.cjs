'use strict';

const { createHash } = require('node:crypto');

const PROFILE_HOSTS = new Set(['www.facebook.com', 'facebook.com', 'm.facebook.com']);
const THREAD_HOSTS = new Set([...PROFILE_HOSTS, 'www.messenger.com', 'messenger.com']);
const NATIVE_ID = /^\d{1,70}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const THREAD = /^\/(?:messages\/(?:e2ee\/)?t|t)\/(\d{1,70})\/?$/;

function parseNative(value, hosts) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && hosts.has(url.hostname) && !url.port &&
      !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function profileIdentity(value) {
  const url = parseNative(value, PROFILE_HOSTS);
  if (!url) return null;
  const path = url.pathname.replace(/\/$/, '').toLowerCase();
  const ids = url.searchParams.getAll('id');
  if (path === '/profile.php') return ids.length === 1 && NATIVE_ID.test(ids[0]) ? 'id:' + ids[0] : null;
  const person = path.match(/^\/people\/[^/]+\/(\d{1,70})$/);
  if (person) return 'id:' + person[1];
  if (/^\/[a-z0-9.]+$/.test(path) && !['/shazbirch', '/messages', '/groups', '/me'].includes(path)) {
    return NATIVE_ID.test(path.slice(1)) ? 'id:' + path.slice(1) : 'handle:' + path.slice(1);
  }
  return null;
}

function threadIdentity(value) {
  return parseNative(value, THREAD_HOSTS)?.pathname.match(THREAD)?.[1] ?? null;
}

function sameRecipient(first, second) {
  const left = profileIdentity(first.recipient);
  const thread = threadIdentity(first.thread);
  return Boolean((left && left === profileIdentity(second.recipient)) ||
    (thread && thread === threadIdentity(second.thread)));
}

function exactPostBinding(comment) {
  const url = parseNative(comment.permalink, PROFILE_HOSTS);
  if (!url || !NATIVE_ID.test(comment.id) || typeof comment.post_id !== 'string') return false;
  const roots = url.searchParams.getAll('comment_id');
  const replies = url.searchParams.getAll('reply_comment_id');
  if (roots.length !== 1 || !NATIVE_ID.test(roots[0]) || replies.length > 1 || (replies[0] ?? roots[0]) !== comment.id) return false;
  const path = url.pathname.replace(/\/$/, '');
  const groupPost = path.match(/^\/groups\/(\d+)\/(?:posts|permalink)\/(\d+)$/);
  const groupAlias = path.match(/^\/groups\/(\d+)$/);
  const personal = path.match(/^\/shazbirch\/posts\/([a-zA-Z0-9]{1,160})$/i);
  if (groupPost) return groupPost[1] === comment.group_id && groupPost[2] === comment.post_id;
  if (groupAlias) return groupAlias[1] === comment.group_id && NATIVE_ID.test(comment.post_id) &&
    url.searchParams.getAll('multi_permalinks').join(',') === comment.post_id;
  return Boolean(personal && !comment.group_id && personal[1] === comment.post_id);
}

function verifyCommentSource(data, now) {
  const comment = data.comment_source;
  const person = profileIdentity(data.recipient);
  const thread = threadIdentity(data.thread);
  const age = now - Date.parse(comment?.verified_at);
  if (!comment || !person || !thread || person !== profileIdentity(comment.author) ||
      !exactPostBinding(comment) || data.source_id !== 'facebook:comment:' + comment.id ||
      !SHA256.test(comment.text_sha256) || !(age >= -5000 && age <= 90_000) ||
      comment.own_post_verified !== true || comment.public_route !== 'messenger' ||
      (comment.group_id && comment.group_private_contact_clear !== true)) {
    throw Error('Exact current own-post comment and verified Messenger identity required');
  }
  if (data.history_reviewed !== true || data.identity_verified !== true ||
      data.holds_checked !== true || data.business_enquiry !== true ||
      data.empty_thread_verified !== true || data.preceding_outbound !== null ||
      !Array.isArray(data.inbound) || data.inbound.length !== 0) {
    throw Error('First-contact reservation requires a verified empty Messenger thread');
  }
  return createHash('sha256').update(JSON.stringify({
    kind: 'facebook_own_post_comment', source: data.source_id, person, thread,
    post: comment.post_id, group: comment.group_id ?? null, text: comment.text_sha256,
  })).digest('hex');
}

function assertNoEarlierContact(state, legacy, data, exceptId) {
  const actions = [...state.actions, ...legacy.actions].filter(action => action.id !== exceptId);
  const duplicateSource = actions.some(action => action.source_id === data.source_id);
  const otherContact = actions.some(action => sameRecipient(action, data) &&
    ['confirmed', 'verified_sent', 'reserved', 'activated', 'uncertain'].includes(action.status));
  if (duplicateSource || otherContact) throw Error('Prior Messenger source or contact requires reconciliation');
}

module.exports = { assertNoEarlierContact, sameRecipient, verifyCommentSource };
