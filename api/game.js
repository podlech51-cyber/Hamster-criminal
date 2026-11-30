import { createHmac, timingSafeEqual } from 'node:crypto';
import { Pool, neonConfig } from '@neondatabase/serverless';
import ws from 'ws';
import { CLICK, HOUR, ENG, LGT, LGN, TASKS, DAILY_FIXED, DAILY_MULT, CIPHER_TARGET } from '../lib/game-config.js';

neonConfig.webSocketConstructor = ws;

function dbPool(){
  if(!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  return new Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 8000 });
}
function defaultState(){
  return {coins:0,total:0,taps:0,en:1000,lc:Array(CLICK.length).fill(0),lh:Array(HOUR.length).fill(0),le:[0,0,0],ts:Date.now(),dr:{d:0,last:''},maxS:0,bt:0,coco:0,fd:[0,0,0,0,0],ci:0,tk:{},lg:0,dq:{d:'',fe:0,tb:0,fT:0},lr:{},boostUntil:0,boostMul:1};
}
function normalizeState(input){
  const s={...defaultState(),...(input&&typeof input==='object'?input:{})};
  for(const key of ['coins','total','taps','en','maxS','bt','coco','ci','lg']){
    const n=Number(s[key]);s[key]=Number.isFinite(n)&&n>=0?n:0;
  }
  for(const [key,len] of [['lc',CLICK.length],['lh',HOUR.length],['le',3],['fd',5]]){
    if(!Array.isArray(s[key]))s[key]=Array(len).fill(0);
    s[key]=Array.from({length:len},(_,i)=>{const n=Number(s[key][i]||0);return Number.isFinite(n)&&n>=0?Math.min(n,1e9):0});
  }
  if(!s.dr||typeof s.dr!=='object')s.dr={d:0,last:''};
  if(!s.dq||typeof s.dq!=='object')s.dq={d:'',fe:0,tb:0,fT:0};
  if(!s.tk||typeof s.tk!=='object')s.tk={};
  if(!s.lr||typeof s.lr!=='object')s.lr={};
  s.boostUntil=Number(s.boostUntil)||0;s.boostMul=Number(s.boostMul)||1;
  return s;
}
function validateInitData(raw){
  const token=process.env.TELEGRAM_BOT_TOKEN;
  if(!token)throw Object.assign(new Error('TELEGRAM_BOT_TOKEN is not configured'),{status:500});
  if(typeof raw!=='string'||raw.length<1||raw.length>8192)throw Object.assign(new Error('Missing or invalid Telegram launch data'),{status:401});
  const params=new URLSearchParams(raw),receivedHash=params.get('hash');
  if(!receivedHash||!/^[a-f0-9]{64}$/i.test(receivedHash))throw new Error('Invalid Telegram signature');
  params.delete('hash');
  const dataCheck=[...params.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>key+'='+value).join('\n');
  const secretKey=createHmac('sha256','WebAppData').update(token).digest();
  const calculated=createHmac('sha256',secretKey).update(dataCheck).digest(),received=Buffer.from(receivedHash,'hex');
  if(received.length!==calculated.length||!timingSafeEqual(received,calculated))throw new Error('Invalid Telegram signature');
  const authDate=Number(params.get('auth_date')),now=Math.floor(Date.now()/1000);
  if(!Number.isFinite(authDate)||authDate>now+60||now-authDate>86400)throw new Error('Telegram session expired; reopen the Mini App');
  const rawUser=params.get('user');if(!rawUser)throw new Error('Telegram user information is missing');
  const user=JSON.parse(rawUser);if(!user||!user.id||user.is_bot)throw new Error('Invalid Telegram user');
  return {id:String(user.id),username:typeof user.username==='string'?user.username:null,firstName:typeof user.first_name==='string'?user.first_name:null};
}
function kyivDate(ms=Date.now()){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(ms));
  const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day;
}
function dayDiff(a,b){
  if(!a||!b)return 999;
  const pa=a.split('-').map(Number),pb=b.split('-').map(Number);
  return Math.round((Date.UTC(...pa.slice(0,1),pa[1]-1,pa[2])-Date.UTC(pb[0],pb[1]-1,pb[2]))/86400000);
}
function nice(x){if(!Number.isFinite(x)||x<=0)return 0;const e=Math.pow(10,Math.floor(Math.log10(x))-1);return Math.round(x/e)*e}
function levelIndex(total){let k=0;for(let i=0;i<LGT.length;i++)if(total>=LGT[i])k=i;return k}
function perHour(s){return HOUR.reduce((sum,it,i)=>sum+it.v*s.lh[i]*(it.m&&s.lh[i]>=it.ml?it.m:1),0)}
function tapPower(s,now){const factor=s.boostUntil>now?s.boostMul:1;return factor*(1+CLICK.reduce((sum,it,i)=>sum+it.v*s.lc[i],0))}
function maxEnergy(s){return 1000+200*s.le[0]}
function regen(s){return .3+.1*s.le[1]}
function offlineCap(s){return (2+s.le[2])*3600}
function gain(s,amount){
  if(!Number.isFinite(amount)||amount<=0)return;
  const safe=Math.min(amount,1e300);s.coins=Math.min(1e300,s.coins+safe);s.total=Math.min(1e300,s.total+safe);
}
function costN(it,level,count){if(count<=0)return 0;return it.b*Math.pow(it.g,level)*(Math.pow(it.g,count)-1)/(it.g-1)}
function maxN(it,level,coins){
  const raw=coins*(it.g-1)/(it.b*Math.pow(it.g,level));
  if(raw<=0)return 0;
  return Math.max(0,Math.min(1000,Math.floor(Math.log(raw+1)/Math.log(it.g))));
}
function dailyState(s,now){
  const today=kyivDate(now),last=s.dr.last||'',diff=dayDiff(today,last);
  return {today,done:last===today,day:!last||diff!==1?1:Math.min((Number(s.dr.d)||0)+1,10)};
}
function dailyReward(s,day){return Math.max(DAILY_FIXED[day-1]||0,perHour(s)*(DAILY_MULT[day-1]||0))}
function dailyBoostState(s,now){
  const today=kyivDate(now);
  if(s.dq.d!==today)s.dq={d:today,fe:0,tb:0,fT:0};
  return s.dq;
}
function leagueReward(i){
  const multiplier=i===LGN.length-1?5:i===LGN.indexOf('Хомяк с Агробулла')?3:i%5===0?2:1;
  return i?nice(LGT[i]*.08)*multiplier:0;
}
function accrue(s,lastSeen,now){
  const last=lastSeen?new Date(lastSeen).getTime():now;
  const elapsed=Math.max(0,Math.min((now-last)/1000,offlineCap(s)));
  if(elapsed>0){gain(s,perHour(s)/3600*elapsed);s.en=Math.min(maxEnergy(s),s.en+regen(s)*elapsed)}
  s.ts=now;
  if(s.boostUntil<=now){s.boostUntil=0;s.boostMul=1}
}
function validIndex(value,max){const n=Number(value);return Number.isInteger(n)&&n>=0&&n<max?n:-1}
function send(res,status,payload){res.status(status).setHeader('Cache-Control','no-store').setHeader('Content-Type','application/json; charset=utf-8').end(JSON.stringify(payload))}
async function ensureSchema(client){
  await client.query(`CREATE TABLE IF NOT EXISTS hamster_players (
    telegram_id TEXT PRIMARY KEY,
    username TEXT,
    first_name TEXT,
    state JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await client.query('ALTER TABLE hamster_players ADD COLUMN IF NOT EXISTS last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW()');
  await client.query('ALTER TABLE hamster_players ADD COLUMN IF NOT EXISTS request_window_at TIMESTAMPTZ NOT NULL DEFAULT NOW()');
  await client.query('ALTER TABLE hamster_players ADD COLUMN IF NOT EXISTS request_count INTEGER NOT NULL DEFAULT 0');
  await client.query('ALTER TABLE hamster_players ADD COLUMN IF NOT EXISTS tap_window_at TIMESTAMPTZ NOT NULL DEFAULT NOW()');
  await client.query('ALTER TABLE hamster_players ADD COLUMN IF NOT EXISTS tap_count INTEGER NOT NULL DEFAULT 0');
  await client.query('ALTER TABLE hamster_players ADD COLUMN IF NOT EXISTS tap_tokens DOUBLE PRECISION NOT NULL DEFAULT 8');
  await client.query('ALTER TABLE hamster_players ADD COLUMN IF NOT EXISTS tap_refill_at TIMESTAMPTZ NOT NULL DEFAULT NOW()');
  await client.query("ALTER TABLE hamster_players ADD COLUMN IF NOT EXISTS tap_day TEXT NOT NULL DEFAULT ''");
  await client.query('ALTER TABLE hamster_players ADD COLUMN IF NOT EXISTS tap_daily_count INTEGER NOT NULL DEFAULT 0');
  await client.query('ALTER TABLE hamster_players ADD COLUMN IF NOT EXISTS last_coco_at TIMESTAMPTZ');
  await client.query(`CREATE TABLE IF NOT EXISTS hamster_action_log (
    telegram_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    response JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (telegram_id, request_id)
  )`);
  await client.query(`CREATE TABLE IF NOT EXISTS hamster_game_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
}
function applyAction(s,action,payload,row,now){
  let message='',reward=0;
  const q=dailyBoostState(s,now);
  if(action==='tick'||action==='load'){}
  else if(action==='tap'){
    const count=Number(payload.count);
    if(!Number.isInteger(count)||count<1||count>5)throw Object.assign(new Error('Invalid tap batch'),{status:400});
    const tapDay=kyivDate(now);
    if(row.tap_day!==tapDay){row.tap_day=tapDay;row.tap_daily_count=0}
    if((Number(row.tap_daily_count)||0)+count>100000)throw Object.assign(new Error('Достигнут дневной лимит кликов. Попробуй завтра.'),{status:429});
    const refillAt=new Date(row.tap_refill_at).getTime();
    row.tap_tokens=Math.min(5,Math.max(0,Number(row.tap_tokens)||0)+Math.max(0,now-refillAt)/1000*5);
    row.tap_refill_at=new Date(now);
    if(row.tap_tokens+1e-9<count)throw Object.assign(new Error('Слишком быстрые клики. Попробуй чуть медленнее.'),{status:429});
    row.tap_tokens-=count;
    row.tap_count+=count;
    let accepted=0;
    for(let i=0;i<count;i++){
      const free=s.boostUntil>now;
      if(s.en<1&&!free)break;
      if(!free)s.en-=1;
      const value=tapPower(s,now);gain(s,value);accepted++;s.taps++;
    }
    row.tap_daily_count=(Number(row.tap_daily_count)||0)+accepted;
    if(accepted<count)message='Недостаточно энергии';
    reward=accepted*tapPower(s,now)/(s.boostUntil>now?s.boostMul:1);
  }else if(action==='buy'){
    const category=payload.category,index=Number(payload.index),mode=String(payload.mode||'1');
    const items=category==='c'?CLICK:category==='h'?HOUR:category==='e'?ENG:null;
    if(!items||!Number.isInteger(index)||index<0||index>=items.length)throw Object.assign(new Error('Улучшение не найдено'),{status:400});
    const it=items[index],level=category==='c'?s.lc[index]:category==='h'?s.lh[index]:s.le[index];
    const count=category==='e'?(level>=it.max?0:1):mode==='max'?maxN(it,level,s.coins):mode==='10'?10:1;
    if(!count)throw Object.assign(new Error('Максимальный уровень уже достигнут или недостаточно монет'),{status:409});
    const cost=costN(it,level,count);
    if(!Number.isFinite(cost)||cost>s.coins)throw Object.assign(new Error('Не хватает хамстеркоинов'),{status:409});
    s.coins-=cost;
    if(category==='c')s.lc[index]+=count;else if(category==='h')s.lh[index]+=count;else s.le[index]+=count;
    s.bt+=count;s.en=Math.min(s.en,maxEnergy(s));
    message='Улучшение куплено';reward=-cost;
  }else if(action==='daily'){
    const info=dailyState(s,now);
    if(info.done)throw Object.assign(new Error('Награда за сегодня уже получена'),{status:409});
    reward=dailyReward(s,info.day);gain(s,reward);s.dr={d:info.day,last:info.today};s.maxS=Math.max(s.maxS,info.day);message='День '+info.day+': +'+Math.floor(reward).toLocaleString('ru-RU');
  }else if(action==='findLetter'){
    const index=validIndex(payload.index,5);
    if(index<0)throw Object.assign(new Error('Буква не найдена'),{status:400});
    if(s.fd[index])throw Object.assign(new Error('Эта буква уже собрана'),{status:409});
    s.fd[index]=1;reward=Math.max(100,tapPower(s,now)*20);gain(s,reward);message='Найдена буква №'+(index+1)+': +'+Math.floor(reward).toLocaleString('ru-RU');
  }else if(action==='solveCipher'){
    if(s.ci)throw Object.assign(new Error('Секретный код уже разгадан'),{status:409});
    if(!s.fd.every(Boolean)||String(payload.sequence||'')!==CIPHER_TARGET)throw Object.assign(new Error('Секретный код пока не собран'),{status:403});
    s.ci=1;reward=Math.max(1e5,perHour(s));gain(s,reward);message='Код принят! +'+Math.floor(reward).toLocaleString('ru-RU');
  }else if(action==='task'){
    const index=validIndex(payload.index,TASKS.length);
    if(index<0)throw Object.assign(new Error('Задание не найдено'),{status:400});
    s.lg=levelIndex(s.total);
    const task=TASKS[index],progress=task[2]==='lg'?s.lg:Number(s[task[2]]||0);
    if(progress<task[3])throw Object.assign(new Error('Задание ещё не выполнено'),{status:409});
    if(s.tk[index])throw Object.assign(new Error('Награда за задание уже получена'),{status:409});
    s.tk[index]=1;reward=task[4];gain(s,reward);message='Награда: +'+Math.floor(reward).toLocaleString('ru-RU');
  }else if(action==='energy'){
    if(q.fe>=6)throw Object.assign(new Error('На сегодня всё (6 из 6)'),{status:409});
    if(q.fT&&now-q.fT<3600000)throw Object.assign(new Error('Энергия ещё восстанавливается'),{status:409});
    q.fe++;q.fT=now;s.en=maxEnergy(s);message='Энергия полностью восстановлена';
  }else if(action==='turbo'){
    if(q.tb>=3||s.boostUntil>now)throw Object.assign(new Error('Турбо сейчас недоступно'),{status:409});
    q.tb++;s.boostMul=5;s.boostUntil=now+20000;message='Турбо! 20 секунд ×5';
  }else if(action==='coco'){
    const last=row.last_coco_at?new Date(row.last_coco_at).getTime():0;
    if(last&&now-last<45000)throw Object.assign(new Error('Семечко пока не появилось'),{status:429});
    row.last_coco_at=new Date(now);s.coco++;
    if(Math.random()<.55){s.boostMul=7;s.boostUntil=now+15000;message='Хомячий кураж! 15 секунд клик ×7 и энергия не тратится'}
    else{reward=Math.max(perHour(s)*.15,tapPower(s,now)*100);gain(s,reward);message='Золотая находка: +'+Math.floor(reward).toLocaleString('ru-RU')}
  }else if(action==='league'){
    const index=Number(payload.index),current=levelIndex(s.total);
    if(!Number.isInteger(index)||index<1||index>=LGN.length||index>current||s.lr[index])throw Object.assign(new Error('Награда лиги недоступна'),{status:409});
    s.lr[index]=1;reward=leagueReward(index);gain(s,reward);s.en=maxEnergy(s);message='Награда лиги: +'+Math.floor(reward).toLocaleString('ru-RU');
  }else if(action==='leagueAll'){
    const current=levelIndex(s.total);let total=0;
    for(let index=1;index<=current;index++)if(!s.lr[index]){s.lr[index]=1;total+=leagueReward(index)}
    if(total<=0)throw Object.assign(new Error('Новых наград нет'),{status:409});
    reward=total;gain(s,total);s.en=maxEnergy(s);message='Награды лиг: +'+Math.floor(total).toLocaleString('ru-RU');
  }else{
    throw Object.assign(new Error('Unknown action'),{status:400});
  }
  s.lg=levelIndex(s.total);
  return {reward,message};
}
export default async function handler(req,res){
  if(req.method!=='POST')return send(res,405,{ok:false,error:'Method not allowed'});
  let pool,client;
  try{
    const body=typeof req.body==='string'?JSON.parse(req.body):(req.body||{});
    const user=validateInitData(body.initData),action=String(body.action||'');
    if(!['load','tick','tap','buy','daily','findLetter','solveCipher','task','energy','turbo','coco','league','leagueAll'].includes(action))return send(res,400,{ok:false,error:'Unknown action'});
    if(JSON.stringify(body).length>16000)return send(res,413,{ok:false,error:'Request too large'});
    const requestId=String(body.requestId||'');
    if(!['load','tick'].includes(action)&&! /^[A-Za-z0-9_-]{16,80}$/.test(requestId))return send(res,400,{ok:false,error:'Missing request id'});
    pool=dbPool();client=await pool.connect();
    await ensureSchema(client);
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(1730420301)');
    const resetMarker='global-reset-2026-11-30-a';
    const marker=await client.query("SELECT value FROM hamster_game_meta WHERE key='progress_reset'");
    if(!marker.rows.length||marker.rows[0].value!==resetMarker){
      await client.query('DELETE FROM hamster_action_log');
      await client.query('DELETE FROM hamster_players');
      await client.query("INSERT INTO hamster_game_meta (key,value,updated_at) VALUES ('progress_reset',$1,NOW()) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW()",[resetMarker]);
    }
    const defaults=JSON.stringify(defaultState());
    await client.query(`INSERT INTO hamster_players (telegram_id,username,first_name,state,last_seen)
      VALUES ($1,$2,$3,$4::jsonb,NOW()) ON CONFLICT (telegram_id) DO NOTHING`,[user.id,user.username,user.firstName,defaults]);
    const selected=await client.query('SELECT * FROM hamster_players WHERE telegram_id=$1 FOR UPDATE',[user.id]);
    const row=selected.rows[0],now=Date.now();
    const prior=requestId?await client.query('SELECT response FROM hamster_action_log WHERE telegram_id=$1 AND request_id=$2',[user.id,requestId]):{rows:[]};
    if(prior.rows.length){await client.query('COMMIT');return send(res,200,prior.rows[0].response)}
    if(now-new Date(row.request_window_at).getTime()>=10000){row.request_window_at=new Date(now);row.request_count=0}
    row.request_count++;
    if(row.request_count>30){await client.query('ROLLBACK');return send(res,429,{ok:false,error:'Слишком много запросов. Подожди немного.'})}
    let state=normalizeState(row.state);
    accrue(state,row.last_seen,now);
    const outcome=applyAction(state,action,body.payload||{},row,now);
    state.ts=now;
    const response={ok:true,state,message:outcome.message||'',reward:outcome.reward||0};
    await client.query(`UPDATE hamster_players SET username=$2,first_name=$3,state=$4::jsonb,last_seen=NOW(),
      request_window_at=$5,request_count=$6,tap_window_at=$7,tap_count=$8,last_coco_at=$9,tap_tokens=$10,tap_refill_at=$11,tap_day=$12,tap_daily_count=$13,updated_at=NOW()
      WHERE telegram_id=$1`,[user.id,user.username,user.firstName,JSON.stringify(state),row.request_window_at,row.request_count,row.tap_window_at,row.tap_count,row.last_coco_at,row.tap_tokens,row.tap_refill_at,row.tap_day,row.tap_daily_count]);
    if(requestId)await client.query('INSERT INTO hamster_action_log (telegram_id,request_id,response) VALUES ($1,$2,$3::jsonb) ON CONFLICT DO NOTHING',[user.id,requestId,JSON.stringify(response)]);
    await client.query('COMMIT');
    return send(res,200,response);
  }catch(error){
    if(client){try{await client.query('ROLLBACK')}catch{}}
    const status=Number(error?.status)||((String(error?.message||'').includes('Telegram')||String(error?.message||'').includes('signature')||String(error?.message||'').includes('session'))?401:500);
    if(status>=500)console.error('Game API error:',error?.message||error);
    else if(status===401)console.warn('Game API authentication rejected:',error?.message||'invalid Telegram data');
    return send(res,status,{ok:false,error:status>=500?'Server error':String(error?.message||'Request rejected')});
  }finally{
    if(client){try{client.release()}catch{}}
    if(pool){try{await pool.end()}catch{}}
  }
}
