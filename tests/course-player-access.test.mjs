import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const src=fs.readFileSync('netlify/modern-functions/course-player.mts','utf8')
 .replace(/^import .*$/m,'').replace('export default async function','async function serve')
 .replace(':Request','').replace(':number','');
for(const [name,id,locked,status,content] of [
 ['anonymous','',false,401,''],['expired','client',true,403,''],['unavailable','client',null,403,''],
 ['different caller','spoof',false,403,''],['paid','client',false,200,'player'],
 ['review','00a6605e-8edb-4917-85ba-24a23f179059',false,200,'coach\nplayer']
])test(name,async()=>{
 const serve=vm.runInNewContext(src+';serve',{Response,assets:{player:'player',coach:'coach'},process:{env:{SUPABASE_ANON_KEY:'test'}},
 fetch:async(url,o)=>{
 assert.equal(o.headers.authorization,'Bearer test');
 return Response.json(url.endsWith('user')?{id:id==='spoof'?'client':id}:locked);
 }});
 const response=await serve(new Request('https://example.org',{headers:{authorization:id?'Bearer test':'','x-course-user':id}}));
 assert.equal(response.status,status);
 assert.match(response.headers.get('cache-control'),/no-store/);
 assert.equal(await response.text(),content);
});
