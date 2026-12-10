import { createClient } from 'npm:@supabase/supabase-js@2.89.0';
import { createTravelService, TravelError } from './core.mjs';
const env=Deno.env.toObject();
const admin=createClient(env.SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_SECRET_KEY,{auth:{persistSession:false,autoRefreshToken:false}});

Deno.serve(async req=>{
 const origin=req.headers.get('origin')||'',allowed=(env.TRIPTRAIL_ALLOWED_ORIGINS||'').split(',').map(s=>s.trim());
 const headers={'Content-Type':'application/json','Cache-Control':'no-store, private','Pragma':'no-cache','Access-Control-Allow-Origin':allowed.includes(origin)?origin:'null','Vary':'Origin','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS'};
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST'||origin&&!allowed.includes(origin))return new Response(JSON.stringify({message:'Request not allowed.'}),{status:403,headers});
 try{
  const bearer=req.headers.get('authorization')?.replace(/^Bearer\s+/i,'');if(!bearer)throw new TravelError('Sign in to use travel services.',401);
  const {data,error}=await admin.auth.getUser(bearer);if(error||!data.user)throw new TravelError('Invalid session.',401);
  const text=await req.text();if(text.length>1000000)throw new TravelError('Request too large.',413);
  const travel=createTravelService({env,signal:req.signal,rpc:async(name:string,args:object)=>{const {data,error}=await admin.rpc(name,args);if(error)throw new Error('Travel database unavailable.');return data}});
  const result=await travel(data.user.id,JSON.parse(text));return new Response(JSON.stringify(result),{headers});
 }catch(error){const known=error instanceof TravelError;return new Response(JSON.stringify({message:known?error.message:'Travel service unavailable.',code:known?error.code:'unavailable'}),{status:known?error.status:503,headers})}
});
