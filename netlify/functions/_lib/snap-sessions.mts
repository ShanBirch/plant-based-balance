type Visit = { id:string; starts_at:string; minutes:number; credit:boolean; syncing:boolean; week_end:string };
type Dependencies = {
    store:(path:string, init?:RequestInit)=>Promise<unknown>;
    push:(event:object)=>Promise<{statusCode:number;body:string}>;
    auth:()=>{url:string;key:string};
    availability:(minutes:number)=>Promise<{calendarConnected:boolean; slots:{start:string;end:string}[]}>;
    calendar:()=>Promise<{token:string;id:string}>;
    write:(row:any, eventId:string)=>Promise<void>;
};
const day = 86400000;
export function snapSessions(deps:Dependencies) {
    const rpc = (name:string, params:object) => deps.store('rpc/snap_pt_'+name,{method:'POST',body:JSON.stringify(params)});
    // Claim separately from Google sync. Failed pushes become eligible on the next worker run.
    async function notify(id:string|null=null) {
        try {
            const notices=await rpc('claim',{p_booking:id}) as Notice[];
            for(const notice of notices) {
                try {
                    const result=await deps.push(coachEvent(notice));
                    if(result.statusCode!==200 || !(JSON.parse(result.body).sent>0)) throw Error();
                    await deps.store('snap_pt_notices?job=eq.'+notice.job,{method:'DELETE'});
                } catch { console.warn('[snap] PT push pending retry'); }
            }
        } catch { console.warn('[snap] PT notification queue unavailable'); }
    }
    // A durable pending marker blocks another change until both Google events are synced.
    async function sync(id?:string) {
        const pending = await deps.store('balance_bookings?metadata->>snap_sync=not.is.null&limit=20'+(id?'&id=eq.'+id:'')) as any[];
        for (const row of pending) {
            const job = row.metadata.snap_sync;
            const eventId = row.status==='confirmed' ? 'ba1a'+job.replaceAll('-','') : null;
            if (eventId) await deps.write(row,eventId);
            const old = row.metadata.snap_previous;
            if (old) {
                const calendar=await deps.calendar();
                if (!calendar.token || !/^ba1a[a-f0-9]{32}$/.test(old)) throw Error('Calendar unavailable');
                const base='https://www.googleapis.com/calendar/v3/calendars/'+encodeURIComponent(calendar.id)+'/events/'+old;
                for (const suffix of ['b?sendUpdates=none','?sendUpdates=all']) {
                    const res=await fetch(base+suffix,{method:'DELETE',headers:{Authorization:'Bearer '+calendar.token}});
                    if (!res.ok && ![404,410].includes(res.status)) throw Error('Calendar sync failed');
                }
            }
            await rpc('synced',{p_id:row.id,p_job:job,p_event:eventId});
        }
    }
    async function handle(req:Request) {
        const reply=(body:object,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
        const conflict=()=>reply({error:'unavailable'},409);
        try {
            const Authorization=req.headers.get('authorization')||'';
            if(!/^Bearer \S+$/i.test(Authorization)) return reply({},401);
            const {url,key}=deps.auth();
            const response=await fetch(url+'/auth/v1/user',{headers:{Authorization,apikey:key}});
            if(!response.ok) return reply({},401);
            const user=await response.json();
            if(!user.id || !user.email_confirmed_at || user.is_anonymous) return reply({sessions:[]});
            const body=await req.json();
            const sessions=await rpc('sessions',{p_user:user.id}) as Visit[];
            if(body.action==='list') return reply({sessions});
            const visit=sessions.find(v=>v.id===body.id);
            if(!visit || visit.syncing || visit.starts_at!==body.expected || visit.credit!==body.credit ||
                (!visit.credit && Date.parse(visit.starts_at)<Date.now()+day)) return conflict();
            let start=null;
            if(body.action==='slots'||body.action==='move') {
                const availability=await deps.availability(visit.minutes);
                if(!availability.calendarConnected) return reply({error:'calendar'},503);
                const end=Date.parse(visit.week_end);
                const slots=availability.slots.filter(s=>Date.parse(s.start)>=end-7*day && Date.parse(s.end)<=end);
                if(body.action==='slots') return reply({slots:slots.map(s=>s.start)});
                start=slots.find(s=>s.start===body.start)?.start;
                if(!start) return conflict();
            } else if(body.action!=='cancel'||visit.credit) return conflict();
            let id;
            try {
                id=await rpc('change',{p_user:user.id,p_id:visit.id,p_expected:visit.starts_at,p_credit:visit.credit,p_new:start}) as string;
            } catch {return conflict();}
            const [synced]=await Promise.allSettled([sync(id),notify(id)]);
            if(synced.status==='rejected') return reply({saved:true,syncing:true});
            return reply({saved:true});
        } catch { return reply({error:'unavailable'},503); }
    }
    return {handle,sync,notify};
}

type Notice = {
    job:string; client_name:string|null; previous_at:string; next_at:string|null; rebooking:boolean;
};
const coach='00a6605e-8edb-4917-85ba-24a23f179059';
const localTime=new Intl.DateTimeFormat('en-AU',{
    timeZone:'Australia/Sydney',weekday:'short',day:'numeric',month:'short',hour:'numeric',minute:'2-digit'
});
function coachEvent(n:Notice) {
    const client=n.client_name?.replace(/\s+/g,' ').trim().slice(0,32)||'Client';
    const before=localTime.format(new Date(n.previous_at));
    const after=n.next_at && localTime.format(new Date(n.next_at));
    const action=!after?'cancelled':n.rebooking?'rebooked':'rescheduled';
    const times=!after?before:n.rebooking?after:before+' to '+after;
    return {httpMethod:'POST',internalSnap:true,body:JSON.stringify({
        type:'snap_pt_change',recipientId:coach,senderId:coach,senderName:'Snap PT '+action,
        messageText:client+' - '+times+' (NSW time)',collapseKey:'snap-pt-'+n.job
    })};
}
