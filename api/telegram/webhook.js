const APP_ORIGIN='https://hamster-criminal-site.vercel.app';
const APP_URL=APP_ORIGIN+'/?v=20261130-full-transfer-1';
const BOT_TOKEN=process.env.TELEGRAM_BOT_TOKEN;
async function telegram(method,payload){
  if(!BOT_TOKEN) throw new Error('TELEGRAM_BOT_TOKEN is missing');
  const r=await fetch('https://api.telegram.org/bot'+BOT_TOKEN+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const d=await r.json(); if(!r.ok||!d.ok) throw new Error(d.description||('Telegram API '+method+' failed')); return d.result;
}
function send(res,status,payload){res.status(status).setHeader('Content-Type','application/json; charset=utf-8').setHeader('Cache-Control','no-store, max-age=0').end(JSON.stringify(payload))}
export default async function handler(req,res){
  if(req.method==='GET') return send(res,200,{ok:true,endpoint:'telegram-webhook',appUrl:APP_URL});
  if(req.method!=='POST') return send(res,405,{ok:false});
  const expected=process.env.TELEGRAM_WEBHOOK_SECRET||'',received=req.headers['x-telegram-bot-api-secret-token']||'';
  if(!expected||received!==expected) return send(res,401,{ok:false});
  try{
    const update=typeof req.body==='string'?JSON.parse(req.body):(req.body||{});
    const message=update.message;if(!message?.chat?.id)return send(res,200,{ok:true});
    const messageText=typeof message.text==='string'?message.text:'',chatId=message.chat.id,isPrivate=message.chat.type==='private';
    if(/^\/start(?:@\w+)?(?:\s|$)/i.test(messageText)){
      if(isPrivate){
        await telegram('setChatMenuButton',{chat_id:chatId,menu_button:{type:'web_app',text:'Играть',web_app:{url:APP_URL}}});
        await telegram('sendMessage',{chat_id:chatId,text:'🐹 Добро пожаловать в «Хамстер Криминал»!\nНажми кнопку ниже, чтобы открыть игру.',reply_markup:{inline_keyboard:[[{text:'🎮 Играть',web_app:{url:APP_URL}}]]}});
      }else await telegram('sendMessage',{chat_id:chatId,text:'Открой бота в личном чате и нажми /start.'});
    }else if(/^\/help(?:@\w+)?(?:\s|$)/i.test(messageText)){
      await telegram('sendMessage',{chat_id:chatId,text:'Нажми кнопку «Играть», чтобы открыть игру. Прогресс сохраняется на этом устройстве.'});
    }else if(isPrivate){
      await telegram('sendMessage',{chat_id:chatId,text:'Чтобы начать играть, нажми кнопку «Играть» ниже.',reply_markup:{inline_keyboard:[[{text:'🎮 Играть',web_app:{url:APP_URL}}]]}});
    }
    return send(res,200,{ok:true});
  }catch(error){console.error('Telegram webhook error:',error?.message||error);return send(res,500,{ok:false})}
}