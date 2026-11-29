import { createHmac, timingSafeEqual } from 'node:crypto';
import { neon } from '@neondatabase/serverless';

let sqlClient;
let schemaPromise;
function db(){
  if(!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  if(!sqlClient) sqlClient=neon(process.env.DATABASE_URL);
  return sqlClient;
}
async function ensureSchema(){
  if(!schemaPromise) schemaPromise=db()`CREATE TABLE IF NOT EXISTS hamster_players (
    telegram_id TEXT PRIMARY KEY,
    username TEXT,
    first_name TEXT,
    state JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await schemaPromise;
}
function validateInitData(raw){
  const token=process.env.TELEGRAM_BOT_TOKEN;
  if(!token||typeof raw!=='string'||raw.length>8192) throw new Error('Telegram authentication is not configured');
  const params=new URLSearchParams(raw);
  const receivedHash=params.get('hash');
  if(!receivedHash||!/^[a-f0-9]{64}$/i.test(receivedHash)) throw new Error('Invalid Telegram signature');
  params.delete('hash');
  const dataCheck=[...params.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>key+'='+value).join('\\n');
  const secretKey=createHmac('sha256','WebAppData').update(token).digest();
  const calculated=createHmac('sha256',secretKey).update(dataCheck).digest();
  const received=Buffer.from(receivedHash,'hex');
  if(received.length!==calculated.length||!timingSafeEqual(received,calculated)) throw new Error('Invalid Telegram signature');
  const authDate=Number(params.get('auth_date'));
  const now=Math.floor(Date.now()/1000);
  if(!Number.isFinite(authDate)||authDate>now+60||now-authDate>86400) throw new Error('Telegram session expired; reopen the Mini App');
  const rawUser=params.get('user');
  if(!rawUser) throw new Error('Telegram user information is missing');
  const user=JSON.parse(rawUser);
  if(!user||!user.id||user.is_bot) throw new Error('Invalid Telegram user');
  return {id:String(user.id),username:typeof user.username==='string'?user.username:null,firstName:typeof user.first_name==='string'?user.first_name:null};
}
function send(res,status,payload){res.status(status).setHeader('Content-Type','application/json; charset=utf-8').end(JSON.stringify(payload))}
function validState(state){
  if(!state||typeof state!=='object'||Array.isArray(state)) return false;
  if(!['coins','total','taps','en'].every(k=>Number.isFinite(Number(state[k]))&&Number(state[k])>=0)) return false;
  if(!Array.isArray(state.lc)||state.lc.length!==10||!Array.isArray(state.lh)||state.lh.length>300||!Array.isArray(state.le)||state.le.length!==3) return false;
  if(![...state.lc,...state.lh,...state.le].every(v=>Number.isFinite(Number(v))&&Number(v)>=0&&Number(v)<=1e9)) return false;
  return JSON.stringify(state).length<=200000;
}
export default async function handler(req,res){
  if(req.method!=='POST') return send(res,405,{ok:false,error:'Method not allowed'});
  try{
    const body=typeof req.body==='string'?JSON.parse(req.body):(req.body||{});
    const user=validateInitData(body.initData);
    await ensureSchema();
    if(body.action==='load'){
      const rows=await db()`SELECT state FROM hamster_players WHERE telegram_id=${user.id} LIMIT 1`;
      return send(res,200,{ok:true,state:rows.length?rows[0].state:null});
    }
    if(body.action==='save'){
      if(!validState(body.state)) return send(res,400,{ok:false,error:'Invalid game state'});
      const stateJson=JSON.stringify(body.state);
      await db()`INSERT INTO hamster_players (telegram_id,username,first_name,state)
        VALUES (${user.id},${user.username},${user.firstName},${stateJson}::jsonb)
        ON CONFLICT (telegram_id) DO UPDATE SET
          username=EXCLUDED.username,
          first_name=EXCLUDED.first_name,
          state=EXCLUDED.state,
          updated_at=NOW()`;
      return send(res,200,{ok:true,saved:true});
    }
    return send(res,400,{ok:false,error:'Unknown action'});
  }catch(error){
    console.error('Game API error:',error?.message||error);
    const message=String(error?.message||'Request failed');
    const status=message.includes('Telegram')||message.includes('signature')||message.includes('session')?401:500;
    return send(res,status,{ok:false,error:status===401?message:'Server error'});
  }
}
