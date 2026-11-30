import { createHmac, timingSafeEqual } from 'node:crypto';
import { Pool, neonConfig } from '@neondatabase/serverless';
import { CLICK, HOUR, ENG } from '../lib/game-data.js';

const MAX_TPS=12, TOKEN_CAP=24, OFFLINE_HOURS_BASE=2, MAX_LEVEL=1000000;
let pool, schemaPromise;
function db(){
 if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is not configured');
 if(!pool){if(typeof WebSocket!=='undefined')neonConfig.webSocketConstructor=WebSocket;pool=new Pool({connectionString:process.env.DATABASE_URL,max:5,connectionTimeoutMillis:8000,idleTimeoutMillis:10000})}
 return pool;
}
async function schema(){
 if(!schemaPromise)schemaPromise=(async()=>{
  const p=db();
  await p.query(`CREATE TABLE IF NOT EXISTS hc_game_users(
   user_id text PRIMARY KEY,
   state jsonb NOT NULL,
   last_sync_ms bigint NOT NULL DEFAULT 0,
   tap_tokens double precision NOT NULL DEFAULT 30,
   tap_refill_ms bigint NOT NULL DEFAULT 0,
   risk_score integer NOT NULL DEFAULT 0,
   created_at timestamptz NOT NULL DEFAULT now(),
   updated_at timestamptz NOT NULL DEFAULT now()
  )`);
  await p.query(`CREATE TABLE IF NOT EXISTS hc_game_requests(
   user_id text NOT NULL,
   request_id text NOT NULL,
   response jsonb NOT NULL,
   created_at timestamptz NOT NULL DEFAULT now(),
   PRIMARY KEY(user_id,request_id)
  )`);
  await p.query('ALTER TABLE hc_game_users ADD COLUMN IF NOT EXISTS action_tokens double precision NOT NULL DEFAULT 20');
  await p.query('ALTER TABLE hc_game_users ADD COLUMN IF NOT EXISTS action_refill_ms bigint NOT NULL DEFAULT 0');
  await p.query('CREATE INDEX IF NOT EXISTS hc_game_requests_created_idx ON hc_game_requests(created_at)');
  await p.query(`CREATE TABLE IF NOT EXISTS hc_game_ledger(
   id bigserial PRIMARY KEY,
   user_id text NOT NULL,
   action text NOT NULL,
   delta_coins double precision NOT NULL DEFAULT 0,
   details jsonb NOT NULL DEFAULT '{}'::jsonb,
   created_at timestamptz NOT NULL DEFAULT now()
  )`);
  await p.query('CREATE INDEX IF NOT EXISTS hc_game_ledger_user_created_idx ON hc_game_ledger(user_id,created_at DESC)');
  await p.query(`CREATE TABLE IF NOT EXISTS hc_game_security_events(
   id bigserial PRIMARY KEY,user_id text NOT NULL,event text NOT NULL,
   details jsonb NOT NULL DEFAULT '{}'::jsonb,created_at timestamptz NOT NULL DEFAULT now()
  )`);
  await p.query('CREATE INDEX IF NOT EXISTS hc_game_security_events_user_created_idx ON hc_game_security_events(user_id,created_at DESC)');
 })().catch(e=>{schemaPromise=null;throw e});
 return schemaPromise;
}
function send(res,status,data){res.status(status).setHeader('Content-Type','application/json; charset=utf-8').setHeader('Cache-Control','no-store, max-age=0').setHeader('Pragma','no-cache').end(JSON.stringify(data))}
function parseBody(body){if(typeof body==='string')return JSON.parse(body||'{}');return body||{}}
function verifyInitData(initData){
 const token=process.env.TELEGRAM_BOT_TOKEN;
 if(!token||typeof initData!=='string'||!initData||initData.length>8192)throw new Error('Telegram authorization required');
 const params=new URLSearchParams(initData),hash=params.get('hash');if(!hash||!/^[a-f0-9]{64}$/i.test(hash))throw new Error('Invalid Telegram signature');
 params.delete('hash');params.delete('signature');
 const check=[...params.entries()].sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0).map(([k,v])=>k+'='+v).join('\n');
 const secret=createHmac('sha256','WebAppData').update(token).digest();
 const expected=createHmac('sha256',secret).update(check).digest();
 const supplied=Buffer.from(hash,'hex');if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected))throw new Error('Invalid Telegram signature');
 const authDate=Number(params.get('auth_date'));if(!Number.isFinite(authDate)||Date.now()/1000-authDate>86400||authDate>Date.now()/1000+30)throw new Error('Telegram session expired');
 let user;try{user=JSON.parse(params.get('user')||'{}')}catch{throw new Error('Invalid Telegram user')}
 if(!user.id)throw new Error('Telegram user missing');
 return {id:String(user.id),username:typeof user.username==='string'?user.username.slice(0,64):''};
}
const num=(v,d=0)=>Number.isFinite(Number(v))?Number(v):d;
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
const nice=x=>{if(!(x>0)||!Number.isFinite(x))return 0;const e=Math.pow(10,Math.floor(Math.log10(x))-1);return Math.round(x/e)*e};
const defaultState=()=>({coins:0,total:0,taps:0,en:1000,lc:Array(10).fill(0),lh:Array(HOUR.length).fill(0),le:[0,0,0],ts:Date.now(),dr:{d:0,last:''},maxS:0,bt:0,coco:0,fd:[0,0,0,0,0],ci:0,sw:0,tk:{},lg:0,dq:{d:'',fe:0,tb:0},lr:{},trades:[],marketHoldings:[],marketHistory:[],boost_until:0,boost_mul:1,ver:10});
function cleanLegacy(raw){
 const s=raw&&typeof raw==='object'?raw:{},d=defaultState();
 const arr=(v,n,max)=>Array.from({length:n},(_,i)=>Math.floor(clamp(num(Array.isArray(v)?v[i]:0),0,max)));
 const out={...d};
 out.coins=clamp(num(s.coins),0,1e100);out.total=clamp(num(s.total),out.coins,1e100);
 out.taps=Math.floor(clamp(num(s.taps),0,1e12));out.en=clamp(num(s.en,1000),0,100000);
 out.lc=arr(s.lc,CLICK.length,MAX_LEVEL);out.lh=arr(s.lh,HOUR.length,MAX_LEVEL);out.le=arr(s.le,ENG.length,1000);
 out.bt=Math.floor(clamp(num(s.bt),0,1e12));out.coco=Math.floor(clamp(num(s.coco),0,1e9));out.fd=arr(s.fd,5,1);
 out.ci=s.ci?1:0;out.sw=s.sw?1:0;out.tk=s.tk&&typeof s.tk==='object'?s.tk:{};out.lr=s.lr&&typeof s.lr==='object'?s.lr:{};
 out.maxS=Math.floor(clamp(num(s.maxS),0,10));out.dr=s.dr&&typeof s.dr==='object'?{d:Math.floor(clamp(num(s.dr.d),0,10)),last:String(s.dr.last||'').slice(0,20)}:d.dr;
 out.dq=s.dq&&typeof s.dq==='object'?{d:String(s.dq.d||'').slice(0,20),fe:Math.floor(clamp(num(s.dq.fe),0,6)),tb:Math.floor(clamp(num(s.dq.tb),0,3)),fT:num(s.dq.fT)}:d.dq;
 out.lg=Math.floor(clamp(num(s.lg),0,27));
 // Market positions are not accepted as authoritative legacy game currency.
 const marketCoins=new Set(['homa','seed','nut','gold','moon','crim','burrow','hamx','cheese','diamond','dust','crumb','crown','vault','empire']);
 out.marketHoldings=(Array.isArray(s.marketHoldings)?s.marketHoldings:[]).filter(x=>x&&marketCoins.has(x.coinId)&&num(x.qty)>0&&num(x.avgEntry)>0).slice(0,15).map(x=>({coinId:x.coinId,qty:clamp(num(x.qty),0,1e100),avgEntry:clamp(num(x.avgEntry),0,1e100),updatedAt:num(x.updatedAt)}));
 out.trades=(Array.isArray(s.trades)?s.trades:[]).filter(x=>x&&marketCoins.has(x.coinId)&&['long','short'].includes(x.side)&&num(x.stake)>0&&num(x.entry)>0).slice(-100).map(x=>({id:String(x.id||'legacy-'+Math.random().toString(36).slice(2)),coinId:x.coinId,coinName:String(x.coinName||x.coinId).slice(0,60),side:x.side,stake:clamp(num(x.stake),0,1e100),leverage:clamp(Math.floor(num(x.leverage,1)),1,500),notional:clamp(num(x.notional),0,1e100),qty:clamp(num(x.qty),0,1e100),entry:clamp(num(x.entry),0,1e100),liquidationPrice:clamp(num(x.liquidationPrice),0,1e100),openedAt:num(x.openedAt),closedAt:num(x.closedAt),exit:num(x.exit),pnl:num(x.pnl),payout:num(x.payout),liquidated:!!x.liquidated})));
 out.marketHistory=(Array.isArray(s.marketHistory)?s.marketHistory:[]).filter(x=>x&&marketCoins.has(x.coinId)&&['buy','sell'].includes(x.side)).slice(-200).map(x=>({coinId:x.coinId,side:x.side,qty:clamp(num(x.qty),0,1e100),price:clamp(num(x.price),0,1e100),total:clamp(num(x.total),0,1e100),pnl:num(x.pnl),at:num(x.at)}));
 return out;
}
function energyMax(s){return 1000+200*(s.le[0]||0)}
function energyRegen(s){return .3+.1*(s.le[1]||0)}
function offlineCap(s){return (OFFLINE_HOURS_BASE+(s.le[2]||0))*3600}
function perHour(s){return HOUR.reduce((sum,it,i)=>{const l=s.lh[i]||0;return sum+it.v*l*(it.m&&l>=it.ml?it.m:1)},0)}
function tapPower(s){return 1+CLICK.reduce((sum,it,i)=>sum+it.v*(s.lc[i]||0),0)}
function costN(it,l,n){return it.b*Math.pow(it.g,l)*(Math.pow(it.g,n)-1)/(it.g-1)}
function dayKey(){return new Date().toLocaleDateString('sv',{timeZone:'Europe/Kyiv'})}
const DRF=[200,500,1e3,2e3,5e3,1e4,2e4,5e4,1e5,2e5],DRH=[.1,.15,.2,.3,.4,.6,.8,1,1.5,2];
const LGN=28,LGT=[0,...Array.from({length:27},(_,k)=>nice(2000*Math.pow(2.745,k)))];
function leagueIndex(total){let k=0;for(let i=0;i<LGT.length;i++)if(total>=LGT[i])k=i;return k}
function leagueReward(i){const mult=i===LGN-1?5:i===15?3:i%5===0?2:1;return i?nice(LGT[i]*.08)*mult:0}
function taskDefs(){return [
 {value:s=>s.taps,target:100,reward:500},{value:s=>s.taps,target:1000,reward:5000},{value:s=>s.taps,target:10000,reward:100000},
 {value:s=>s.bt,target:10,reward:10000},{value:s=>s.bt,target:50,reward:500000},{value:s=>s.total,target:1e6,reward:50000},
 {value:s=>s.total,target:1e9,reward:5e6},{value:s=>s.taps,target:5e4,reward:1e5},{value:s=>s.lg,target:4,reward:25000},
 {value:s=>s.lg,target:12,reward:5e6},{value:s=>s.maxS,target:7,reward:5e5}
]}
function addCoins(s,g){if(!Number.isFinite(g)||g<0)throw new Error('Invalid reward');s.coins=Math.min(1e100,s.coins+g);s.total=Math.min(1e100,s.total+g)}
function accrue(s,row,now){
 const last=Number(row.last_sync_ms)||now,elapsed=clamp((now-last)/1000,0,31*86400);
 const paid=Math.min(elapsed,offlineCap(s)),income=perHour(s)*paid/3600;
 addCoins(s,income);s.en=Math.min(energyMax(s),s.en+energyRegen(s)*elapsed);
 return elapsed;
}
async function marketPrice(client,coinId){
 const allowed=['homa','seed','nut','gold','moon','crim','burrow','hamx','cheese','diamond','dust','crumb','crown','vault','empire'];
 if(!allowed.includes(coinId))throw new Error('Unknown market asset');
 const r=await client.query('SELECT close FROM hc_market_candles WHERE coin_id=$1 ORDER BY tick DESC LIMIT 1',[coinId]);
 const price=Number(r.rows[0]?.close);if(!Number.isFinite(price)||price<=0)throw new Error('Market price unavailable');return price;
}
async function liquidatePositions(client,s,now){
 for(const pos of (s.trades||[]).filter(x=>!x.closedAt)){
  let price;try{price=await marketPrice(client,pos.coinId)}catch{continue}
  const liq=Number(pos.liquidationPrice),hit=pos.side==='long'?price<=liq:price>=liq;
  if(hit){pos.closedAt=now;pos.exit=price;pos.pnl=-Number(pos.stake||0);pos.payout=0;pos.liquidated=true;}
 }
}
async function applyAction(s,row,action,payload,now,client){
 let delta=0,meta={};
 if(action==='sync'){
  const elapsed=accrue(s,row,now),income=perHour(s)*Math.min(elapsed,offlineCap(s))/3600,asked=Math.floor(clamp(num(payload.tapCount),0,1000));
  const refill=clamp((now-(Number(row.tap_refill_ms)||now))/1000,0,3600)*MAX_TPS;
  let tokens=Math.min(TOKEN_CAP,(Number(row.tap_tokens)||0)+refill);
  const boostActive=num(s.boost_until)>now;
  let allowed=Math.min(asked,Math.floor(tokens),boostActive?asked:Math.floor(s.en));
  if(asked>Math.floor(tokens)){
   const excess=asked-Math.floor(tokens);
   row.risk_score=(row.risk_score||0)+Math.min(10,Math.ceil(excess/3));
   await client.query('INSERT INTO hc_game_security_events(user_id,event,details) VALUES($1,$2,$3::jsonb)',[row.user_id, 'tap_rate_exceeded', JSON.stringify({asked,tokenBudget:Math.floor(tokens),riskScore:row.risk_score})]);
  }
  if((row.risk_score||0)>=50){allowed=0;row.risk_score=Math.max(0,row.risk_score-2)}
  tokens-=allowed;
  // Boost status is stored and checked only on the server.
  const tapGain=tapPower(s)*(boostActive?(num(s.boost_mul,1)):1)*allowed;
  addCoins(s,tapGain);s.taps+=allowed;if(!boostActive)s.en=Math.max(0,s.en-allowed);
  row.tap_tokens=tokens;row.tap_refill_ms=now;row.last_sync_ms=now;
  delta=income+tapGain;meta={acceptedTaps:allowed,rejectedTaps:asked-allowed,elapsedSeconds:elapsed,tapPower:tapPower(s)};
 }else if(action==='buy'){
  const kind=String(payload.kind||''),index=Math.floor(num(payload.index,-1));
  const count=Math.floor(clamp(num(payload.count,1),1,1000));
  const list=kind==='c'?CLICK:kind==='h'?HOUR:kind==='e'?ENG:null;
  if(!list||index<0||index>=list.length)throw new Error('Unknown upgrade');
  const it=list[index],levels=kind==='c'?s.lc:kind==='h'?s.lh:s.le,l=levels[index]||0;
  if(kind==='e'&&l>=it.max)throw new Error('Upgrade is maxed');
  const n=kind==='e'?1:count,cost=kind==='e'?it.b*Math.pow(it.g,l):costN(it,l,n);
  if(!Number.isFinite(cost)||cost<0||s.coins+1e-8<cost)throw new Error('Not enough coins');
  if(l+n>MAX_LEVEL)throw new Error('Upgrade limit reached');
  s.coins-=cost;levels[index]=l+n;s.bt+=n;s.en=Math.min(s.en,energyMax(s));delta=-cost;meta={kind,index,count:n,cost};
 }else if(action==='claim_daily'){
  const today=dayKey(),yesterday=new Date(Date.now()-86400000).toLocaleDateString('sv',{timeZone:'Europe/Kyiv'});
  if(s.dr.last===today)throw new Error('Daily reward already claimed');
  const day=s.dr.last===yesterday?Math.min(10,(s.dr.d||0)+1):1;
  const reward=Math.max(DRF[day-1],perHour(s)*DRH[day-1]);
  addCoins(s,reward);s.dr={d:day,last:today};s.maxS=Math.max(s.maxS,day);delta=reward;meta={day,reward};
 }else if(action==='claim_task'){
  const index=Math.floor(num(payload.index,-1)),tasks=taskDefs(),t=tasks[index];
  if(!t)throw new Error('Unknown task');
  if(s.tk[index])throw new Error('Task already claimed');
  if(t.value(s)<t.target)throw new Error('Task not completed');
  s.tk[index]=1;addCoins(s,t.reward);delta=t.reward;meta={index,reward:t.reward};
 }else if(action==='claim_league'){
  const index=Math.floor(num(payload.index,-1)),current=leagueIndex(s.total);
  if(index<1||index>current||index>=LGN)throw new Error('League is not unlocked');
  if(s.lr[index])throw new Error('League reward already claimed');
  const reward=leagueReward(index);s.lr[index]=1;addCoins(s,reward);s.en=energyMax(s);delta=reward;meta={index,reward};
 }else if(action==='boost_energy'||action==='boost_turbo'){
  const today=dayKey();if(s.dq.d!==today)s.dq={d:today,fe:0,tb:0};
  if(action==='boost_energy'){
   if(s.dq.fe>=6)throw new Error('Daily energy boosts exhausted');
   s.dq.fe++;s.dq.fT=now;s.en=energyMax(s);meta={energy:s.en};
  }else{
   if(s.dq.tb>=3||num(s.boost_until)>now)throw new Error('Turbo unavailable');
   s.dq.tb++;s.boost_mul=5;s.boost_until=now+20000;meta={boostUntil:s.boost_until};
  }
 }else if(action==='spot_buy'){
  const coinId=String(payload.coinId||''),amount=num(payload.amount),price=await marketPrice(client,coinId);
  if(!(amount>0)||amount>s.coins)throw new Error('Not enough coins');
  const qty=amount/price;if(!Number.isFinite(qty)||qty<=0)throw new Error('Invalid order size');
  s.marketHoldings=Array.isArray(s.marketHoldings)?s.marketHoldings:[];
  let holding=s.marketHoldings.find(x=>x.coinId===coinId);
  if(!holding){holding={coinId,qty:0,avgEntry:0,updatedAt:now};s.marketHoldings.push(holding)}
  const oldCost=holding.qty*holding.avgEntry;holding.qty+=qty;holding.avgEntry=(oldCost+amount)/holding.qty;holding.updatedAt=now;
  s.coins-=amount;s.marketHistory=Array.isArray(s.marketHistory)?s.marketHistory:[];
  s.marketHistory.push({coinId,side:'buy',qty,price,total:amount,at:now});delta=-amount;meta={coinId,qty,price,total:amount};
 }else if(action==='spot_sell'){
  const coinId=String(payload.coinId||''),price=await marketPrice(client,coinId);
  const holdings=Array.isArray(s.marketHoldings)?s.marketHoldings:[],holding=holdings.find(x=>x.coinId===coinId&&x.qty>0);
  if(!holding)throw new Error('No asset to sell');
  const qty=holding.qty,proceeds=qty*price,pnl=qty*(price-holding.avgEntry);
  s.coins=Math.min(1e100,s.coins+proceeds);s.marketHoldings=holdings.filter(x=>x.coinId!==coinId);s.marketHistory=Array.isArray(s.marketHistory)?s.marketHistory:[];
  s.marketHistory.push({coinId,side:'sell',qty,price,total:proceeds,pnl,at:now});delta=proceeds;meta={coinId,qty,price,proceeds,pnl};
 }else if(action==='open_futures'){
  const coinId=String(payload.coinId||''),side=String(payload.side||''),stake=num(payload.stake),leverage=Math.floor(num(payload.leverage,1));
  if(!['long','short'].includes(side)||![1,2,3,5,10,20,50,100,200,500].includes(leverage))throw new Error('Invalid futures order');
  if(!(stake>0)||stake>s.coins)throw new Error('Not enough coins');
  const price=await marketPrice(client,coinId),notional=stake*leverage,qty=notional/price,move=1/leverage-.005;
  const liquidationPrice=side==='long'?price*Math.max(.000001,1-move):price*(1+move);
  if((s.trades||[]).filter(x=>!x.closedAt).length>=20)throw new Error('Open position limit reached');
  const pos={id:'f'+now.toString(36)+Math.random().toString(36).slice(2,8),coinId,side,stake,leverage,notional,qty,entry:price,liquidationPrice,openedAt:now};
  s.coins-=stake;s.trades=Array.isArray(s.trades)?s.trades:[];s.trades.push(pos);delta=-stake;meta={id:pos.id,coinId,side,stake,leverage,qty,entry:price,liquidationPrice};
 }else if(action==='close_futures'){
  const id=String(payload.id||''),pos=(s.trades||[]).find(x=>x.id===id&&!x.closedAt);
  if(!pos)throw new Error('Position not found');
  const price=await marketPrice(client,pos.coinId),hit=pos.side==='long'?price<=pos.liquidationPrice:price>=pos.liquidationPrice;
  const move=(price/pos.entry-1)*(pos.side==='long'?1:-1),pnl=hit?-pos.stake:Math.max(-pos.stake,pos.qty*(price-pos.entry)*(pos.side==='long'?1:-1)),payout=hit?0:Math.max(0,pos.stake+pnl);
  s.coins=Math.min(1e100,s.coins+payout);s.total=Math.min(1e100,s.total+Math.max(0,pnl));pos.closedAt=now;pos.exit=price;pos.pnl=pnl;pos.payout=payout;pos.liquidated=hit;
  delta=payout;meta={id,price,pnl,payout,liquidated:hit};
 }else throw new Error('Unsupported action');
 s.lg=leagueIndex(s.total);s.ts=now;
 return {delta,meta};
}
export default async function handler(req,res){
 if(req.method!=='POST')return send(res,405,{ok:false,error:'Method not allowed'});
 let body,identity;
 try{body=parseBody(req.body);identity=verifyInitData(body.initData)}catch(e){return send(res,401,{ok:false,error:e.message||'Unauthorized'})}
 const action=String(body.action||''),requestId=String(body.requestId||'');
 if(!/^[a-zA-Z0-9_-]{8,100}$/.test(requestId))return send(res,400,{ok:false,error:'Invalid request id'});
 if(!['init','sync','buy','claim_daily','claim_task','claim_league','boost_energy','boost_turbo','spot_buy','spot_sell','open_futures','close_futures'].includes(action))return send(res,400,{ok:false,error:'Unsupported action'});
 try{
  await schema();const p=db(),client=await p.connect(),now=Date.now();let response;
  try{
   await client.query('BEGIN');
   const empty=defaultState();
   await client.query('INSERT INTO hc_game_users(user_id,state,last_sync_ms,tap_tokens,tap_refill_ms) VALUES($1,$2::jsonb,$3,$4,$3) ON CONFLICT(user_id) DO NOTHING',[identity.id,JSON.stringify(empty),now,TOKEN_CAP]);
   const locked=await client.query('SELECT state,last_sync_ms,tap_tokens,tap_refill_ms,action_tokens,action_refill_ms,risk_score FROM hc_game_users WHERE user_id=$1 FOR UPDATE',[identity.id]);
   const row=locked.rows[0];row.user_id=identity.id;
   // Idempotency check is serialized by the per-user lock, preventing double execution on concurrent retries.
   const existing=await client.query('SELECT response FROM hc_game_requests WHERE user_id=$1 AND request_id=$2',[identity.id,requestId]);
   if(existing.rows.length){response=existing.rows[0].response;await client.query('COMMIT');return send(res,200,response)}
   let state=typeof row.state==='string'?JSON.parse(row.state):row.state;
   let actionTokens=Math.min(20,Number(row.action_tokens??20)+Math.max(0,now-Number(row.action_refill_ms||now))/1000*8);
   if(actionTokens<1){const err=new Error('Too many requests');err.status=429;throw err}
   actionTokens-=1;row.action_refill_ms=now;row.action_tokens=actionTokens;
   if(action==='init'&&!state._initialized){
    state=cleanLegacy(body.legacyState);state._initialized=true;
    row.last_sync_ms=now;row.tap_refill_ms=now;row.tap_tokens=TOKEN_CAP;
    // One-time migration is explicitly tagged because old local-only progress cannot be cryptographically verified.
    state._legacyImportedAt=now;
    row.risk_score=(row.risk_score||0)+1;
    await client.query('INSERT INTO hc_game_security_events(user_id,event,details) VALUES($1,$2,$3::jsonb)',[identity.id,'legacy_import',{coins:state.coins,taps:state.taps,upgrades:state.bt}]);
   }else{
    if(action==='init'){accrue(state,row,now);row.last_sync_ms=now}
    else{
     const {delta,meta}=await applyAction(state,row,action,body.payload||{},now,client);
     if(action==='sync'){await liquidatePositions(client,state,now);response={ok:true,state,meta,riskScore:row.risk_score||0,serverTime:now};}
     else response={ok:true,state,meta,serverTime:now};
     if(action!=='sync'||meta.acceptedTaps>0)await client.query('INSERT INTO hc_game_ledger(user_id,action,delta_coins,details) VALUES($1,$2,$3,$4::jsonb)',[identity.id,action,delta,JSON.stringify(meta)]);
    }
   }
   state.lg=leagueIndex(state.total);
   await client.query('UPDATE hc_game_users SET state=$2::jsonb,last_sync_ms=$3,tap_tokens=$4,tap_refill_ms=$5,action_tokens=$6,action_refill_ms=$7,risk_score=$8,updated_at=now() WHERE user_id=$1',[identity.id,JSON.stringify(state),row.last_sync_ms||now,row.tap_tokens??TOKEN_CAP,row.tap_refill_ms||now,row.action_tokens??20,row.action_refill_ms||now,row.risk_score||0]);
   if(!response)response={ok:true,state,meta:{initialized:true,legacyImported:!!state._legacyImportedAt},serverTime:now,riskScore:row.risk_score||0};
   await client.query('INSERT INTO hc_game_requests(user_id,request_id,response) VALUES($1,$2,$3::jsonb)',[identity.id,requestId,JSON.stringify(response)]);
   if(Math.random()<0.01)await client.query("DELETE FROM hc_game_requests WHERE created_at < now()-interval '7 days'");
   await client.query('COMMIT');
  }catch(e){try{await client.query('ROLLBACK')}catch{}throw e}
  finally{client.release()}
  return send(res,200,response);
 }catch(error){
  const msg=String(error?.message||'');
  const status=error?.status===429?429:(/already|not completed|not unlocked|maxed|Not enough|exhausted|unavailable|Unknown|limit reached|No asset|Position not found|Invalid order|Invalid order size|Market price/i.test(msg)?409:503);
  if(status===503)console.error('Game API error:',msg);
  return send(res,status,{ok:false,error:status===429?'Слишком много запросов':status===409?msg:'Game service temporarily unavailable'});
 }
}
