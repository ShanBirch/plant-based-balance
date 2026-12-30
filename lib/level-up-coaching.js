// Keep challenge entry coverage for checkout without changing training or collecting preferences.
(function (w) {
    'use strict';
    const owner = () => !w.guestMode && !w.isAdminViewing && w.currentUser?.id;
    const cutoff = Date.parse('2027-02-08T00:00:00+10:00');
    let member, covered = false, generation = 0;
    async function load(uid) {
        if (!uid || owner() !== uid || Date.now() >= cutoff) return;
        const request = ++generation;
        covered = false;
        const {data, error} = await w.supabaseClient.rpc('my_level_up_coaching', {expected:uid, details:false});
        if (request !== generation || owner() !== uid || error || !data) return;
        member = uid;
        covered = data.covered === true;
    }
    w.LevelUpCoaching = {load, managed:() => covered && member === owner() && Date.now() < cutoff};
})(window);
