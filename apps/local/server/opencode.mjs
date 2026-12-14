import path from 'node:path';
import {readdirSync} from 'node:fs';
import {metadata,resolveLocal} from './metadata.mjs';

// Higher groups win, and within one group a nearer project directory wins.
// Only walk the already authorised part of the workspace ancestry.
export function inspectOpenCode({agent,project,dirs,scope},{locate,textFile,identify,explanation}){
  const rules=[],skills=[],warnings=[],locations=[];
  function rule(root,dir,names){
    for(const name of names){
      const relative=path.join(dir,name);
      try{
        const entry=textFile(root,relative);
        if(name==='AGENTS.md')entry.ruleId=identify(entry.path);
        rules.push(entry);
        return true;
      }catch(e){
        if(e.code==='ENOENT')continue;
        warnings.push(path.join(root,relative)+' · '+explanation(e));
        return true;
      }
    }
    return false;
  }
  if(scope!=='skills'){
    if(agent){
      if(!rule(agent.home_key,'.',['AGENTS.md'])&&agent.claude_path)rule(agent.claude_path,'.',['CLAUDE.md']);
    }else for(const dir of [...dirs].reverse())rule(project.root_path,dir,['AGENTS.md','CLAUDE.md']);
  }
  function source(root,relative,label,precedence){
    const location={path:path.join(root,relative),source:label,state:'未找到',rank:null,precedence,links:[]};
    locations.push(location);
    function read(dir,file,id,layout){
      const relativeFile=path.join(dir,file);
      try{
        const entry=textFile(root,relativeFile);
        skills.push({...entry,...metadata(entry.text,id,'opencode'),source:label,rank:null,
          precedence,layout,live:identify(entry.path)});
      }catch(e){warnings.push(path.join(root,relativeFile)+' · '+explanation(e))}
    }
    function walk(dir,depth){
      if(depth>32){warnings.push(path.join(root,dir)+' · 分组目录层数超限');return}
      let entries;
      try{
        entries=readdirSync(locate(root,dir,true),{withFileTypes:true});
      }catch(e){
        if(depth===0)location.state=e.code==='ENOENT'?'未找到':explanation(e);
        if(e.code!=='ENOENT')warnings.push(path.join(root,dir)+' · '+explanation(e));
        return;
      }
      location.state='已检查';
      if(depth&&entries.some(item=>item.name==='SKILL.md')){
        read(dir,'SKILL.md',path.basename(dir),'bundle');
        return;
      }
      for(const item of entries){
        if(item.name.startsWith('.'))continue;
        if(item.isSymbolicLink()){if(!depth)location.links.push(item.name);continue}
        if(item.isDirectory())walk(path.join(dir,item.name),depth+1);
        else if(!depth&&item.isFile()&&item.name.endsWith('.md')&&item.name!=='SKILL.md'){
          read(dir,item.name,item.name.slice(0,-3),'flat');
        }
      }
    }
    walk(relative,0);
  }
  if(scope!=='rules'){
    if(agent){
      source(agent.home_key,'skills','OpenCode 全局',40000);
      if(agent.shared_path)source(agent.shared_path,'skills','用户共享',30000);
      if(agent.claude_path)source(agent.claude_path,'skills','Claude 兼容',20000);
      JSON.parse(agent.skill_dirs).forEach((root,i)=>source(root,'.','自定义',60000+i));
    }else{
      dirs.forEach((dir,i)=>{
        source(project.root_path,path.join(dir,'.opencode/skills'),'OpenCode 项目',50000+i);
        source(project.root_path,path.join(dir,'.agents/skills'),'项目共享',30001+i);
        source(project.root_path,path.join(dir,'.claude/skills'),'Claude 项目兼容',20001+i);
      });
    }
  }
  return {rules,skills:resolveLocal(skills,'opencode'),locations,warnings};
}
