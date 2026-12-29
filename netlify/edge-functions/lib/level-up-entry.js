// Website checkout and app verification share one service-only ledger.
export const product = 'january_level_up_2027';
const site = 'https://balanceneurosciencefitness.com/level-up';
const enc = encodeURIComponent;
const prices = new Set([
  'price_1Ug0KECGCyRUsOfKloG2D0Ea','price_1U1bX8CGCyRUsOfK7pDO4akH',
  'price_1SLcarCGCyRUsOfKlzjqXT9m','price_1OoFw9CGCyRUsOfKcYEpjTiV',
  'price_1NrAOUCGCyRUsOfKFgfuCgrc','price_1UWkkrCGCyRUsOfKYcvJGqiR','price_1UWlnXCGCyRUsOfKeq1Kn01q',
  'price_1UWnyfCGCyRUsOfK1MOjgOMq','price_1UWnygCGCyRUsOfKqOS6nA6f'
]);
function requireMatch(ok) {
  if (!ok) throw Error('Verification unavailable');
}
const cleanCharge = c => c?.livemode === true && c.paid === true && c.status === 'succeeded'
  && !c.disputed && !c.refunded && c.amount_refunded === 0;

export function validatePayment(s, e) {
  const m = s.metadata;
  requireMatch(s.livemode && s.mode === 'payment' && s.currency === 'aud' && s.amount_total === 6000
    && s.client_reference_id === e.member && m?.product_type === product && m.member === e.member
    && m.attempt === e.id && (!e.session_id || e.session_id === s.id));
  if (s.status === 'expired' && s.payment_status === 'unpaid') return 'expire';
  if (s.status !== 'complete' || s.payment_status !== 'paid') return 'bind';
  const p = s.payment_intent;
  requireMatch(p?.livemode && p.status === 'succeeded' && p.currency === 'aud' && p.amount_received === 6000
    && p.metadata?.product_type === product && p.metadata.member === e.member && p.metadata.attempt === e.id
    && p.latest_charge?.payment_intent === p.id && p.latest_charge.amount === 6000);
  return cleanCharge(p.latest_charge) ? 'paid' : 'revoke';
}

