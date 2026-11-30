const APP_URL='https://hamster-criminal-site-mogg3.vercel.app/?v=20261130-15';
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
  if(req.method!=='POST') return send(res,405,{ok:false});
  const expected=process.env.TELEGRAM_WEBHOOK_SECRET||'';
  const received=req.headers['x-telegram-bot-api-secret-token']||'';
  if(!expected||received!==expected) return send(res,401,{ok:false});
  try{
    const update=typeof req.body==='string'?JSON.parse(req.body):(req.body||{});
    const message=update.message;
    if(!message?.chat?.id) return send(res,200,{ok:true});
    const text=typeof message.text==='string'?message.text:'';
    const chatId=message.chat.id;
    if(/^\/start(?:@\w+)?(?:\s|$)/i.test(text)){
      await telegram('setChatMenuButton',{chat_id:chatId,menu_button:{type:'web_app',text:'Играть',web_app:{url:APP_URL}}});
      await telegram('sendMessage',{
        chat_id:chatId,
        text:'🐹 Добро пожаловать в «Хамстер Криминал»!\nОткрывай игру только через эту кнопку Telegram.',
        reply_markup:{inline_keyboard:[[{text:'🎮 Играть',web_app:{url:APP_URL}}]]}
      });
    }else if(/^\/help(?:@\w+)?(?:\s|$)/i.test(text)){
      await telegram('sendMessage',{chat_id:chatId,text:'Нажми кнопку «Играть», чтобы открыть игру. Прогресс сохраняется на этом устройстве.'});
    }else{
      await telegram('sendMessage',{chat_id:chatId,text:'Чтобы начать играть, нажми кнопку «Играть» ниже.',reply_markup:{inline_keyboard:[[{text:'🎮 Играть',web_app:{url:APP_URL}}]]}});
    }
    return send(res,200,{ok:true});
  }catch(error){
    console.error('Telegram webhook error:',error?.message||error);
    return send(res,200,{ok:true});
  }
}
