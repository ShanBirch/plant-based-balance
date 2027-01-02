import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../netlify/functions/balance-booking.mts';

test('client coaching uses the shared rolling window, books 45 minutes, and rechecks busy time', async () => {
    const savedFetch = globalThis.fetch;
    const savedNetlify = globalThis.Netlify;
    const settings = { booking_enabled:true, duration_minutes:60, minimum_notice_hours:24,
        weekly_hours:Object.fromEntries([0,1,2,3,4,5,6].map(d=>[d,d>0&&d<6?[{start:'07:00',end:'19:00'}]:[]])) };
    let busy = [];
    let inserted;
    const occupied=new Set();
    globalThis.Netlify = { env:{get:n=>({SUPABASE_URL:'https://test.invalid',SUPABASE_SERVICE_ROLE_KEY:'fake',GOOGLE_CALENDAR_CLIENT_ID:'fake',GOOGLE_CALENDAR_CLIENT_SECRET:'fake'}[n] || '')} };
    globalThis.fetch = async (url, init={}) => {
        const u=String(url);
        if(u.includes('/auth/v1/user'))return Response.json({id:'fixture',email:'test@example.com',email_confirmed_at:'yes'});
        if(u.includes('stripe_subscription_links'))return Response.json([{raw_summary:{agreement_id:'signed'},current_period_end:'2099-01-01'}]);
        if(u.includes('balance_signed_coaching'))return Response.json([{id:'signed',document:{extras:2,weekly:305}}]);
        if(u.includes('balance_booking_settings')) return Response.json([settings]);
        if(u.includes('app_private_secrets')) return Response.json(u.includes('extra_calendar_ids')?[{value:JSON.stringify(['second'])}]:[{value:'fake-refresh'}]);
        if(u.includes('oauth2.googleapis.com')) return Response.json({access_token:'fake-access'});
        if(u.includes('/freeBusy')) {
            assert.deepEqual(JSON.parse(init.body).items,[{id:'primary'},{id:'second'}]);
            return Response.json({calendars:{primary:{busy:[]},second:{busy}}});
        }
        if(u.includes('/events')) return Response.json({id:'fake-event',hangoutLink:'https://meet.google.com/fake'});
        if(u.includes('balance_bookings') && init.method==='POST') {
            inserted=JSON.parse(init.body)[0];
            const key=inserted.metadata.signed_pt;
            if(key && occupied.has(key))return new Response('duplicate key balance_signed_pt_week',{status:409});
            if(key)occupied.add(key);
            return Response.json([{id:'fake-booking',...inserted}]);
        }
        if(u.includes('balance_bookings')) return Response.json([]);
        throw new Error(`Unexpected request: ${u}`);
    };
    try {
        const normal=await (await handler(new Request('https://balance.test/api/booking'))).json();
        const client=await (await handler(new Request('https://balance.test/api/booking?source=client_coaching'))).json();
        assert.equal(normal.durationMinutes,60);
        assert(normal.dates.length>0 && normal.dates.length<=5);
        assert.equal(client.durationMinutes,45);
        assert.equal(client.bookingWindowDays,7);
        assert(client.dates.every(d=>d.slots.every(s=>Date.parse(s.end)<=Date.now()+7*86400000)));
        const slot=client.dates.at(-1).slots[0];
        const body={source:'client_coaching',startsAt:slot.start,name:'Test client',email:'test@example.com',phone:'+61400000000',callType:'video'};
        const response=await handler(new Request('https://balance.test/api/booking',{method:'POST',body:JSON.stringify(body)}));
        assert.equal(response.status,201);
        assert.equal(Date.parse(inserted.ends_at)-Date.parse(inserted.starts_at),45*60*1000);
        assert.equal(inserted.metadata.source,'client_coaching');
        const pt=await (await handler(new Request('https://balance.test/api/booking?source=member_zoom_pt'))).json();
        const slots=pt.dates.flatMap(d=>d.slots);
        const book=i=>handler(new Request('https://balance.test/api/booking',{method:'POST',headers:{Authorization:'Bearer fixture'},body:JSON.stringify({...body,startsAt:slots[i].start,source:'member_zoom_pt',extras:4})}));
        for(let i=0;i<3;i++)assert.equal((await book(i)).status,201);
        assert.deepEqual([...occupied],['signed','signed:2','signed:3']);
        assert.equal((await (await book(3)).json()).error,'pt_week_full');
        occupied.delete('signed:2'); // eligible same-week cancellation
        assert.equal((await book(4)).status,201);
        assert.equal(inserted.metadata.signed_pt,'signed:2');
        busy=[{start:slot.start,end:slot.end}];
        const conflict=await handler(new Request('https://balance.test/api/booking',{method:'POST',body:JSON.stringify(body)}));
        assert.equal(conflict.status,409);
        assert.equal((await conflict.json()).error,'slot_no_longer_available');
    } finally { globalThis.fetch=savedFetch; globalThis.Netlify=savedNetlify; }
});
