import assets from '../../.netlify/course-assets.mjs';
const headers={'Cache-Control':'private, no-store','Netlify-CDN-Cache-Control':'no-store','Content-Type':'application/javascript','Vary':'Authorization'};
export default async function(request:Request){
 const deny=(status:number)=>new Response(null,{status,headers});
 const authorization=request.headers.get('authorization')||'';
 if(request.method!=='GET'||!/^Bearer [^ ]+$/i.test(authorization))return deny(401);
 const base=process.env.SUPABASE_URL||'https://hzapaorxqboevxnumxkv.supabase.co';
 const apikey=process.env.SUPABASE_ANON_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY;
 if(!apikey)return deny(503);
 const options={headers:{authorization,apikey}};
 const [auth,lock]=await Promise.all([fetch(base+'/auth/v1/user',options),fetch(base+'/rest/v1/rpc/my_balance_courses_locked',{headers:{...options.headers,'Content-Type':'application/json'},method:'POST',body:'{}'})]);
 if(!auth.ok||!lock.ok||await lock.json()!==false)return deny(403);
 const user=await auth.json();
 if(!user.id||user.id!==request.headers.get('x-course-user'))return deny(403);
 const coach=user.id==='00a6605e-8edb-4917-85ba-24a23f179059';
 return new Response((coach?assets.coach+'\n':'')+assets.player,{headers});
}
