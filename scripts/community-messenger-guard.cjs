const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { assertNoEarlierContact, sameRecipient, verifyCommentSource } = require('./facebook-comment-opener-policy.cjs');

function read(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}
function required(data, keys) {
  for (const key of keys) if (typeof data[key] !== 'string' || !data[key].trim()) throw Error(`Missing ${key}`);
}
function normalized(value) {
  if (!value) return '';
  const u = new URL(value);
  if (!['facebook.com','www.facebook.com','m.facebook.com','messenger.com','www.messenger.com'].includes(u.hostname)) throw Error('Not a native Facebook/Messenger URL');
  u.hash = '';
  for (const key of [...u.searchParams.keys()]) if (key !== 'id') u.searchParams.delete(key);
  return u.toString().replace(/\/$/, '');
}
function sourceHash(data) {
  return crypto.createHash('sha256').update(JSON.stringify({thread:normalized(data.thread), source_id:data.source_id,
    inbound:data.inbound, preceding_outbound:data.preceding_outbound})).digest('hex');
}
function review(data, now, requireFinalText = true) {
  required(data, ['account','recipient','thread','source_id','evidence_ref','reviewed_at','folder']);
  if (requireFinalText) required(data, ['final_text']);
  if (data.account !== 'shazbirch') throw Error('Wrong sender account');
  normalized(data.recipient); normalized(data.thread);
  const age = now - Date.parse(data.reviewed_at);
  if (!Number.isFinite(age) || age < -5000 || age > 90000) throw Error('Native review stale or invalid');
  if (requireFinalText && data.final_text.length > 6000) throw Error('Reply unexpectedly long');
  if (data.comment_source) return verifyCommentSource(data, now);
  for (const key of ['identity_verified','history_reviewed','holds_checked','business_enquiry','latest_inbound_unanswered']) {
    if (data[key] !== true) throw Error(`Required current native review: ${key}`);
  }
  if (!Array.isArray(data.inbound) || !data.inbound.length || data.inbound.some(x => !x || !x.sender || !x.time || typeof x.text !== 'string')) throw Error('Complete native inbound batch required');
  if (!Object.hasOwn(data, 'preceding_outbound')) throw Error('Preceding outbound identity required; null only when verified absent');
  return sourceHash(data);
}
function assertHolds(state, legacy, data, exceptId) {
  const recipient = normalized(data.recipient), thread = normalized(data.thread);
  const matches = item => sameRecipient(item, data) || item.recipient && normalized(item.recipient) === recipient || item.thread && normalized(item.thread) === thread;
  if ([...(state.holds || []), ...(legacy.holds || [])].some(matches)) throw Error('Existing recipient/thread hold');
  if ((legacy.actions || []).some(a => matches(a) && ['reserved','activated','uncertain'].includes(a.status))) throw Error('Unresolved legacy send; no competing reply');
  if (state.actions.some(a => a.id !== exceptId && matches(a) && ['reserved','activated','uncertain'].includes(a.status))) throw Error('Unresolved community reply');
}
function draftPreflight({root, legacyRoot, data, now = Date.now()}) {
  // Draft preparation shares the active guard's validation without reading a sender token or writing any ledger.
  const hash = review(data, now, false);
  const state = read(path.join(root, 'state.json'), null);
  const legacy = read(path.join(legacyRoot, 'state.json'), null);
  if (!Array.isArray(state?.actions) || !Array.isArray(state?.holds) ||
      !Array.isArray(legacy?.actions) || !Array.isArray(legacy?.holds)) throw Error('Required Messenger hold ledgers are incomplete');
  const recipient = normalized(data.recipient), thread = normalized(data.thread);
  if (!recipient.startsWith('https://') || !thread.startsWith('https://')) throw Error('Secure native URLs required');
  assertHolds(state, legacy, data);
  if (data.comment_source) assertNoEarlierContact(state, legacy, data);
  const matches = action => (action.recipient && normalized(action.recipient) === recipient) ||
                            (action.thread && normalized(action.thread) === thread);
  if (state.actions.some(action => matches(action) && action.status === 'uncertain')) throw Error('Unresolved community reply');
  if ([...state.actions, ...legacy.actions].some(action =>
      matches(action) && (action.source_id === data.source_id || action.source_hash === hash))) {
    throw Error('Source already recorded; never resend');
  }
  return {source_hash: hash, draft_review_only: true, send_authorized: false};
}

