const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const file = path.join(__dirname, '..', 'netlify', 'functions', 'send-dm-notification.js');
const code = fs.readFileSync(file, 'utf8');

const moduleSandbox = { exports: {} };
const sandbox = {
    module: moduleSandbox,
    exports: moduleSandbox.exports,
    require(id) {
        if (id === 'web-push') return { setVapidDetails() {}, sendNotification() {} };
        if (id === 'crypto') return require('crypto');
        if (id === './_lib/client-context') return { normalizeCoachDraftText: value => String(value || '') };
        if (id === './_lib/firebase-service-account') return { loadFirebaseServiceAccount: async () => null };
        if (id === './_lib/ig-dispatch-approval-token') return require('../netlify/functions/_lib/ig-dispatch-approval-token');
        if (id === './_lib/business-scorecard-token') return require('../netlify/functions/_lib/business-scorecard-token');
        return require(id);
    },
    console: { log() {}, warn() {}, error() {} },
    process: { env: { SUPABASE_SERVICE_ROLE_KEY: 'test-service-secret' } },
    Buffer,
};
sandbox.global = sandbox;

vm.runInNewContext(code, sandbox, { filename: file });

const {
    isAllowedAdminPhonePush,
    isValidDispatcherApprovalPush,
    isValidBusinessScorecardPush,
    isNativeDataOnlyType,
} = sandbox.module.exports.__test;
const {
    createApprovalToken,
    verifyApprovalToken,
} = require('../netlify/functions/_lib/ig-dispatch-approval-token');
const { createScorecardToken } = require('../netlify/functions/_lib/business-scorecard-token');

const dispatcherApprovalPayload = {
    actionType: 'ig_dispatch_approval_batch',
    batchId: 'balance-ig-approval-20260821T0130Z',
    batchVersion: 6,
    batchSize: 30,
    messageText: '30 reviewed Instagram actions are ready for approval.',
};

assert.strictEqual(isValidDispatcherApprovalPush(dispatcherApprovalPayload), true);
assert.strictEqual(
    isNativeDataOnlyType('dispatcher_approval_ready'),
    false,
    'dispatcher approvals need a visible notification+data fallback for older installed builds'
);
assert.strictEqual(isNativeDataOnlyType('coach_draft_ready'), true);
assert.strictEqual(isNativeDataOnlyType('dm_message'), false);

const tokenIdentity = {
    batchId: dispatcherApprovalPayload.batchId,
    batchVersion: dispatcherApprovalPayload.batchVersion,
    recipientId: '11111111-1111-4111-8111-111111111111',
};
const approvalToken = createApprovalToken(tokenIdentity, 'test-service-secret');
assert.match(approvalToken, /^[0-9a-f]{64}$/);
assert.strictEqual(verifyApprovalToken(tokenIdentity, approvalToken, 'test-service-secret'), true);
assert.strictEqual(verifyApprovalToken({ ...tokenIdentity, batchVersion: 7 }, approvalToken, 'test-service-secret'), false);

assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'dispatcher_approval_ready',
        alert: null,
        payload: dispatcherApprovalPayload,
    }),
    true
);

assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'dispatcher_approval_ready',
        alert: null,
        payload: { ...dispatcherApprovalPayload, batchVersion: 0 },
    }),
    false
);

const businessScorecardPayload = {
    actionType: 'business_scorecard',
    scorecardId: '22222222-2222-4222-8222-222222222222',
    scorecardDate: '2026-08-21',
    recipientId: '11111111-1111-4111-8111-111111111111',
    messageText: 'This week: checkout conversion is the constraint.',
};
businessScorecardPayload.scorecardToken = createScorecardToken(
    businessScorecardPayload,
    'test-service-secret'
);
assert.strictEqual(isValidBusinessScorecardPush(businessScorecardPayload), true);
assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'business_scorecard',
        alert: null,
        payload: businessScorecardPayload,
    }),
    true
);
assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'business_scorecard',
        alert: null,
        payload: { ...businessScorecardPayload, scorecardDate: '2026-08-22' },
    }),
    false
);

assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'dispatcher_approval_ready',
        alert: { alert_type: 'general_idea', client_id: null, data: {} },
        payload: dispatcherApprovalPayload,
    }),
    false
);

assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'coach_draft_ready',
        alert: { alert_type: 'incoming_dm', client_id: 'client-1', data: {} },
        payload: { messageText: 'draft ready' },
    }),
    true
);

assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'coach_draft_ready',
        alert: {
            alert_type: 'ig_incoming_dm',
            client_id: null,
            data: { channel: 'instagram', ig_thread_id: 'thread-1', lead_stage: 'qualifying', lifecycle: { stage: 'lead' } },
        },
        payload: { sourceChannel: 'instagram', clientId: 'subscriber-1', messageText: 'draft ready' },
    }),
    false
);

assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'coach_draft_ready',
        alert: {
            alert_type: 'ig_incoming_dm',
            client_id: 'client-2',
            data: { channel: 'instagram', ig_thread_id: 'thread-2', lifecycle: { stage: 'trial' } },
        },
        payload: { sourceChannel: 'instagram', clientId: 'client-2', messageText: 'draft ready' },
    }),
    true
);

assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'dm_context_check',
        alert: {
            alert_type: 'ig_incoming_dm',
            client_id: null,
            data: { channel: 'instagram', ig_thread_id: 'thread-3', lead_stage: 'new' },
        },
        payload: { channelLabel: 'Balance IG', messageText: 'check source DM' },
    }),
    false
);

assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'dm_context_check',
        alert: {
            alert_type: 'ig_incoming_dm',
            client_id: 'client-3',
            data: { channel: 'instagram', ig_thread_id: 'thread-4', lifecycle: { stage: 'paying' } },
        },
        payload: { channelLabel: 'Balance IG', messageText: 'check source DM' },
    }),
    true
);

assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'dm_message',
        alert: null,
        payload: { clientId: 'client-4', senderName: 'Client', messageText: 'hey' },
    }),
    true
);

assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'dm_message',
        alert: null,
        payload: { sourceChannel: 'instagram', clientId: 'subscriber-2', senderName: 'Lead', messageText: 'hey' },
    }),
    false
);

assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'dm_message',
        alert: null,
        payload: { sourceChannel: 'instagram', lifecycleStage: 'paying', clientId: 'client-5', senderName: 'Client', messageText: 'hey' },
    }),
    true
);

assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'feed_comment',
        alert: null,
        payload: { senderId: 'client-9', senderName: 'Client commented', messageText: 'Nice work', storyId: 'story-1' },
    }),
    true
);

assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'feed_comment',
        alert: null,
        payload: { sourceChannel: 'instagram', senderId: 'lead-1', senderName: 'Lead commented', messageText: 'Nice work', storyId: 'story-2' },
    }),
    false
);

assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'sale_made',
        alert: {
            alert_type: 'subscription_sale',
            client_id: 'client-6',
            data: { sale_made: true, needs_you_reason: 'subscription_sale', lifecycle: { stage: 'paying' } },
        },
        payload: { actionType: 'subscription_sale', lifecycleStage: 'paying', clientId: 'client-6', senderName: 'New sale', messageText: 'New sale' },
    }),
    true
);

assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'sale_made',
        alert: null,
        payload: { actionType: 'subscription_sale', lifecycleStage: 'paying', clientId: 'client-7', senderName: 'New sale', messageText: 'New sale' },
    }),
    false
);

assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'sale_made',
        alert: {
            alert_type: 'general_idea',
            client_id: 'client-8',
            data: { sale_made: true, needs_you_reason: 'subscription_sale', lifecycle: { stage: 'paying' } },
        },
        payload: { actionType: 'subscription_sale', lifecycleStage: 'paying', clientId: 'client-8', senderName: 'New sale', messageText: 'New sale' },
    }),
    false
);

assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'sales_call_opportunity',
        alert: {
            alert_type: 'sales_call_opportunity',
            client_id: null,
            data: {
                channel: 'instagram',
                ig_thread_id: 'ig-thread-hot-1',
                ig_username: 'hotlead',
                sales_moment: true,
                phone_notification_required: true,
                needs_you_reason: 'sales_call_opportunity',
                operator_queue: 'needs_you',
            },
        },
        payload: {
            sourceChannel: 'instagram',
            actionType: 'sales_call_opportunity',
            actionLabel: 'Call opportunity',
            senderName: 'hotlead',
            messageText: 'Can we chat about coaching?',
        },
    }),
    true
);

assert.strictEqual(
    isAllowedAdminPhonePush({
        type: 'sales_call_opportunity',
        alert: {
            alert_type: 'ig_incoming_dm',
            client_id: null,
            data: {
                channel: 'instagram',
                ig_thread_id: 'ig-thread-noisy-1',
                sales_moment: true,
                phone_notification_required: true,
            },
        },
        payload: {
            sourceChannel: 'instagram',
            actionType: 'sales_call_opportunity',
            senderName: 'Lead',
            messageText: 'Hey',
        },
    }),
    false
);

const snapOwner='00a6605e-8edb-4917-85ba-24a23f179059';
const snapPush={type:'snap_pt_change',payload:{senderId:snapOwner,recipientId:snapOwner}};
assert.strictEqual(isAllowedAdminPhonePush(snapPush),true);
assert.strictEqual(isAllowedAdminPhonePush({...snapPush,payload:{senderId:'other',recipientId:'other'}}),false);
