import {createHash,verify} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {unzipSync} from 'fflate';
import {newer} from '../boot/common.mjs';
import {requireValue} from './files.mjs';

export const limit=128*1024*1024;
export const sha256=buf=>createHash('sha256').update(buf).digest('hex');
export const assetName=version=>'5KILL5-v'+version+'-windows-x64.zip';
export const marker='5KILL5-1:';
// The publisher signs the digest of a ZIP with an empty end-of-directory comment.
// The fixed-length comment carries the signature. Verify before reading ANY entries.
export function authenticate(bytes,key){
  const length=marker.length+86;
  const end=bytes.length-length;
  requireValue(bytes.length<=limit&&end>=22&&bytes.readUInt32LE(end-22)===0x06054b50&&
    bytes.readUInt16LE(end-2)===length&&bytes.subarray(end,end+marker.length).toString()===marker,
    '请选择带 5KILL5 发布签名的 Windows x64 ZIP');
  const signature=bytes.subarray(end+marker.length).toString('utf8');
  const digest=createHash('sha256').update(bytes.subarray(0,end-2)).update(Buffer.alloc(2)).digest();
  requireValue(/^[a-zA-Z0-9_-]{86}$/.test(signature)&&verify(null,digest,key,Buffer.from(signature,'base64url')),
    '发布签名验证失败，请重新下载官方安装包');
}
export function unpack(bytes,key,current,expected){
  authenticate(bytes,key);
  const files=new Map(),names=new Set();
  let total=0,version;
  const entries=unzipSync(bytes,{filter(entry){
    const match=/^5KILL5-v([\d.]+)-windows-x64\/versions\/([\d.]+)\/(.+)$/.exec(entry.name);
    if(!match)return false;
    const [,outer,v,file]=match;
    requireValue(outer===v&&newer(v,current)&&(!expected||v===expected)&&(!version||version===v),
      '升级包版本不匹配，或版本不高于当前版本');
    version=v;
    requireValue(file.split('/').every(s=>s&&!/[. ]$|[\\:*?"<>|\x00-\x1f]/.test(s))&&
      !names.has(file.toLowerCase()),'升级包文件路径无效');
    names.add(file.toLowerCase());
    total+=entry.originalSize;
    requireValue(total<=320*1024*1024&&names.size<=5000,'升级包解压大小或文件数超限');
    return true;
  }});
  for(const [path,content] of Object.entries(entries)){
    files.set(path.split('/').slice(3).join('/'),content);
  }
  for(const file of ['runtime/node.exe','apps/local/server/index.mjs','apps/local/cli/index.mjs',
    'apps/local/web/app.js','apps/local/web/index.html','package.json']){
    requireValue(files.get(file)?.length,'升级包缺少 '+file);
  }
  const pkg=JSON.parse(Buffer.from(files.get('package.json')).toString('utf8'));
  requireValue(pkg.name==='5kill5'&&pkg.version===version&&pkg.launcher===1,'该版本需要重新解压完整发行包');
  return {version,files};
}
export function extract(files,dest){
  mkdirSync(dest);
  for(const [name,bytes] of files){
    const file=join(dest,...name.split('/'));
    mkdirSync(dirname(file),{recursive:true});
    writeFileSync(file,bytes,{flag:'wx'});
  }
}
