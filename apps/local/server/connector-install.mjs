import {generateKeyPairSync} from 'node:crypto';
import {join} from 'node:path';
import {lstatSync,mkdirSync,readFileSync,writeFileSync,unlinkSync} from 'node:fs';
import {directory,hash,requireValue,Failure} from './files.mjs';
import {transaction} from './storage.mjs';
import {protectKey} from '../cli/protection.mjs';

const quote=value=>"'"+value.replaceAll("'","''")+"'";
const stat=file=>lstatSync(file,{throwIfNoEntry:false});
function ownedFile(file,expected){
  const info=stat(file);
  if(!info)return null;
  requireValue(expected&&info.isFile()&&info.nlink===1&&info.size<128*1024,'目标位置已有其他文件或链接，助手不会覆盖');
  const bytes=readFileSync(file);
  requireValue(hash(bytes)===expected,'助手文件已被修改，请先手动移走冲突文件');
  return bytes;
}
export function installer(db,dir,{runtime,cli,port}){
  const get=id=>db.prepare('SELECT * FROM dsh_connectors WHERE agent_id=?').get(id);
  function inspect(a){
    requireValue(a.kind==='dsh','目前仅支持 DSH');
    const home=a.home_key;
    const dirs=[join(home,'skills'),join(home,'skills','5kill5-connect'),join(directory(dir),'connectors')];
    const skill=join(dirs[1],'SKILL.md'),config=join(dirs[2],a.id+'.bin');
    const old=get(a.id);
    const command='& '+quote(runtime)+' '+quote(cli)+' connect '+quote(config);
    const text=readFileSync(new URL('../integrations/5kill5-connect/SKILL.md',import.meta.url),'utf8').replaceAll('{{HELPER}}',()=>command);
    let problem='',before,encrypted;
    try{
      requireValue(process.platform==='win32','当前连接助手需要 Windows');
      directory(home);
      for(const d of dirs)if(stat(d))directory(d);
      requireValue(old||!stat(dirs[1]),'已有同名技能目录，请先手动移走，助手不会覆盖');
      before=ownedFile(skill,old?.skill_digest);
      encrypted=ownedFile(config,old?.config_digest);
    }catch(e){problem=e instanceof Failure?e.message:'请检查目录访问权限'}
    const ready=!!(old&&before&&encrypted&&old.skill_digest===hash(text)&&old.port===port());
    const plan=hash(JSON.stringify([a.id,old?.public_key,!!before,!!encrypted,hash(text),port()]));
    return {info:{skill,ready,problem,plan,installed:!!old},dirs,config,before,encrypted,text};
  }
  function install(a,data){
    const {info,dirs,config,before,encrypted,text}=inspect(a);
    requireValue(!info.problem,info.problem);
    requireValue(data.confirmed===true&&info.plan===data.plan,'安装信息已变化，请重新查看',409);
    const {privateKey,publicKey}=generateKeyPairSync('ed25519');
    let bytes;
    try{
      bytes=protectKey(Buffer.from(JSON.stringify({id:a.id,home:a.home_key,port:port(),
        key:privateKey.export({format:'pem',type:'pkcs8'})})));
    }catch(e){throw new Failure(e.message)}
    const written=[];
    function replace(file,previous,content){
      if(previous)ownedFile(file,hash(previous));
      writeFileSync(file,content,{flag:previous?'w':'wx',mode:0o600,flush:true});
      written.push({file,previous});
    }
    try{
      for(const d of dirs){
        if(!stat(d))mkdirSync(d);
        directory(d);
      }
      return transaction(db,()=>{
        replace(config,encrypted,bytes);
        replace(info.skill,before,text);
        db.prepare('DELETE FROM dsh_connectors WHERE agent_id=?').run(a.id);
        db.prepare('INSERT INTO dsh_connectors VALUES(?,?,?,?,?)').run(a.id,
          publicKey.export({format:'pem',type:'spki'}),hash(text),hash(bytes),port());
        return {installed:true};
      });
    }catch{
      for(const {file,previous} of written.reverse()){
        if(previous)writeFileSync(file,previous);else unlinkSync(file);
      }
      throw new Failure('安装失败，请检查目录权限后重试');
    }
  }
  return {inspect:a=>inspect(a).info,install,get};
}
