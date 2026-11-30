import { timingSafeEqual } from 'node:crypto';
const APP_URL='https://hamster-criminal-site-mogg3.vercel.app/?v=20261130-03';
const BOT_TOKEN=process.env.TELEGRAM_BOT_TOKEN;
async function telegram(method,payload){
  if(!BOT_TOKEN) throw new Error('TELEGRAM_BOT_TOKEN is missing');
  const response=await fetch('https://api.telegram.org/bot'+BOT_TOKEN+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const data=await response.json();
  if(!response.ok||!data.ok) throw new Error(data.description||('Telegram API '+method+' failed'));
  return data.result;
}
function send(res,status,payload){res.status(status).setHeader('Content-Type','application/json; charset=utf-8').end(JSON.stringify(payload))}
export default async function handler(req,res){
  if(req.method!=='GET') return send(res,405,{ok:false,error:'Method not allowed'});
  const expected=process.env.TELEGRAM_SETUP_KEY||'';
  const received=String(req.query?.key||'');
  if(!expected||received.length!==expected.length||!timingSafeEqual(Buffer.from(received),Buffer.from(expected))) return send(res,403,{ok:false,error:'Forbidden'});
  try{
    const secret=process.env.TELEGRAM_WEBHOOK_SECRET;
    if(!secret) throw new Error('TELEGRAM_WEBHOOK_SECRET is missing');
    const bot=await telegram('getMe',{});
    const webhook=await telegram('setWebhook',{url:APP_URL+'/api/telegram/webhook',secret_token:secret,allowed_updates:['message'],drop_pending_updates:false});
    const menu=await telegram('setChatMenuButton',{menu_button:{type:'web_app',text:'Играть',web_app:{url:APP_URL}}});
    const commands=await telegram('setMyCommands',{commands:[{command:'start',description:'Открыть игру'},{command:'help',description:'Помощь'}]});
    return send(res,200,{ok:true,bot:bot.username,webhook,menuButton:menu,commands,miniAppUrl:APP_URL});
  }catch(error){
    console.error('Telegram setup error:',error?.message||error);
    return send(res,500,{ok:false,error:error?.message||'Telegram setup failed'});
  }
}
