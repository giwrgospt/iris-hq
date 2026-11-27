import {appendFile,mkdir,rename,stat} from 'node:fs/promises'
import {join} from 'node:path'

const MAX_SIZE=1024*1024 // 1 MB
let logPath:string|null=null

export function init(userDataPath:string){
 logPath=join(userDataPath,'logs','crash.log')
}

export async function log(message:string){
 if(!logPath)return
 try{
  const dir=join(logPath,'..')
  await mkdir(dir,{recursive:true})
  const ts=new Date().toISOString()
  const line=`[${ts}] ${message}\n`
  await appendFile(logPath,line)
  
  // Rotate if > 1 MB
  const size=(await stat(logPath).catch(()=>({size:0}))).size
  if(size>MAX_SIZE){
   const old=logPath+'.1'
   await rename(logPath,old).catch(()=>{})
  }
 }catch{
  // Never throw from logging
 }
}

export const logDir=()=>logPath?join(logPath,'..'):null
