export function redact<T>(value:T):T
export function localDay(date?:Date):string
export function readJson<T>(file:string,fallback:T):Promise<T>
export function writeJson(file:string,data:unknown):Promise<void>
export function withFileLock<T>(file:string,fn:()=>Promise<T>):Promise<T>
export function lockedUpdateJson<T>(file:string,fn:(old:T)=>T|undefined|Promise<T|undefined>,fallback:T):Promise<T>
export function appendEvent(file:string,event:unknown):Promise<void>
