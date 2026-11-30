export default async function handler(req,res){
 if(req.method!=='GET')return res.status(405).json({ok:false,error:'Method not allowed'});
 try{
  const query=new URL(req.url,'https://vercel.invalid').search;
  const upstream=await fetch('https://epuspknylfyjszqdybja.supabase.co/functions/v1/market'+query,{headers:{'Accept':'application/json','Cache-Control':'no-cache'}});
  const body=await upstream.text();
  res.status(upstream.status);
  res.setHeader('Content-Type',upstream.headers.get('content-type')||'application/json; charset=utf-8');
  res.setHeader('Cache-Control','no-store, max-age=0');
  return res.end(body);
 }catch(error){
  console.error('Supabase market proxy:',error?.message||error);
  return res.status(503).json({ok:false,error:'Market temporarily unavailable'});
 }
}