export function service(env = Deno.env, http = fetch) {
  const root = 'https://hzapaorxqboevxnumxkv.supabase.co';
  const key = env.get('SUPABASE_SERVICE_ROLE_KEY') || env.get('SUPABASE_SERVICE_KEY');
  const secret = env.get('STRIPE_SECRET_KEY');
  async function json(url, headers, body) {
    const response = await http(url, {headers,method:body ? 'POST' : 'GET',body});
    requireMatch(response.ok);
    return response.json();
  }
  const db = (path,body) => json(root+'/rest/v1/'+path,
    {apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body && JSON.stringify(body));
  const manage = (op,who,args={}) => db('rpc/level_up_manage',{op,who,...args});
  const stripe = (path,params,idempotency) => json('https://api.stripe.com/v1/'+path,{
    Authorization:'Bearer '+secret,'Stripe-Version':'2026-06-24.dahlia',
    ...(idempotency ? {'Idempotency-Key':'level-up-'+idempotency} : {})
  },params && new URLSearchParams(params));
  async function list(path) {
    const result = await stripe(path+'&limit=100');
    requireMatch(!result.has_more);
    return result.data;
  }
  const session = id => stripe('checkout/sessions/'+enc(id)+'?expand[]=payment_intent.latest_charge');

  async function currentCoverage(user) {
    const email = enc(user.email.toLowerCase());
    const [links,customers,bookings,weekly] = await Promise.all([
      db('stripe_subscription_links?select=stripe_customer_id,email_key&or=(user_id.eq.'+enc(user.id)+',email_key.eq.'+enc('"'+user.email.toLowerCase().replace(/["\\]/g,'\\$&')+'"')+')'),
      list('customers?email='+email),
      db('balance_bookings?select=metadata&status=eq.confirmed&email=eq.'+email+
        '&starts_at=gte.'+enc(new Date().toISOString())+'&metadata->>tweed_state=eq.paid'),
      db('tweed_weekly_members?select=stripe_customer_id,stripe_subscription_id&email=eq.'+email)
    ]);
    // A profile update can relink a subscription by email. Only trust the
    // billing email matched to the confirmed auth address, never profile ownership.
    const matches = links.filter(l=>l.email_key===user.email.toLowerCase());
    let uncertain = matches.length!==links.length;
    const ids = new Set([...matches,...weekly].map(x=>x.stripe_customer_id).filter(Boolean));
    for (const c of customers) ids.add(c.id);
    for (const id of ids) {
      const subs = await list('subscriptions?customer='+enc(id)+'&status=active&expand[]=data.latest_invoice');
      for (const sub of subs) {
        const now = Date.now()/1000;
        if (!sub.livemode || sub.status !== 'active' || sub.trial_end > now) continue;
        if (sub.pause_collection) { uncertain = true; continue; }
        const inv = sub.latest_invoice;
        const covered = sub.items.data.some(i=>i.current_period_end>now && i.current_period_start<=now &&
          (prices.has(i.price.id) || weekly.some(w=>w.stripe_subscription_id===sub.id)));
        if (covered && inv?.customer_email?.toLowerCase()===user.email.toLowerCase() && inv.status === 'paid' && inv.amount_paid>0 && inv.customer === id &&
            inv.lines.data.some(l=>l.period.end>now && l.amount>0)) {
          const receipts = await list('invoice_payments?invoice='+enc(inv.id)+'&status=paid');
          for (const r of receipts) {
            if (!r.payment.payment_intent) continue;
            const payment = await stripe('payment_intents/'+enc(r.payment.payment_intent)+'?expand[]=latest_charge');
            if (payment.status==='succeeded' && cleanCharge(payment.latest_charge)) return {proof:inv.id};
          }
        }
        uncertain = true;
      }
    }
    for (const b of bookings) {
      const id = b.metadata.tweed_checkout;
      if (id?.startsWith('cs_live_')) {
        const s = await session(id);
        if (s.payment_status==='paid' && s.amount_total>0 && s.customer_details?.email?.toLowerCase()===user.email.toLowerCase()
            && cleanCharge(s.payment_intent?.latest_charge)) return {proof:s.id};
      }
      uncertain = true;
    }
    return {uncertain};
  }

  async function reconcile(e, cancel=false) {
    let id = e.session_id;
    if (!id) {
      // Recover a lost create response without issuing a second session.
      const start = Math.floor(Date.parse(e.created_at)/1000);
      const recent = await list('checkout/sessions?created[gte]='+ (start-60)+'&created[lte]='+ (start+2200));
      id = recent.find(s=>s.metadata?.attempt===e.id)?.id;
      if (!id) {
        if (Date.parse(e.valid_until)+60000<Date.now()) await manage('expire',e.member,{attempt:e.id});
        return;
      }
    }
    let s = await session(id);
    if (cancel && s.status==='open') {
      await stripe('checkout/sessions/'+enc(id)+'/expire',{});
      s = await session(id);
    }
    const op = validatePayment(s,e);
    if (op==='paid' && e.state==='paid' && e.intent_id===s.payment_intent.id) return s;
    if (op==='bind' && e.session_id===s.id) return s;
    await manage(op,e.member,{attempt:e.id,sid:s.id,pi:op==='bind' ? null : s.payment_intent?.id || null});
    return s;
  }
  async function sweep() {
    const due = await db('level_up_entry?select=*&state=eq.holding&valid_until=lt.'+
      enc(new Date().toISOString())+'&order=valid_until&limit=8');
    await Promise.allSettled(due.map(e=>reconcile(e)));
  }
  async function webhook(obj) {
    const m = obj.metadata;
    const rows = await db('level_up_entry?select=*&id=eq.'+enc(m.attempt)+'&member=eq.'+enc(m.member));
    const e = rows[0];
    requireMatch(e);
    if (!['holding','paid'].includes(e.state)) return;
    const id = obj.object==='checkout.session' ? obj.id : e.session_id;
    requireMatch(!e.session_id || !id || id===e.session_id);
    await reconcile({...e,session_id:id});
  }

  async function openCheckout(e,user) {
    if (e.session_id) return session(e.session_id);
    const expiry = Math.floor(Date.parse(e.valid_until)/1000);
    if (expiry < Date.now()/1000+1810) return null;
    const params = {
      mode:'payment',customer_email:user.email,client_reference_id:user.id,
      'payment_method_types[0]':'card',expires_at:expiry,
      success_url:site+'?return=success#join',cancel_url:site+'?return=cancel#join',
      'line_items[0][price_data][currency]':'aud',
      'line_items[0][price_data][unit_amount]':6000,
      'line_items[0][price_data][product_data][name]':'Level Up Challenge · 21 days of coaching with Shannon · 18 Jan 2027',
      'line_items[0][quantity]':1
    };
    for (const [name,value] of Object.entries({member:user.id,attempt:e.id,product_type:product})) {
      params['metadata['+name+']']=value;
      params['payment_intent_data[metadata]['+name+']']=value;
    }
    const s = await stripe('checkout/sessions',params,e.id);
    requireMatch(validatePayment(s,e)==='bind');
    await manage('bind',user.id,{attempt:e.id,sid:s.id});
    return s;
  }

  async function handle(user, {action,email}) {
    const uid = user.id;
    if (['queue','direct','standard'].includes(action)) {
      requireMatch((await manage('admin',uid)).manager);
      if (action!=='queue') {
        const {member} = await manage('lookup',uid,{proof:email,actor:uid});
        const {entry} = await manage(action,member,{proof:email,actor:uid});
        requireMatch(entry?.state===action);
      }
      return manage('queue',uid);
    }
    requireMatch(['check','join','checkout','cancel','review'].includes(action));
    let data = await manage('read',uid);
    if (data.closed) return {state:'closed'};
    if (data.entry?.state==='holding' || data.entry?.state==='paid') {
      await reconcile(data.entry,action==='cancel');
      data = await manage('read',uid);
    }
    if (data.joined) return {state:'joined'};
    if (['legacy','direct','paid'].includes(data.entry?.state)) return {state:data.entry.state};
    await sweep();
    const coverage = await currentCoverage(user);
    if (data.entry?.state==='holding' && (action==='review' || coverage.proof || coverage.uncertain)) {
      await reconcile(data.entry,true);
      data = await manage('read',uid);
    }
    if (data.entry?.state==='paid') return {state:'paid'};
    if (data.entry?.state==='holding' && (action!=='checkout' || coverage.proof || coverage.uncertain)) return {state:'holding'};
    const review = action==='review' || data.entry?.state==='review' ||
      (coverage.uncertain && data.entry?.state!=='standard');
    const op = coverage.proof ? 'client' : review ? 'review' : action==='checkout' ? 'reserve' : 'read';
    const result = await manage(op,uid,{proof:coverage.proof || null});
    if (result.state) return {state:result.state};
    const e = result.entry;
    if (result.joined) return {state:'joined'};
    if (result.full && !e?.held) return {state:'unavailable'};
    if (e?.state==='holding' && action==='checkout') {
      const s = await openCheckout(e,user);
      if (s?.status==='open' && s.url && new URL(s.url).origin==='https://checkout.stripe.com')
        return {state:'holding',url:s.url};
      return {state:'holding'};
    }
    if (e?.state==='client' && Date.parse(e.valid_until)<=Date.now()) return {state:'standard'};
    return {state:e?.state || 'standard'};
  }
  async function request(req) {
    const authorization = req.headers.get('authorization');
    if (!authorization?.startsWith('Bearer ')) return {state:'signin'};
    const res = await http(root+'/auth/v1/user',{headers:{apikey:key,Authorization:authorization}});
    if (!res.ok) return {state:'signin'};
    const user = await res.json();
    if (!user.id || !user.email || !user.email_confirmed_at || user.is_anonymous) return {state:'verify'};
    const body = await req.json();
    const result = await handle(user,body);
    if (body.action==='check') result.manager = (await manage('admin',user.id)).manager;
    return result;
  }
  async function recover() {
    // Scheduled fallback if an event is missing or the browser never returns.
    const rows = await db('level_up_entry?select=*&state=in.(holding,paid)&order=created_at&limit=50');
    let failed = 0;
    for (let i=0;i<rows.length;i+=5) {
      const results = await Promise.allSettled(rows.slice(i,i+5).map(e=>reconcile(e)));
      failed += results.filter(r=>r.status==='rejected').length;
    }
    requireMatch(!failed);
  }
  async function notifyCoach(dispatch) {
    const messages = {
      signup:'New signup', setup:'Coaching details confirmed',
      payment_review:'Payment review requested', refund:'Entry revoked'
    };
    const rows = await db('rpc/level_up_notice_delivery',{});
    await Promise.all(rows.map(async ({alert,stage,coach}) => {
      if (!alert || !coach || !messages[stage]) return;
      // The private queue remains authoritative if push delivery is uncertain.
      const result = await dispatch({httpMethod:'POST',internalLevelUp:true,body:JSON.stringify({
        type:'level_up_coaching',recipientId:coach,senderId:coach,senderName:'Level Up Challenge',
        messageText:messages[stage]+'. Open the coaching queue on Home.',
        alertId:alert,collapseKey:'level-up-'+alert
      })});
      if (result.statusCode===200 && JSON.parse(result.body).sent>0) {
        await db('rpc/level_up_notice_delivery',{delivered:alert});
      }
    }));
  }
  return {request,webhook,handle,reconcile,sweep,recover,notifyCoach};
}
