import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const root = fileURLToPath(new URL('../',import.meta.url));
const keys = ['briefing','meeting','approval','workspace','command','server','pantry','lounge'];
export function parseCard(text) {
  const fail = (msg) => { throw new Error(`Mission Card: ${msg}`); };
  const header = (name) => text.match(new RegExp(`^${name}:\\s*([^\\r\\n]+)`, 'm'))?.[1]?.trim() || fail(`missing ${name}`);
  if (!text.trim().startsWith('=== MISSION CARD ===') || !text.trim().endsWith('=== END CARD ===')) fail('missing card delimiters');
  const [body,roomText] = text.split('ROOM LABELS (key = label):');
  if (!roomText) fail('missing room labels');
  const rows = body.split(/\r?\n/).filter(l=>l.startsWith('|')).slice(2);
  const team = rows.map(line=>{
    const fields = line.split('|').slice(1,-1).map(s=>s.trim());
    if(fields.length!==5) fail(`bad team row: ${line}`);
    const [name,role,worksIn,character,details]=fields;
    if(!/^[a-z]+$/.test(name)) fail(`invalid member name: ${name}`);
    if(!role || role.length>48 || !character) fail(`missing or invalid role/character: ${name}`);
    if(!['command','workspace','server','briefing'].includes(worksIn)) fail(`invalid work room: ${name} → ${worksIn}`);
    return {name,role,worksIn,character,...(details && details!=='-' ? {details} : {})};
  });
  if(team.length<2 || team.length>10) fail('expected 2–10 members');
  if(new Set(team.map(x=>x.name)).size!==team.length) fail('duplicate member name');
  if(team[0].role!=='lead' || team.filter(x=>x.role==='lead').length!==1) fail('exactly one lead is required and must be first');
  const rooms={};
  for(const line of roomText.trim().split(/\r?\n/).slice(0,-1)){
    if(!line.trim()) continue;
    const match=line.match(/^([a-z]+)\s*=\s*(.+)$/);
    if(!match || !keys.includes(match[1]) || Object.hasOwn(rooms,match[1])) fail(`unknown or duplicated room: ${line}`);
    rooms[match[1]]=match[2].trim();
  }
  if(keys.some(k=>!rooms[k])) fail('missing room label(s)');
  const uiAccent=header('UI_ACCENT').match(/#[0-9a-fA-F]{6}$/)?.[0] || fail('invalid UI_ACCENT hex color');
  return {appName:header('APP_NAME'),uiAccent,team,rooms};
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const input = await readFile(process.argv[2] || resolve(root,'mission.card.md'),'utf8');
    const json=JSON.stringify(parseCard(input),null,2)+'\n';
    if(!process.argv[2]) {
      const dir=resolve(root,'app/src/renderer/src');
      await mkdir(dir,{recursive:true});
      const out=resolve(dir,'card.generated.json'), tmp=`${out}.tmp-${randomUUID()}`;
      await writeFile(tmp,json,'utf8'); await rename(tmp,out);
    }
    console.log(json.trimEnd());
  } catch(error) {console.error(error.message); process.exitCode=1;}
}
