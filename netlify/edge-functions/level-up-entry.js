import {service} from './lib/level-up-entry.js';

export default async function entry(req) {
  const headers = {'Cache-Control':'private, no-store'};
  if (req.method!=='POST') return new Response(null,{status:405,headers});
  if (req.headers.get('sec-fetch-site')==='cross-site') return new Response(null,{status:403,headers});
  try {
    const result = await service().request(req);
    return Response.json(result,{headers,status:result.state==='signin' ? 401 : 200});
  } catch {
    return Response.json({state:'retry'},{status:503,headers});
  }
}
