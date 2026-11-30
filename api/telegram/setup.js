import { timingSafeEqual } from 'node:crypto';
const APP_ORIGIN='https://hamster-criminal-site.vercel.app';
const APP_URL=APP_ORIGIN+'/?v=20261130-full-transfer-1';
const WEBHOOK_URL=APP_ORIGIN+'/api/telegram/webhook';
const BOT_TOKEN=process.env.TELEGRAM_BOT_TOKEN;
async function telegram(method,payload){
  if(!BOT_TOKEN) throw new Error('TELEGRAM_BOT_TOKEN is missing');
  const r=await fetch('https://api.telegram.org/bot'+BOT_TOKEN+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const d=await r.json(); if(!r.ok||!d.ok) throw new Error(d.description||('Telegram API '+method+' failed')); return d.result;
}
function send(res,status,payload){res.status(status).setHeader('Content-Type','application/json; charset=utf-8').setHeader('Cache-Control','no-store, max-age=0').end(JSON.stringify(payload))}
export default async function handler(req,res){
  if(req.method!=='GET'&&req.method!=='POST') return send(res,405,{ok:false,error:'Method not allowed'});
  const expected=process.env.TELEGRAM_SETUP_KEY||'',received=String(req.query?.key||req.headers['x-setup-key']||'');
  const a=Buffer.from(expected),b=Buffer.from(received);
  if(!expected||a.length!==b.length||!timingSafeEqual(a,b)) return send(res,403,{ok:false,error:'Forbidden'});
  try{
    const secret=process.env.TELEGRAM_WEBHOOK_SECRET;
    if(!secret) throw new Error('TELEGRAM_WEBHOOK_SECRET is missing');
    const bot=await telegram('getMe',{});
    await telegram('setWebhook',{url:WEBHOOK_URL,secret_token:secret,allowed_updates:['message'],drop_pending_updates:false});
    const webhookInfo=await telegram('getWebhookInfo',{});
    if(webhookInfo.url!==WEBHOOK_URL) throw new Error('Telegram webhook URL verification failed');
    const menu=await telegram('setChatMenuButton',{menu_button:{type:'web_app',text:'Играть',web_app:{url:APP_URL}}});
    const commands=await telegram('setMyCommands',{commands:[{command:'start',description:'Открыть игру'},{command:'help',description:'Помощь'}]});
    return send(res,200,{ok:true,bot:bot.username,webhook:true,webhookUrl:webhookInfo.url,pendingUpdates:webhookInfo.pending_update_count,menuButton:menu,commands,miniAppUrl:APP_URL});
  }catch(error){console.error('Telegram setup error:',error?.message||error);return send(res,500,{ok:false,error:error?.message||'Telegram setup failed'})}
}