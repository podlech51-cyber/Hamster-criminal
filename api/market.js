import { Pool, neonConfig } from '@neondatabase/serverless';

const TICK_MS = 1000;
const HISTORY_TICKS = 86400;
const CHART_TICKS = 240;
const COINS = [
  { id:'homa', symbol:'HOMA', name:'Хома', emoji:'🐹', start:100, vol:1.0 },
  { id:'seed', symbol:'SEED', name:'Семечко', emoji:'🌻', start:2.4, vol:1.35 },
  { id:'nut', symbol:'NUT', name:'Орешек', emoji:'🥜', start:18.5, vol:0.9 },
  { id:'gold', symbol:'GOLD', name:'Золотая лапка', emoji:'🥇', start:250, vol:0.55 },
  { id:'moon', symbol:'MOON', name:'Лункоин', emoji:'🌙', start:0.85, vol:1.8 },
  { id:'crim', symbol:'CRIM', name:'Criminal', emoji:'💀', start:42, vol:1.55 },
  { id:'burrow', symbol:'BUR', name:'Норка', emoji:'🏚️', start:7.2, vol:0.75 },
  { id:'hamx', symbol:'HAMX', name:'HamsterX', emoji:'⚡', start:120, vol:1.25 },
  { id:'cheese', symbol:'CHEESE', name:'Сыркоин', emoji:'🧀', start:0.35, vol:1.1 },
  { id:'diamond', symbol:'DIAM', name:'Алмаз', emoji:'💎', start:1000, vol:0.65 },
  { id:'dust', symbol:'DUST', name:'Пыльца', emoji:'✨', start:0.00234, vol:2.0 },
  { id:'crumb', symbol:'CRMB', name:'Крошка', emoji:'🍞', start:0.075, vol:1.7 },
  { id:'crown', symbol:'CROWN', name:'Корона', emoji:'👑', start:12500, vol:0.85 },
  { id:'vault', symbol:'VAULT', name:'Хранилище', emoji:'🏦', start:2400000, vol:0.7 },
  { id:'empire', symbol:'EMPR', name:'Империя', emoji:'🌌', start:1250000000, vol:0.95 }
];

