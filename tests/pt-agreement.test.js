const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = f => fs.readFileSync(f, 'utf8');

test('cancellation respects each stored minimum and the end of the paid period', () => {
    const source = read('netlify/edge-functions/cancel-subscription.js');
    const ctx = {};
    vm.runInNewContext(source.slice(source.indexOf('const ACTIVE_STATUSES'), source.indexOf('function subscriptionSummary')), ctx);
    const week = 604800, start = 1800000000;
    for (const weeks of [6,12,13]) {
        const sub = {metadata:{commitment_weeks:String(weeks)}, start_date:start, current_period_end:start+week};
        assert.equal(ctx.cancellationTiming(sub,start+10).effectiveAt,start+weeks*week);
        sub.current_period_end=start+20*week;
        assert.equal(ctx.cancellationTiming(sub,start+19*week).effectiveAt,sub.current_period_end);
    }
});

test('extra Zoom bookings charge the reserved version only and never bill onboarding', async () => {
    const source = read('netlify/functions/create-accountability-addon-checkout.js');
    let posted;
    const ctx={URLSearchParams,require:()=>({}),exports:{},fetch:async(url,options)=>{
        posted=options.body;
        return {ok:true,json:async()=>({url:'https://checkout.stripe.com/test'})};
    }};
    vm.runInNewContext(source,ctx);
    for (const [pt_terms,minutes,amount] of [['pt45_check20',45,'9000'],[undefined,30,'7500']]) {
        const booking={id:'test',metadata:{pt_terms},starts_at:'2031-01-01T12:00:00Z',ends_at:'2031-01-01T12:'+minutes+':00Z'};
        const request={user:{id:'fixture'},booking,addonType:'extra_zoom_pt'};
        await ctx.createPtCheckout(request);
        assert.equal(posted.get('line_items[0][price_data][unit_amount]'),amount);
        assert.equal(posted.has('line_items[1][quantity]'),false);
        assert.equal(posted.get('subscription_data[metadata][commitment_weeks]'),'');
        booking.ends_at=booking.starts_at;
        await assert.rejects(ctx.createPtCheckout(request),/does not match/);
    }
});
