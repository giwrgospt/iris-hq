import {copyFile,mkdir,readdir,rm,stat} from 'node:fs/promises'
import {join} from 'node:path'

function localDay(d:Date){
 const pad=(n:number)=>String(n).padStart(2,'0')
 return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`
}

let lastBackup:string|null=null

export async function backupOnce(satoruDir:string){
 const today=localDay(new Date())
 if(lastBackup===today)return
 
 try{
  const backupRoot=join(satoruDir,'backups',today)
  await mkdir(backupRoot,{recursive:true})
  
  for(const file of ['config.json','registry.json']){
   const src=join(satoruDir,file)
   const dest=join(backupRoot,file)
   await copyFile(src,dest).catch(()=>{})
  }
  
  // Keep newest 7 day folders
  const backupsDir=join(satoruDir,'backups')
  const dirs=(await readdir(backupsDir,{withFileTypes:true}).catch(()=>[]))
   .filter(e=>e.isDirectory()&&/^\d{4}-\d{2}-\d{2}$/.test(e.name))
   .map(e=>e.name)
   .sort()
   .reverse()
  
  for(const old of dirs.slice(7)){
   await rm(join(backupsDir,old),{recursive:true,force:true}).catch(()=>{})
  }
  
  lastBackup=today
 }catch(e){
  console.error('Backup failed:',e)
 }
}

export const backupDir=(satoruDir:string)=>join(satoruDir,'backups')