let pool;
let schemaReady;
function getPool(){
  if(!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  if(!pool){
    if(typeof WebSocket !== 'undefined') neonConfig.webSocketConstructor = WebSocket;
    pool = new Pool({ connectionString:process.env.DATABASE_URL, max:1, connectionTimeoutMillis:8000, idleTimeoutMillis:10000 });
  }
  return pool;
}
async function ensureSchema(){
  if(!schemaReady){
    schemaReady=(async()=>{
      const p=getPool();
      await p.query(`CREATE TABLE IF NOT EXISTS hc_market_state (
        id integer PRIMARY KEY,
        state jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
      await p.query(`CREATE TABLE IF NOT EXISTS hc_market_candles (
        tick bigint NOT NULL,
        coin_id text NOT NULL,
        open double precision NOT NULL,
        high double precision NOT NULL,
        low double precision NOT NULL,
        close double precision NOT NULL,
        volume double precision NOT NULL,
        event text,
        PRIMARY KEY (tick, coin_id)
      )`);
      await p.query('CREATE INDEX IF NOT EXISTS hc_market_candles_coin_tick_idx ON hc_market_candles (coin_id, tick DESC)');
      await p.query(`CREATE TABLE IF NOT EXISTS hc_market_ohlc (
        timeframe text NOT NULL,
        bucket bigint NOT NULL,
        coin_id text NOT NULL,
        open double precision NOT NULL,
        high double precision NOT NULL,
        low double precision NOT NULL,
        close double precision NOT NULL,
        volume double precision NOT NULL,
        event text,
        PRIMARY KEY (timeframe, bucket, coin_id)
      )`);
      await p.query('CREATE INDEX IF NOT EXISTS hc_market_ohlc_lookup_idx ON hc_market_ohlc (timeframe, coin_id, bucket DESC)');
    })().catch(err=>{schemaReady=null;throw err});
  }
  return schemaReady;
}
const rand=(a,b)=>a+Math.random()*(b-a);
const int=(a,b)=>Math.floor(rand(a,b+1));
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function initialState(targetTick){
  const first=targetTick-CHART_TICKS+1;
  return { tick:first-1, coins:COINS.map(c=>({
    id:c.id, price:c.start, trend:0, regime:'sideways',
    regimeUntil:first+int(20,80), anchor:c.start, vol:c.vol
  })) };
}
function advanceCoin(c,tick){
  const cfg=COINS.find(x=>x.id===c.id);
  let event='';
  const open=c.price;
  if(tick>=c.regimeUntil){
    if(c.regime==='flat'){
      const crash=Math.random()<0.004;
      const up=Math.random()<0.5;
      const jump=crash?rand(0.55,0.94):rand(0.10,0.20);
      c.price*=up?1+jump:Math.max(0.06,1-jump);
      event=crash?(up?'ЭКСТРЕМАЛЬНЫЙ РОСТ':'ПОЛНЫЙ ОБВАЛ'):(up?'ПРОРЫВ +':'РЕЗКОЕ ПАДЕНИЕ');
      c.regime=up?'bull':'bear';
      c.trend=up?1:-1;
      c.regimeUntil=tick+int(80,720);
      c.anchor=c.price;
    }else{
      const r=Math.random();
      if(r<0.20){c.regime='flat';c.trend=0;c.regimeUntil=tick+int(80,240);c.anchor=c.price}
      else if(r<0.60){c.regime='bull';c.trend=1;c.regimeUntil=tick+int(120,960)}
      else{c.regime='bear';c.trend=-1;c.regimeUntil=tick+int(120,960)}
    }
  }
  let ret=0;
  if(!event){
    if(c.regime==='flat') ret=rand(-0.000025,0.000025)*cfg.vol;
    else if(c.regime==='sideways') ret=rand(-0.0010,0.0010)*cfg.vol;
    else ret=c.trend*rand(0.00008,0.00048)+rand(-0.0014,0.0014)*cfg.vol;
    if(Math.random()<0.00055){
      const up=Math.random()<0.5;
      const jump=rand(0.10,0.20);
      ret=up?jump:-jump;
      event=up?'РЕЗКИЙ СКАЧОК +':'РЕЗКОЕ ПАДЕНИЕ';
    }else if(Math.random()<0.000035){
      ret=-rand(0.55,0.92);
      event='КРАХ МОНЕТЫ';
    }
    c.price=Math.max(0.000001,c.price*(1+ret));
  }
  const close=c.price;
  const wick=cfg.vol*rand(0.0003,0.0025);
  const high=Math.max(open,close)*(1+wick*Math.random());
  const low=Math.max(0.000001,Math.min(open,close)*(1-wick*Math.random()));
  const volume=Math.round(rand(250,25000)*(1+Math.abs(close/open-1)*80)*cfg.vol);
  return {tick,coin_id:c.id,open,high,low,close,volume,event:event||null};
}
async function advanceMarket(query={}){
  const p=getPool();
  const targetTick=Math.floor(Date.now()/TICK_MS);
  const seed=initialState(targetTick);
  await p.query('INSERT INTO hc_market_state (id,state) VALUES (1,$1::jsonb) ON CONFLICT (id) DO NOTHING',[JSON.stringify(seed)]);
  const client=await p.connect();
  let state;
  try{
    await client.query('BEGIN');
    const locked=await client.query('SELECT state FROM hc_market_state WHERE id=1 FOR UPDATE');
    state=typeof locked.rows[0].state==='string'?JSON.parse(locked.rows[0].state):locked.rows[0].state;
    // Add newly listed assets without touching existing coin prices or market history.
    const known=new Set(state.coins.map(c=>c.id));
    for(const cfg of COINS){if(!known.has(cfg.id))state.coins.push({id:cfg.id,price:cfg.start,trend:0,regime:'sideways',regimeUntil:state.tick+int(20,80),anchor:cfg.start,vol:cfg.vol});}
    // Avoid a huge catch-up transaction after a long idle period; preserve current prices and resume with fresh live candles.
    if(targetTick-state.tick>3600) state.tick=targetTick-CHART_TICKS;
    const end=Math.min(targetTick,state.tick+HISTORY_TICKS);
    const rows=[];
    for(let tick=state.tick+1;tick<=end;tick++){
      for(const c of state.coins) rows.push(advanceCoin(c,tick));
      state.tick=tick;
    }
    for(let offset=0;offset<rows.length;offset+=500){
      const batch=rows.slice(offset,offset+500),values=[],placeholders=[];
      for(const r of batch){
        const n=values.length;
        values.push(r.tick,r.coin_id,r.open,r.high,r.low,r.close,r.volume,r.event);
        placeholders.push('('+Array.from({length:8},(_,i)=>'
    await client.query('UPDATE hc_market_state SET state=$1::jsonb, updated_at=now() WHERE id=1',[JSON.stringify(state)]);
    await client.query('DELETE FROM hc_market_candles WHERE tick < $1',[state.tick-HISTORY_TICKS]);
    await client.query('COMMIT');
  }catch(error){
    try{await client.query('ROLLBACK')}catch{}
    throw error;
  }finally{client.release()}
  const hist=await p.query('SELECT tick,coin_id,open,high,low,close,volume,event FROM hc_market_candles WHERE tick >= $1 ORDER BY tick ASC, coin_id ASC',[state.tick-CHART_TICKS+1]);
  const hour=await p.query('SELECT DISTINCT ON (coin_id) coin_id,close FROM hc_market_candles WHERE tick <= $1 ORDER BY coin_id,tick DESC',[state.tick-3600]);
  const hourMap=Object.fromEntries(hour.rows.map(r=>[r.coin_id,Number(r.close)]));
  const candles=Object.fromEntries(COINS.map(c=>[c.id,[]]));
  for(const r of hist.rows) candles[r.coin_id].push({t:Number(r.tick),o:Number(r.open),h:Number(r.high),l:Number(r.low),c:Number(r.close),v:Number(r.volume),event:r.event||''});
  const coins=state.coins.map(c=>{
    const previous=hourMap[c.id]||c.price;
    const change1h=(c.price/previous-1)*100;
    return {...COINS.find(x=>x.id===c.id),price:c.price,change1h,trend:c.regime,event:(candles[c.id].at(-1)?.event)||''};
  });
  const requestedCoin=COINS.some(c=>c.id===String(query?.coin||''))?String(query.coin):COINS[0].id;
  const timeframe=String(query?.range||'1s');
  const validTimeframes=['1s','1m','15m','1h','1d'];
  const requestedRange=validTimeframes.includes(timeframe)?timeframe:'1s';
  const tfSeconds=({'1s':1,'1m':60,'15m':900,'1h':3600,'1d':86400})[requestedRange];
  let selectedCandles=[];
  if(requestedRange==='1s'){
    const rawChart=await p.query('SELECT tick,open,high,low,close,volume,event FROM hc_market_candles WHERE coin_id=$1 ORDER BY tick DESC LIMIT 240',[requestedCoin]);
    selectedCandles=rawChart.rows.reverse().map(r=>({t:Number(r.tick),o:Number(r.open),h:Number(r.high),l:Number(r.low),c:Number(r.close),v:Number(r.volume),event:r.event||''}));
  }else{
    const rawChart=await p.query('SELECT bucket,open,high,low,close,volume,event FROM hc_market_ohlc WHERE timeframe=$1 AND coin_id=$2 ORDER BY bucket DESC LIMIT 240',[requestedRange,requestedCoin]);
    selectedCandles=rawChart.rows.reverse().map(r=>({t:Number(r.bucket),o:Number(r.open),h:Number(r.high),l:Number(r.low),c:Number(r.close),v:Number(r.volume),event:r.event||''}));
  }
  return {ok:true,tick:state.tick,serverTime:Date.now(),tickSeconds:TICK_MS/1000,coins,candles,selectedCoin:requestedCoin,range:requestedRange,selectedCandles};
}
function send(res,status,data){
  res.status(status).setHeader('Content-Type','application/json; charset=utf-8').setHeader('Cache-Control','no-store, max-age=0').end(JSON.stringify(data));
}
export default async function handler(req,res){
  if(req.method!=='GET') return send(res,405,{ok:false,error:'Method not allowed'});
  try{
    await ensureSchema();
    const market=await advanceMarket(req.query||{});
    return send(res,200,market);
  }catch(error){
    console.error('Market API error:',error?.message||error);
    return send(res,503,{ok:false,error:'Market temporarily unavailable'});
  }
}
+(n+i+1)).join(',')+')');
      }
      await client.query('INSERT INTO hc_market_candles (tick,coin_id,open,high,low,close,volume,event) VALUES '+placeholders.join(',')+' ON CONFLICT (tick,coin_id) DO NOTHING',values);
    }
    // Maintain compact higher-timeframe candles while the one-second market is live.
    for(const [tf,seconds] of Object.entries({'1m':60,'15m':900,'1h':3600,'1d':86400})){
      const groups=new Map();
      for(const r of rows){
        const bucket=Math.floor(r.tick/seconds),key=bucket+'|'+r.coin_id,prior=groups.get(key);
        if(!prior)groups.set(key,{bucket,coin_id:r.coin_id,open:r.open,high:r.high,low:r.low,close:r.close,volume:r.volume,event:r.event});
        else{prior.high=Math.max(prior.high,r.high);prior.low=Math.min(prior.low,r.low);prior.close=r.close;prior.volume+=r.volume;if(r.event)prior.event=prior.event?prior.event+' · '+r.event:r.event;}
      }
      const vals=[],marks=[];
      for(const g of groups.values()){
        const n=vals.length;vals.push(tf,g.bucket,g.coin_id,g.open,g.high,g.low,g.close,g.volume,g.event);
        marks.push('('+Array.from({length:9},(_,i)=>'
    await client.query('UPDATE hc_market_state SET state=$1::jsonb, updated_at=now() WHERE id=1',[JSON.stringify(state)]);
    await client.query('DELETE FROM hc_market_candles WHERE tick < $1',[state.tick-HISTORY_TICKS]);
    await client.query('COMMIT');
  }catch(error){
    try{await client.query('ROLLBACK')}catch{}
    throw error;
  }finally{client.release()}
  const hist=await p.query('SELECT tick,coin_id,open,high,low,close,volume,event FROM hc_market_candles WHERE tick >= $1 ORDER BY tick ASC, coin_id ASC',[state.tick-CHART_TICKS+1]);
  const hour=await p.query('SELECT DISTINCT ON (coin_id) coin_id,close FROM hc_market_candles WHERE tick <= $1 ORDER BY coin_id,tick DESC',[state.tick-3600]);
  const hourMap=Object.fromEntries(hour.rows.map(r=>[r.coin_id,Number(r.close)]));
  const candles=Object.fromEntries(COINS.map(c=>[c.id,[]]));
  for(const r of hist.rows) candles[r.coin_id].push({t:Number(r.tick),o:Number(r.open),h:Number(r.high),l:Number(r.low),c:Number(r.close),v:Number(r.volume),event:r.event||''});
  const coins=state.coins.map(c=>{
    const previous=hourMap[c.id]||c.price;
    const change1h=(c.price/previous-1)*100;
    return {...COINS.find(x=>x.id===c.id),price:c.price,change1h,trend:c.regime,event:(candles[c.id].at(-1)?.event)||''};
  });
  const requestedCoin=COINS.some(c=>c.id===String(query?.coin||''))?String(query.coin):COINS[0].id;
  const timeframe=String(query?.range||'1s');
  const validTimeframes=['1s','1m','15m','1h','1d'];
  const requestedRange=validTimeframes.includes(timeframe)?timeframe:'1s';
  const tfSeconds=({'1s':1,'1m':60,'15m':900,'1h':3600,'1d':86400})[requestedRange];
  const rangeTicks=({'1s':240,'1m':14400,'15m':86400,'1h':86400,'1d':86400})[requestedRange];
  const rawChart=await p.query('SELECT tick,open,high,low,close,volume,event FROM hc_market_candles WHERE coin_id=$1 AND tick >= $2 ORDER BY tick ASC',[requestedCoin,state.tick-rangeTicks+1]);
  const chartRows=rawChart.rows.map(r=>({t:Number(r.tick),o:Number(r.open),h:Number(r.high),l:Number(r.low),c:Number(r.close),v:Number(r.volume),event:r.event||''}));
  const buckets=new Map();
  for(const candle of chartRows){
    const bucket=Math.floor(candle.t/tfSeconds);
    const prior=buckets.get(bucket);
    if(!prior)buckets.set(bucket,{t:candle.t,o:candle.o,h:candle.h,l:candle.l,c:candle.c,v:candle.v,event:candle.event});
    else{prior.t=candle.t;prior.h=Math.max(prior.h,candle.h);prior.l=Math.min(prior.l,candle.l);prior.c=candle.c;prior.v+=candle.v;if(candle.event)prior.event=prior.event?prior.event+' · '+candle.event:candle.event;}
  }
  const selectedCandles=Array.from(buckets.values());
  return {ok:true,tick:state.tick,serverTime:Date.now(),tickSeconds:TICK_MS/1000,coins,candles,selectedCoin:requestedCoin,range:requestedRange,selectedCandles};
}
function send(res,status,data){
  res.status(status).setHeader('Content-Type','application/json; charset=utf-8').setHeader('Cache-Control','no-store, max-age=0').end(JSON.stringify(data));
}
export default async function handler(req,res){
  if(req.method!=='GET') return send(res,405,{ok:false,error:'Method not allowed'});
  try{
    await ensureSchema();
    const market=await advanceMarket(req.query||{});
    return send(res,200,market);
  }catch(error){
    console.error('Market API error:',error?.message||error);
    return send(res,503,{ok:false,error:'Market temporarily unavailable'});
  }
}
+(n+i+1)).join(',')+')');
      }
      if(vals.length)await client.query(
        'INSERT INTO hc_market_ohlc (timeframe,bucket,coin_id,open,high,low,close,volume,event) VALUES '+marks.join(',')+
        ' ON CONFLICT (timeframe,bucket,coin_id) DO UPDATE SET high=GREATEST(hc_market_ohlc.high,EXCLUDED.high),low=LEAST(hc_market_ohlc.low,EXCLUDED.low),close=EXCLUDED.close,volume=hc_market_ohlc.volume+EXCLUDED.volume,event=COALESCE(EXCLUDED.event,hc_market_ohlc.event)',
        vals
      );
    }
    await client.query('UPDATE hc_market_state SET state=$1::jsonb, updated_at=now() WHERE id=1',[JSON.stringify(state)]);
    await client.query('DELETE FROM hc_market_candles WHERE tick < $1',[state.tick-HISTORY_TICKS]);
    await client.query('COMMIT');
  }catch(error){
    try{await client.query('ROLLBACK')}catch{}
    throw error;
  }finally{client.release()}
  const hist=await p.query('SELECT tick,coin_id,open,high,low,close,volume,event FROM hc_market_candles WHERE tick >= $1 ORDER BY tick ASC, coin_id ASC',[state.tick-CHART_TICKS+1]);
  const hour=await p.query('SELECT DISTINCT ON (coin_id) coin_id,close FROM hc_market_candles WHERE tick <= $1 ORDER BY coin_id,tick DESC',[state.tick-3600]);
  const hourMap=Object.fromEntries(hour.rows.map(r=>[r.coin_id,Number(r.close)]));
  const candles=Object.fromEntries(COINS.map(c=>[c.id,[]]));
  for(const r of hist.rows) candles[r.coin_id].push({t:Number(r.tick),o:Number(r.open),h:Number(r.high),l:Number(r.low),c:Number(r.close),v:Number(r.volume),event:r.event||''});
  const coins=state.coins.map(c=>{
    const previous=hourMap[c.id]||c.price;
    const change1h=(c.price/previous-1)*100;
    return {...COINS.find(x=>x.id===c.id),price:c.price,change1h,trend:c.regime,event:(candles[c.id].at(-1)?.event)||''};
  });
  const requestedCoin=COINS.some(c=>c.id===String(query?.coin||''))?String(query.coin):COINS[0].id;
  const timeframe=String(query?.range||'1s');
  const validTimeframes=['1s','1m','15m','1h','1d'];
  const requestedRange=validTimeframes.includes(timeframe)?timeframe:'1s';
  const tfSeconds=({'1s':1,'1m':60,'15m':900,'1h':3600,'1d':86400})[requestedRange];
  const rangeTicks=({'1s':240,'1m':14400,'15m':86400,'1h':86400,'1d':86400})[requestedRange];
  const rawChart=await p.query('SELECT tick,open,high,low,close,volume,event FROM hc_market_candles WHERE coin_id=$1 AND tick >= $2 ORDER BY tick ASC',[requestedCoin,state.tick-rangeTicks+1]);
  const chartRows=rawChart.rows.map(r=>({t:Number(r.tick),o:Number(r.open),h:Number(r.high),l:Number(r.low),c:Number(r.close),v:Number(r.volume),event:r.event||''}));
  const buckets=new Map();
  for(const candle of chartRows){
    const bucket=Math.floor(candle.t/tfSeconds);
    const prior=buckets.get(bucket);
    if(!prior)buckets.set(bucket,{t:candle.t,o:candle.o,h:candle.h,l:candle.l,c:candle.c,v:candle.v,event:candle.event});
    else{prior.t=candle.t;prior.h=Math.max(prior.h,candle.h);prior.l=Math.min(prior.l,candle.l);prior.c=candle.c;prior.v+=candle.v;if(candle.event)prior.event=prior.event?prior.event+' · '+candle.event:candle.event;}
  }
  const selectedCandles=Array.from(buckets.values());
  return {ok:true,tick:state.tick,serverTime:Date.now(),tickSeconds:TICK_MS/1000,coins,candles,selectedCoin:requestedCoin,range:requestedRange,selectedCandles};
}
function send(res,status,data){
  res.status(status).setHeader('Content-Type','application/json; charset=utf-8').setHeader('Cache-Control','no-store, max-age=0').end(JSON.stringify(data));
}
export default async function handler(req,res){
  if(req.method!=='GET') return send(res,405,{ok:false,error:'Method not allowed'});
  try{
    await ensureSchema();
    const market=await advanceMarket(req.query||{});
    return send(res,200,market);
  }catch(error){
    console.error('Market API error:',error?.message||error);
    return send(res,503,{ok:false,error:'Market temporarily unavailable'});
  }
}
