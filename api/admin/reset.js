import { timingSafeEqual } from 'node:crypto';
import { Pool, neonConfig } from '@neondatabase/serverless';
import ws from 'ws';
neonConfig.webSocketConstructor=ws;
function send(res,status,payload){res.status(status).setHeader('Cache-Control','no-store').setHeader('Content-Type','application/json; charset=utf-8').end(JSON.stringify(payload))}
export default async function handler(req,res){
  if(req.method!=='POST')return send(res,405,{ok:false});
  const expected=process.env.TELEGRAM_SETUP_KEY||'';
  const received=String(req.headers['x-admin-reset-key']||'');
  if(!expected||received.length!==expected.length||!timingSafeEqual(Buffer.from(received),Buffer.from(expected)))return send(res,403,{ok:false});
  let pool,client;
  try{
    if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL missing');
    pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
    client=await pool.connect();
    await client.query('CREATE TABLE IF NOT EXISTS hamster_players (telegram_id TEXT PRIMARY KEY, username TEXT, first_name TEXT, state JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(), request_window_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), request_count INTEGER NOT NULL DEFAULT 0, tap_window_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), tap_count INTEGER NOT NULL DEFAULT 0, last_coco_at TIMESTAMPTZ, tap_tokens DOUBLE PRECISION NOT NULL DEFAULT 8, tap_refill_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');
    await client.query('CREATE TABLE IF NOT EXISTS hamster_action_log (telegram_id TEXT NOT NULL, request_id TEXT NOT NULL, response JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (telegram_id, request_id))');
    await client.query('BEGIN');
    await client.query('DELETE FROM hamster_action_log');
    const result=await client.query('DELETE FROM hamster_players');
    await client.query('COMMIT');
    return send(res,200,{ok:true,playersReset:result.rowCount});
  }catch(error){
    if(client){try{await client.query('ROLLBACK')}catch{}}
    console.error('Admin reset failed',error?.message||error);
    return send(res,500,{ok:false,error:'Reset failed'});
  }finally{if(client)try{client.release()}catch{};if(pool)try{await pool.end()}catch{}}
}
