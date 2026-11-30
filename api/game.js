export default async function handler(req,res){
 if(req.method!=='POST')return res.status(405).json({ok:false,error:'Method not allowed'});
 const botToken=process.env.TELEGRAM_BOT_TOKEN;
 if(!botToken)return res.status(503).json({ok:false,error:'Game service is not configured'});
 try{
  const upstream=await fetch('https://epuspknylfyjszqdybja.supabase.co/functions/v1/game',{
   method:'POST',
   headers:{'Content-Type':'application/json','Accept':'application/json','x-telegram-bot-token':botToken},
   body:JSON.stringify(req.body||{})
  });
  const body=await upstream.text();
  res.status(upstream.status);
  res.setHeader('Content-Type',upstream.headers.get('content-type')||'application/json; charset=utf-8');
  res.setHeader('Cache-Control','no-store, max-age=0');
  return res.end(body);
 }catch(error){
  console.error('Supabase game proxy:',error?.message||error);
  return res.status(503).json({ok:false,error:'Game service temporarily unavailable'});
 }
}
