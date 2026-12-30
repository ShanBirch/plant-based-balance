/* Navigation checkpoints, not proof of payment or course completion. */
(function (root) {
    'use strict';
    const PREFIX = 'pbb_onboarding_progress_v1:';
    // App orientation is retired. Setup and checkout recovery remain account-bound.
    // This is navigation only; it grants no payment, lesson completion or XP.
    const TOUR_TEST_ACCOUNTS = new Set([
        'e6781875-f657-4f91-91e1-1289c0e345f8',
        '755120c2-b0f9-44ed-8493-0cc14cbc7901',
        'cc632168-874c-447e-a4ad-ee7f6b40bb7e'
    ]);
    const NEW_MEMBER_TOUR_FROM = Date.parse('2026-09-17T14:00:00Z'); // 18 September, Brisbane
    // The coach builds personal sessions without an assigned client program.
    // This display guard also runs before the admin helper has loaded.
    function selfManagedCoach(user) {
        return user?.id === '00a6605e-8edb-4917-85ba-24a23f179059' ||
            !!root.isBalanceAdminEmail?.(user?.email, user?.id);
    }
    function isCoachGuidedMember(user = root.currentUser) {
        return !!user?.id && !root.guestMode && !selfManagedCoach(user)
            && user.user_metadata?.balance_onboarding_mode === 'coach_guided';
    }
    // A generic coach_clients row is also created for self-service signups.
    // Use account-specific coaching markers only. This changes navigation, never access.
    function coachManaged(user = root.currentUser) {
        if (!user?.id || root.guestMode || root.isAdminViewing || user.is_anonymous || selfManagedCoach(user)) return false;
        if (isCoachGuidedMember(user)) return true;
        if (user.id !== root.currentUser?.id) return false;
        // Challenge coverage affects checkout only. It never assigns a coach.
        if (root.BalanceFreeStarter?.coachAssigned?.() || root.BalanceFreeStarter?.active?.() || root.BalanceFreeStarter?.standardText?.()) return true;
        const p = root.userProfile;
        return p?.id === user.id && !p.is_test_account && (p.is_transferred_client === true ||
            (['active','paid','paying'].includes(p.subscription_status) &&
             /^(standard_(local|zoom|voice|text)_coaching_weekly|organic_coaching_continuation_weekly)$/.test(p.subscription_plan)));
    }
    function awaitingWorkout() {
        if (!coachManaged()) return false;
        // Retain a returning client’s existing personalised schedule.
        if (root.userProfile?.id === root.currentUser.id && root.userProfile.onboarding_complete === true && root.userProfile.workout_calendar) return false;
        const program = root.activeCustomProgramCache;
        return !(program?.is_active && program.user_id === root.currentUser.id && program.start_date && program.weekly_schedule?.length);
    }
    function isCoachPreparedMember(user = root.currentUser) {
        return coachManaged(user);
    }
    function isEstablishedMember(user = root.currentUser) {
        if (!user?.id || root.guestMode || TOUR_TEST_ACCOUNTS.has(String(user.id))) return false;
        return Date.parse(user.created_at || '') < NEW_MEMBER_TOUR_FROM
            || root.__balancePaidTourExemptUserId === user.id;
    }
    function needsFirstRunTour(){return false;} // App tour retired by Shannon, 1 November 2026.
    function dismissFirstRunTour(){
        const user=root.currentUser;if(!user?.id)return;
        const at=new Date().toISOString();root.localStorage.setItem('pbb_app_tour_dismissed:'+user.id,at);
        user.user_metadata={...user.user_metadata,balance_app_tour_dismissed_at:at};
        root.supabaseClient?.auth?.updateUser?.({data:{balance_app_tour_dismissed_at:at}})?.catch(()=>{});
    }
    function completeFirstRunTour() {
        const user = root.currentUser;
        if (!user?.id || root.guestMode || root.isAdminViewing) return;
        const completedAt = new Date().toISOString();
        try { root.localStorage.setItem('pbb_app_tour_completed:' + user.id, completedAt); } catch (_) {}
        user.user_metadata = { ...user.user_metadata, balance_app_tour_completed_at: completedAt };
        // Persist navigation completion across devices, never an entitlement.
        root.supabaseClient?.auth?.updateUser({ data: { balance_app_tour_completed_at: completedAt } })
            .then(result => { if (result.error) console.warn('[onboarding] Tour completion sync failed', result.error.message); })
            .catch(error => console.warn('[onboarding] Tour completion sync failed', error.message));
    }
    function isTourSuppressed(){return true;}
    function key() {
        if (root.isAdminViewing) return null;
        const id = root.currentUser && (root.currentUser.id || root.currentUser.user_id);
        if (!id) return null; // Wait for authentication; never resume another member's draft.
        const trial = root.BalanceMetaAdTrial?.readState();
        return PREFIX + id + (trial && !trial.claimedAt ? ':' + trial.activatedAt : '');
    }
    function read() {
        try {
            const target = key();
            if (!target) return null;
            const value = JSON.parse(root.localStorage.getItem(target) || 'null');
            if (isEstablishedMember()) {
                root.localStorage.removeItem(target);
                return null;
            }
            if (value?.stage === 'tour' && isTourSuppressed()) {
                root.localStorage.removeItem(target);
                return null;
            }
            return value && value.version === 1 && ['setup', 'tour', 'checkout', 'coach_welcome'].includes(value.stage) ? value : null;
        } catch (_) { return null; }
    }
    function save(stage, data) {
        if (stage === 'tour' && isTourSuppressed()) return;
        const target = key();
        if (!target) return;
        try {
            root.localStorage.setItem(target, JSON.stringify({ ...(read() || {}), ...data, version:1, stage, updatedAt:Date.now() }));
        } catch (_) { /* Storage unavailable: keep the current flow usable. */ }
    }
    function clear() {
        try { const target = key(); if (target) root.localStorage.removeItem(target); } catch (_) {}
    }
    async function completionDestination() {
        if (root.LevelUpCoaching?.managed()) return 'home';
        if (root.BalanceFreeStarter?.active()) return 'home';
        const id = root.currentUser?.id;
        if (!id || !root.supabaseClient) throw new Error('Account status is not ready');
        if (root.isAdminViewing || root.isBalanceAdminEmail?.(root.currentUser.email, root.currentUser.id)) return 'course';
        let timer;
        try {
            // Navigation only: use this account's current server record, never
            // another account's local subscription flag. This grants no access.
            const { data, error } = await Promise.race([
                root.supabaseClient.from('users').select('id,subscription_status').eq('id', id).maybeSingle(),
                new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Account check timed out')), 8000); })
            ]);
            if (error || !data || data.id !== id || root.currentUser?.id !== id) throw new Error('Account status could not be checked');
            return ['active', 'trialing'].includes(data.subscription_status) ? 'home' : 'checkout';
        } finally { clearTimeout(timer); }
    }
    function needsCheckoutRecovery() {
        if (root.LevelUpCoaching?.managed()) return false;
        const user = root.currentUser;
        if (!user?.id || root.guestMode || root.isAdminViewing || root.isBalanceAdminEmail?.(user.email, user.id)) return false;
        if (!(Date.parse(user.created_at || '') >= NEW_MEMBER_TOUR_FROM)) return false;
        try { return !!(user.user_metadata?.balance_app_tour_completed_at || root.localStorage.getItem('pbb_app_tour_completed:' + user.id)); }
        catch (_) { return !!user.user_metadata?.balance_app_tour_completed_at; }
    }
    root.BalanceOnboardingProgress = { read, save, clear, coachManaged, awaitingWorkout, isEstablishedMember, isCoachGuidedMember, isCoachPreparedMember, isTourSuppressed, needsFirstRunTour, completeFirstRunTour, dismissFirstRunTour, completionDestination, needsCheckoutRecovery };
})(typeof window === 'undefined' ? globalThis : window);
