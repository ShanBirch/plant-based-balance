import test from "node:test";
import assert from "node:assert/strict";
import handler, { buildTweedSouthSlots } from "../netlify/functions/balance-booking.mts";

test("Tweed keeps the early slot on Tuesdays and Thursdays even without regular working hours", () => {
    const slots = buildTweedSouthSlots([], 0, new Date("2026-12-17T00:00:00Z"));
    assert.equal(slots.length, 10);
    assert.deepEqual(slots.slice(0,6).map(s => s.start), [4,6,11,13,18,20].map(d => `2027-01-${String(d).padStart(2,"0")}T19:00:00.000Z`));
    assert(slots.every(s => Date.parse(s.end) - Date.parse(s.start) === 45 * 60000));
    assert.match(new Intl.DateTimeFormat("en-AU",{timeZone:"Australia/Sydney",hour:"numeric",minute:"2-digit"}).format(new Date(slots[0].start)), /6:00/);
});

test("Tweed excludes busy overlaps during the session and 15-minute buffer, and honours minimum notice", () => {
    const busy = [
        {start:"2027-01-04T18:00:00Z",end:"2027-01-04T19:00:00Z"},
        {start:"2027-01-06T19:45:00Z",end:"2027-01-06T20:15:00Z"},
        {start:"2027-01-13T19:03:00Z",end:"2027-01-13T19:15:00Z"},
    ];
    const slots = buildTweedSouthSlots(busy, 2, new Date("2027-01-04T18:00:00Z"));
    assert.equal(slots[0].start,"2027-01-11T19:00:00.000Z");
    assert.equal(slots[1].start,"2027-01-18T19:00:00.000Z");
    assert.equal(buildTweedSouthSlots(busy,0,new Date("2026-12-17T00:00:00Z"))[0].start,"2027-01-04T19:00:00.000Z");
});

test("Tweed cannot fall through to normal booking POST", async () => {
    const response = await handler(new Request("https://example.test/api/booking", {
        method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({source:"tweed_south_pt"}),
    }));
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(),{ok:false,error:"booking_not_open"});
});

test("Tweed 15-minute buffer permits a booking beginning at 6 am exactly", () => {
    const slots = buildTweedSouthSlots([{start:"2027-01-04T20:00:00Z",end:"2027-01-04T21:00:00Z"}],0,new Date("2026-12-17T00:00:00Z"));
    assert.equal(slots[0].start,"2027-01-04T19:00:00.000Z");
    assert.equal(slots[0].end,"2027-01-04T19:45:00.000Z");
});
test("Tweed offers working hours, using 15-minute steps but reserving the buffer", () => {
    const hours = {"1":[{start:"09:00",end:"11:00"}]};
    const now = new Date("2026-12-17T00:00:00Z");
    const startDay = "2027-01-03";
    const slots = buildTweedSouthSlots([], 1, now, hours, 45).filter(s=>s.start.startsWith(startDay));
    assert.deepEqual(slots.map(s=>s.start.slice(11,16)), ["23:00","23:15","23:30","23:45"]);
    const longDay = buildTweedSouthSlots([], 1, now, hours, 60).filter(s=>s.start.startsWith(startDay));
    assert.deepEqual(longDay.map(s=>s.start.slice(11,16)), ["23:00","23:15","23:30","23:45"]);
    assert(longDay.every(s=>Date.parse(s.end)-Date.parse(s.start)===60*60000));
    const busy=[{start:"2027-01-04T00:47:00Z",end:"2027-01-04T01:10:00Z"}];
    assert(!buildTweedSouthSlots(busy,1,now,hours,45).some(s=>s.start==="2027-01-04T00:00:00.000Z"));
});

test("Monday, Wednesday and Friday open at 7:30 am NSW during and outside daylight saving", () => {
    const hours = Object.fromEntries([1,2,3,4,5].map(day => [day, [{start:"07:00",end:"12:00"}]]));
    const formatter = new Intl.DateTimeFormat("en-GB", {
        timeZone:"Australia/Sydney", weekday:"short", hour:"2-digit", minute:"2-digit", hourCycle:"h23"
    });
    for (const now of [new Date("2027-01-03T12:00:00Z"), new Date("2027-06-06T12:00:00Z")]) {
        for (const minutes of [45,60]) {
            const firstByDay = new Map();
            for (const slot of buildTweedSouthSlots([], 0, now, hours, minutes)) {
                const [day, time] = formatter.format(new Date(slot.start)).split(" ");
                if (!firstByDay.has(day)) firstByDay.set(day, time);
            }
            for (const day of ["Mon","Wed","Fri"]) assert.equal(firstByDay.get(day), "07:30");
            const expectedOther = minutes === 45 ? (now.getUTCMonth() === 0 ? "06:00" : "05:00") : (now.getUTCMonth() === 0 ? "08:00" : "07:00");
            for (const day of ["Tue","Thu"]) assert.equal(firstByDay.get(day), expectedOther);
        }
    }
});

test("Tweed skips a 7:30 am opening when a calendar event overlaps it or its buffer", () => {
    const hours = {"1":[{start:"07:00",end:"12:00"}]};
    const now = new Date("2027-01-03T12:00:00Z");
    const busy = [{start:"2027-01-03T21:40:00Z",end:"2027-01-03T21:45:00Z"}];
    const slots = buildTweedSouthSlots(busy, 0, now, hours, 60);
    assert.equal(slots[0].start, "2027-01-03T21:45:00.000Z");
});
