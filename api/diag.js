export default async function handler(req,res){
 try{
  const {CLICK,HOUR,ENG}=await import('../lib/game-data.js');
  return res.status(200).setHeader('Content-Type','application/json').end(JSON.stringify({ok:true,clicks:CLICK.length,hour:HOUR.length,energy:ENG.length}));
 }catch(error){
  return res.status(500).setHeader('Content-Type','application/json').end(JSON.stringify({ok:false,error:String(error?.stack||error)}));
 }
}