export async function confirmCoachingTimes(doc,id,env,send=fetch){
 if(!doc.appointments?.length)return;
 const encoder=new TextEncoder(),stamp=String(Date.now());
 const key=env.get('SUPABASE_SERVICE_ROLE_KEY')||env.get('SUPABASE_SERVICE_KEY');
 if(!key)throw Error('Booking unavailable');
 const k=await crypto.subtle.importKey('raw',encoder.encode(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const mac=new Uint8Array(await crypto.subtle.sign('HMAC',k,encoder.encode('confirm:'+id+':'+stamp)));
 const proof=Array.from(mac,b=>b.toString(16).padStart(2,'0')).join('');
 const response=await send('https://balanceneurosciencefitness.com/api/booking?mode=confirm-package',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,stamp,proof})}).catch(()=>null);
 if(!response?.ok)throw Object.assign(Error('Calendar confirmation needs retry'),{standardTextMembership:true});
}