function operate({root, campaignRoot, legacyRoot, lease, command, token, data = {}, now = Date.now()}) {
  const stateFile = path.join(root,'state.json');
  const state = read(stateFile,{version:1, actions:[], holds:[]});
  if (command === 'status') return {confirmed:state.actions.filter(a=>a.status==='confirmed').length,
    pending:state.actions.filter(a=>['reserved','activated'].includes(a.status)).map(a=>({id:a.id,thread:a.thread,status:a.status})),holds:state.holds.length};
  lease.operate(legacyRoot,'check',token,now,'community_messenger');
  if (command === 'receipt') {
    required(data, ['id']);
    const action = state.actions.find(row => row.id === data.id);
    if (!action) throw Error('No exact Messenger reservation');
    return {id: action.id, status: action.status, outbound_id: action.outbound_id};
  }
  const legacy = read(path.join(legacyRoot,'state.json'),null);
  if (!Array.isArray(legacy?.actions) || !Array.isArray(legacy?.holds) ||
      !Array.isArray(state?.actions) || !Array.isArray(state?.holds)) throw Error('Required Messenger hold ledgers are incomplete');
  let result;
  if (command === 'reserve') {
    const source_hash = review(data,now);
    assertHolds(state,legacy,data);
    if (data.comment_source) assertNoEarlierContact(state, legacy, data);
    if (state.actions.some(a=>a.account===data.account && normalized(a.recipient)===normalized(data.recipient) && a.source_id===data.source_id)) throw Error('Source already recorded; never resend');
    result = {...data,source_hash,id:crypto.randomUUID(),status:'reserved',created_at:new Date(now).toISOString()};
    state.actions.push(result);
  } else if (command === 'activate') {
    required(data,['id']);
    const action = state.actions.find(a=>a.id===data.id);
    if (!action || action.status !== 'reserved') throw Error('No unused reservation');
    const hash = review(data,now);
    if (hash !== action.source_hash || data.final_text !== action.final_text || normalized(data.recipient)!==normalized(action.recipient) || data.account!==action.account) throw Error('Native source, recipient or final text changed');
    assertHolds(state,legacy,data,action.id);
    if (data.comment_source) assertNoEarlierContact(state, legacy, data, action.id);
    action.status='activated'; action.activated_at=new Date(now).toISOString(); result={id:action.id,activated:true,one_native_send_only:true};
  } else if (command === 'confirm') {
    required(data,['id','thread','recipient','account','final_text','outbound_id','evidence_ref']);
    const action=state.actions.find(a=>a.id===data.id);
    if (!action || action.status!=='activated') throw Error('No activated reservation');
    if (data.account!==action.account || normalized(data.recipient)!==normalized(action.recipient) || normalized(data.thread)!==normalized(action.thread) || data.final_text!==action.final_text || data.native_reload_verified!==true) throw Error('Exact saved native delivery proof required');
    if (state.actions.some(item => item.id !== action.id && item.outbound_id === data.outbound_id)) throw Error('Outbound is already recorded');
    action.status='confirmed'; action.outbound_id=data.outbound_id; action.delivery_evidence_ref=data.evidence_ref; action.confirmed_at=new Date(now).toISOString();result={id:action.id,confirmed:true};
  } else if (command === 'cancel') {
    required(data,['id','evidence_ref','reason']); const action=state.actions.find(a=>a.id===data.id);
    if (!action || action.status!=='reserved' || data.proven_not_sent!==true) throw Error('Only proven pre-activation no-send may cancel');
    action.status='cancelled';action.cancel_evidence_ref=data.evidence_ref;result={id:action.id,cancelled:true,source_retained:true};
  } else throw Error('Unknown command');
  fs.mkdirSync(root,{recursive:true});
  const temp=stateFile+'.'+crypto.randomUUID()+'.tmp';
  fs.writeFileSync(temp,JSON.stringify(state));fs.renameSync(temp,stateFile);
  fs.appendFileSync(path.join(root,'journal.jsonl'),JSON.stringify({at:new Date(now).toISOString(),command,id:result.id,evidence_ref:data.evidence_ref})+'\n');
  return command==='reserve'?{id:result.id,status:result.status,source_hash:result.source_hash}:result;
}
if (require.main === module) {
  const campaignRoot=__dirname,legacyRoot=path.join(require('node:os').homedir(),'.codex','facebook-personal-outreach');
  try {
    const data=process.argv[4]?read(process.argv[4],null):{};
    console.log(JSON.stringify(operate({root:path.join(campaignRoot,'community-messenger'),campaignRoot,legacyRoot,
      lease:require(path.join(campaignRoot,'community-lease.cjs')),command:process.argv[2],token:process.argv[3],data})));
  } catch(error) { console.error(error.message);process.exitCode=1; }
}
module.exports={operate,sourceHash,draftPreflight};
