import type {IncomingMessage,ServerResponse} from 'node:http'
import {desk} from '../server/desk.js'
export default async function handler(req:IncomingMessage & {body?:unknown},res:ServerResponse){
 const remote=!!process.env.VERCEL
 const host=req.headers.host
 if(!host||(!remote&&!/^(localhost|127\.0\.0\.1):\d+$/.test(host))){res.writeHead(403).end();return}
 try{
  let body=''
  if(req.body!==undefined)body=typeof req.body==='string'?req.body:JSON.stringify(req.body)
  else for await(const chunk of req.setEncoding('utf8')){
   body+=chunk
   if(body.length>80000){res.writeHead(413).end();return}
  }
  const url=(remote?'https://':'http://')+host+'/api/desk'
  const headers=new Headers()
  for(const h of ['content-type','origin','cookie','x-library']){
    const v=req.headers[h];if(typeof v==='string')headers.set(h,v)
  }
  const ip=remote?String(req.headers['x-vercel-forwarded-for']||req.headers['x-forwarded-for']||'unknown').split(',')[0]:req.socket.remoteAddress||'local'
  const reply=await desk(new Request(url,{method:req.method,body:req.method==='POST'?body:undefined,headers}),ip)
  res.writeHead(reply.status,Object.fromEntries(reply.headers));res.end(Buffer.from(await reply.arrayBuffer()))
 }catch{res.writeHead(400).end()}
}
