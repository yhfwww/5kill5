import { mkdtempSync,mkdirSync,writeFileSync,rmSync,realpathSync } from 'node:fs';
import { join,dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { start } from './server/index.mjs';

export async function fixture(){
  const base=realpathSync.native(tmpdir());
  const root=mkdtempSync(join(base,'5kill5-test-'));
  const file=(name,text)=>{
    const target=join(root,name);
    mkdirSync(dirname(target),{recursive:true});
    writeFileSync(target,text);
    return target;
  };
  file('项目 A/AGENTS.md','项目要求');
  file('项目 A/src/AGENTS.override.md','Codex 子目录规则');
  file('项目 A/src/AGENTS.md','DSH 子目录规则');
  file('项目 A/.agents/skills/review/SKILL.md','---\nname: review\n---\n项目核对');
  file('项目 A/outputs/中文 报告.md','研究结果');
  file('codex/AGENTS.md','全局规则');
  file('codex/skills/review/SKILL.md','---\nname: review\n---\n全局核对 <em>原文</em>');
  file('dsh/skills/note.md','---\nname: note\n---\n笔记');
  file('项目 B/hidden.txt','unmanaged');
  const dir=join(root,'store');
  let app=await start({dir,port:0});
  async function stop(){
    const closed=once(app.server,'close');
    app.server.close();
    app.server.closeAllConnections();
    await closed;
  }
  async function post(route,data={},token=app.admin,origin=app.url){
    const headers={'Content-Type':'application/json',Authorization:'Bearer '+token};
    if(origin)headers.Origin=origin;
    const res=await fetch(app.url+'/local/v1/'+route,{method:'POST',headers,body:JSON.stringify(data)});
    const body=await res.json();
    return {status:res.status,body};
  }
  async function manage(op,data){
    const {status,body}=await post('manage/'+op,data);
    if(status!==200)throw Error(op+' '+status+' '+body.error);
    return body;
  }
  return {root,file,dir,get app(){return app},post,manage,
    async restart(){await stop();app=await start({dir,port:0})},
    async close(){
      if(app.server.listening)await stop();
      if(dirname(root)===base&&root.startsWith(join(base,'5kill5-test-')))rmSync(root,{recursive:true,force:true});
    }};
}
