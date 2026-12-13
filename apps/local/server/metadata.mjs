import { parseDocument } from 'yaml';

function policy(value,defaultValue,key,issues){
  if(value===undefined)return defaultValue;
  if(['true','yes','on','1'].includes(String(value).toLowerCase()))return true;
  if(['false','no','off','0'].includes(String(value).toLowerCase()))return false;
  issues.push(key+' 不是有效布尔值');
  return false;
}
export function metadata(text,fallback,kind){
  const issues=[];
  const open=kind==='opencode';
  let data={};
  const match=text.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if(!match){
    if(!open||/^---[ \t]*\r?\n/.test(text))issues.push('缺少或未闭合 YAML 文件头');
  }
  else try{
    const doc=parseDocument(match[1],{schema:'core',strict:true,uniqueKeys:true});
    if(doc.errors.length||doc.warnings.length)throw Error();
    data=doc.toJS({maxAliasCount:0});
    if(!data||typeof data!=='object'||Array.isArray(data))throw Error();
  }catch{issues.push('YAML 文件头无效或使用了不支持的语法');data={}}
  const name=typeof data.name==='string'?data.name.trim():'';
  const description=typeof data.description==='string'?data.description.trim():'';
  const version=data.version??data.metadata?.version;
  const declaredVersion=['string','number'].includes(typeof version)?String(version):null;
  if(open){
    const auto=data.metadata?.['opencode/autoinvoke'];
    const visible=auto===undefined?!policy(data['disable-model-invocation'],false,'disable-model-invocation',issues):
      policy(auto,true,'opencode/autoinvoke',issues);
    return {name:fallback,displayName:name||fallback,version:declaredVersion,description,issues,
      model:!!description&&visible,user:null};
  }
  if(!name)issues.push('缺少 name');
  if(!description)issues.push('缺少 description');
  const dsh=kind==='dsh';
  if(dsh&&name&&!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name))issues.push('名称应使用小写字母、数字和连字符');
  const model=dsh?!policy(data['disable-model-invocation'],false,'disable-model-invocation',issues):null;
  const user=dsh?policy(data['user-invocable'],true,'user-invocable',issues):null;
  return {name:name||fallback,version:declaredVersion,
    description,issues,model,user};
}

// Resolution is intentionally limited to the same local filesystem layer.
export function resolveLocal(skills,kind){
  for(const s of skills){
    const peers=skills.filter(x=>x.name===s.name&&!x.issues.length&&!x.incomplete);
    if(s.issues.length)s.status='格式异常';
    else if(s.incomplete)s.status='来源异常';
    else if(kind==='codex')s.status=peers.length>1?'同名待确认':'已发现';
    else{
      const order=x=>kind==='opencode'?-x.precedence:x.rank;
      const best=Math.min(...peers.map(order));
      const winners=peers.filter(x=>order(x)===best);
      s.status=order(s)>best?'预计被遮蔽':winners.length===1?'预计生效':'同级待验证';
      s.preferred=winners.length===1?winners[0].path:null;
    }
  }
  return skills;
}
