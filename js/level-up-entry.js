(() => {
  const el = id => document.getElementById(id);
  const actions = el('actions'), status = el('entry-status');
  const signIn = actions.firstElementChild.cloneNode(true);
  const auth = window.supabaseClient?.auth;
  let seq=0, account;
  const messages = {
    joined:'You’re already in. Open Level Up Challenge on Home.',
    paid:'Payment confirmed. Your place is reserved. Tap Join in Balance to start.',
    client:'Your current coaching covers Level Up Challenge. Tap Join in Balance to secure your place.',
    direct:'Shannon has confirmed your coaching. Tap Join in Balance to secure your place.',
    legacy:'Your previous entry is recognised. Tap Join in Balance to rejoin.',
    standard:'No current payment matched this account. Check the email above before you pay.',
    holding:'Checkout is pending. Resume it or cancel your reservation. We’ll check again before confirming.',
    review:'Your account is awaiting a payment check. Please don’t pay again. Check back here for confirmation.',
    verify:'Confirm your email, then check again.',
    signin:'Use the same account here and in the app.',
    unavailable:'No places are available right now. Check again later.',
    closed:'Registration has ended.',
    retry:'We couldn’t verify your entry. Please check again before paying.'
  };
  function button(label,fn,primary=false) {
    const b = document.createElement('button');
    b.textContent=label;
    if (primary) b.className='button';
    b.onclick=fn;
    actions.append(b);
  }
  async function call(action,email) {
    const session=(await auth.getSession()).data.session;
    if (!session) return {state:'signin'};
    if (account && session.user.id!==account) throw Error();
    account=session.user.id;
    el('account').textContent='Signed in as '+session.user.email;
    const res=await fetch('/.netlify/functions/level-up-entry',{
      method:'POST',headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
      body:JSON.stringify({action,email})
    });
    const result=await res.json();
    if ((await auth.getSession()).data.session?.user.id!==session.user.id) throw Error();
    return result;
  }
  async function admin(action,email) {
    const box=el('decision');
    box.textContent='Checking…';
    try {
      const result=await call(action,email);
      if (!('requests' in result)) throw Error();
      el('requests').textContent=result.requests?.join(', ') || 'No pending requests.';
      box.textContent=action==='queue' ? '' : 'Saved for '+email;
    } catch {box.textContent='No confirmation. Check the verified email and any open checkout.';}
  }
  el('manager').querySelector('form').onsubmit=event=>{
    event.preventDefault();
    const email=el('client-email').value.trim(), choice=event.submitter.value;
    if (confirm((choice==='direct' ? 'I verified current coaching payment for ' : 'Allow checkout for ')+email+'?')) admin(choice,email);
  };
  async function run(action='check') {
    const current=++seq;
    el('download').hidden=el('manager').hidden=true;
    actions.replaceChildren();
    status.textContent='Checking entry…';
    let result;
    try { result=auth ? await call(action) : {state:'signin'}; }
    catch {result={state:'retry'};}
    if (current!==seq) return;
    if (action==='checkout' && result.url) return location.assign(result.url);
    const state=result.state;
    status.textContent=messages[state] || messages.retry;
    if (state==='signin') { actions.append(signIn);return; }
    if (result.manager) {
      el('manager').hidden=false;
      await admin('queue');
    }
    if (['client','direct','legacy','joined','paid'].includes(state)) el('download').hidden=false;
    else {
      if (state==='standard') {
        button('Pay A$60 once',()=>run('checkout'),true);
        button('I already pay Shannon · Request a check',()=>run('review'));
      }
      if (state==='holding') {
        button('Resume checkout',()=>run('checkout'),true);
        button('Cancel checkout',()=>run('cancel'));
      }
      if (state!=='closed') button('Check again',()=>run());
    }
    button('Switch account',async()=>{
      await auth.signOut({scope:'local'});
      location.assign(signIn.href);
    });
  }
  window.addEventListener('pageshow',event=>{ if (event.persisted) location.reload(); });
  run();
})();
