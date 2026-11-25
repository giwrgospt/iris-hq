import {existsSync} from 'node:fs'
import {readFile,realpath,unlink,writeFile} from 'node:fs/promises'
import {homedir} from 'node:os'
import {dirname,isAbsolute,join,relative} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline/promises'
const root=dirname(dirname(fileURLToPath(import.meta.url))), scope=await realpath(dirname(root)), adapter=join(process.env.PI_CODING_AGENT_DIR??join(homedir(),'.pi','agent'),'extensions','iris-hq.ts');
const tag='// Managed by Iris HQ desktop: do not edit\n', removing=process.argv.includes('--remove');
const content=tag+(await readFile(join(root,'.pi/extensions/iris-hq.ts'),'utf8')).replace('const HOOK_OVERRIDE: string | undefined = undefined',`const HOOK_OVERRIDE: string | undefined = ${JSON.stringify(join(root,'hooks','telemetry.mjs'))}`);
const dir=await realpath(dirname(adapter)).catch(()=>null), rel=dir===null?null:relative(scope,dir);
if(rel===null||isAbsolute(rel)||rel.split(/[\\/]/).includes('..'))throw Error('The agent extension directory resolves outside the allowed workspace.');
const old=existsSync(adapter)?await readFile(adapter,'utf8'):null;if(old&&!old.startsWith(tag))throw Error(`Unmanaged extension preserved: ${adapter}`);
if((removing&&!old)||(!removing&&old)){console.log('No changes needed.');process.exit(0)}
console.log(`${removing?'Remove':'Install'} ${adapter}\n\n${removing?old:content}`);
const rl=createInterface({input:process.stdin,output:process.stdout});let answer;try{answer=await rl.question('Type yes to confirm: ')}finally{rl.close()}
if(answer.trim().toLowerCase()!=='yes'){console.log('No changes made.');process.exit(0)}
if(removing){if(await readFile(adapter,'utf8')===old)await unlink(adapter);else throw Error('Adapter changed after preview; no changes made.')}else await writeFile(adapter,content,{flag:'wx'});
console.log('Saved. In Pi use /reload or restart.');
