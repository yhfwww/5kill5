import {createPrivateKey,createPublicKey,generateKeyPairSync,sign} from 'node:crypto';
import {existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {spawnSync} from 'node:child_process';
import {zipSync,unzipSync} from 'fflate';
import {assetName,marker,sha256,authenticate} from '../apps/local/server/update-package.mjs';
import {readJSON,validVersion} from '../apps/local/boot/common.mjs';

const root=resolve(import.meta.dirname,'..');
const publisher=join(process.env.LOCALAPPDATA||'', '5kill5-publisher','release.dpapi');
function protect(input,mode){
  const ps=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const program=`$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security;
    $b=[Convert]::FromBase64String([Console]::In.ReadToEnd());
    $bytes=[Security.Cryptography.ProtectedData]::${mode}($b,$null,'CurrentUser');
    [Console]::Out.Write([Convert]::ToBase64String($bytes))`;
  const r=spawnSync(ps,['-NoProfile','-NonInteractive','-Command',program],
    {input:input.toString('base64'),windowsHide:true});
  if(r.status!==0||!r.stdout.length)throw Error('系统密钥保护操作失败');
  return Buffer.from(r.stdout.toString(),'base64');
}
function signingKey(){
  if(process.env.FIVEKILL5_SIGNING_KEY)return createPrivateKey(readFileSync(process.env.FIVEKILL5_SIGNING_KEY));
  if(!existsSync(publisher))throw Error('首次发布请运行 npm run local:package -- --init-key');
  return createPrivateKey({key:protect(readFileSync(publisher),'Unprotect'),format:'der',type:'pkcs8'});
}
export function signedZip(entries,privateKey){
  const raw=Buffer.from(zipSync(entries,{level:6}));
  if(raw.readUInt32LE(raw.length-22)!==0x06054b50||raw.readUInt16LE(raw.length-2)!==0)throw Error('无效的 ZIP 结尾');
  const signature=sign(null,Buffer.from(sha256(raw),'hex'),privateKey);
  const comment=Buffer.from(marker+signature.toString('base64url'));
  raw.writeUInt16LE(comment.length,raw.length-2);
  return Buffer.concat([raw,comment]);
}
function runtimeFiles(){
  const previous=join(root,'dist','5KILL5-v0.1.0-windows-x64.zip');
  const input=process.env.FIVEKILL5_RUNTIME;
  if(input)return {exe:readFileSync(join(input,'node.exe')),license:readFileSync(join(input,'LICENSE.txt'))};
  if(!existsSync(previous))throw Error('请设置 FIVEKILL5_RUNTIME 指向含 node.exe 和 LICENSE.txt 的已核验 Windows x64 运行时目录');
  const zip=readFileSync(previous);
  if(sha256(zip)!=='bb378b47be8670c5c860c35cd6b7a1a650a3d4aa3be345ec367913c5d9480914')throw Error('旧发行包 SHA-256 不匹配');
  const files=unzipSync(zip,{filter:f=>f.name.includes('/runtime/')});
  const path='5KILL5-v0.1.0-windows-x64/runtime/';
  return {exe:files[path+'node.exe'],license:files[path+'LICENSE.txt']};
}
export function build(privateKey,{version,override={},trial=false}={}){
  const pkg=readJSON(join(root,'package.json'));
  version??=pkg.version;
  if(!validVersion(version))throw Error('需要 x.y.z 版本号');
  const outer=assetName(version).slice(0,-4)+(trial?'-trial/':'/');
  const base=outer+'versions/'+version+'/';
  const entries={};
  function add(src,target){
    const path=join(root,src);
    const stat=lstatSync(path);
    if(stat.isSymbolicLink())throw Error('禁止打包链接 '+src);
    if(stat.isDirectory()){
      for(const item of readdirSync(path))add(src+'/'+item,target+'/'+item);
    }else{
      if(!stat.isFile()||/(?:^|\/)\.env|\.db$|\.pem$|\.key$|\.log$|\.sqlite$/i.test(src))throw Error('意外的发行文件 '+src);
      entries[target]=readFileSync(path);
    }
  }
  for(const path of ['cli','server','web','migrations','integrations','prototype/style.css','boot/common.mjs']){
    add('apps/local/'+path,base+'apps/local/'+path);
  }
  for(const dep of Object.keys(pkg.dependencies)){
    const path='node_modules/'+dep;
    if(readJSON(join(root,path,'package.json')).version!==pkg.dependencies[dep])throw Error('请先按锁文件安装依赖');
    add(path,base+path);
  }
  const {exe,license}=runtimeFiles();
  entries[base+'runtime/node.exe']=exe;
  entries[base+'runtime/LICENSE.txt']=license;
  entries[base+'package.json']=Buffer.from(JSON.stringify({...pkg,version},null,2));
  for(const [name,value] of Object.entries(override))entries[base+name]=Buffer.from(value);
  add('LICENSE',outer+'LICENSE');
  add('apps/local/boot',outer+'boot');
  entries[outer+'boot/release-public.pem']=Buffer.from(createPublicKey(privateKey).export({type:'spki',format:'pem'}));
  entries[outer+'current.json']=Buffer.from(JSON.stringify({version}));
  const guide=trial?'windows-trial.txt':'windows-readme.txt';
  entries[outer+'README.txt']=Buffer.from('\ufeff'+readFileSync(join(root,'scripts',guide),'utf8').replace(/\r?\n/g,'\r\n'));
  entries[outer+'start-local.cmd']=Buffer.from([
    '@echo off','setlocal DisableDelayedExpansion','chcp 65001 >nul','cd /d "%~dp0"',
    'title 5KILL5','set "NODE_USE_ENV_PROXY=1"',
    ...(trial?['title 5KILL5 - Local Trial','set "FIVEKILL5_OFFLINE=1"',
      'set "FIVEKILL5_PORT=15515"','set "FIVEKILL5_DATA=%~dp0trial-data"']:[]),
    '"%~dp0versions\\'+version+'\\runtime\\node.exe" "%~dp0boot\\launcher.mjs"',
    'if errorlevel 1 pause','endlocal',''].join('\r\n'));
  return signedZip(entries,privateKey);
}
if(import.meta.main){
  if(process.argv.includes('--init-key')){
    if(!process.env.LOCALAPPDATA||existsSync(publisher))throw Error('发布密钥已存在或本机目录不可用，未覆盖');
    const {privateKey}=generateKeyPairSync('ed25519');
    mkdirSync(dirname(publisher),{recursive:true});
    writeFileSync(publisher,protect(privateKey.export({type:'pkcs8',format:'der'}),'Protect'),{flag:'wx'});
    console.log('已生成当前 Windows 用户专用的发布密钥',publisher);
  }else{
    const trial=process.argv.includes('--trial');
    const key=trial?generateKeyPairSync('ed25519').privateKey:signingKey();
    const version=readJSON(join(root,'package.json')).version;
    const zip=build(key,{trial});
    authenticate(zip,createPublicKey(key));
    const name=trial?assetName(version).replace('.zip','-trial.zip'):assetName(version);
    const dest=join(root,'dist','v'+version+(trial?'-trial':''));
    mkdirSync(dest,{recursive:true});
    writeFileSync(join(dest,name),zip);
    writeFileSync(join(dest,'SHA256SUMS.txt'),sha256(zip)+'  '+name+'\n');
    console.log(join(dest,name),sha256(zip));
  }
}
