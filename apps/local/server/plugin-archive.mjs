import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync,inflateRawSync,crc32} from 'node:zlib';
import {posix} from 'node:path';
import {zipSync} from 'fflate';
import {hash,requireValue as check} from './files.mjs';

export const maxBytes=32*1024*1024, maxFiles=2000;
export const integrity=data=>'sha512-'+createHash('sha512').update(data).digest('base64');
export const validName=name=>typeof name==='string'&&name.length<=214&&/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name);
const utf8=new TextDecoder('utf-8',{fatal:true});
export function safeName(name){
  check(typeof name==='string'&&name.length<=400&&name.split('/').every(p=>p&&
    !/[. ]$|[\\:*?"<>|\x00-\x1f]/.test(p)&&! /^(?:con|nul|aux|prn|com\d|lpt\d)(?:\.|$)/i.test(p)&&
    ! /^(?:__proto__|prototype|constructor|node_modules|\.git|\.ssh|\.aws|\.dsh|\.codex|\.agents|\.env(?:\..*)?|\.npmrc|\.credentials.*|credentials\.json|id_rsa|.*\.(?:pem|key|pfx|p12))$/i.test(p)),
    '文件名不安全或包含敏感文件，已停止归档');
  return name;
}
export function screen(data){
  if(data.includes(0)&&!data.includes('PRIVATE KEY-----'))return;
  check(!/-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|(?:https?|git\+https):\/\/[^\s/]+:[^\s/]+@|\b(?:ghp_|github_pat_|sk-)[a-zA-Z0-9_-]{22,}|(?:_authToken|api[_-]?key|access[_-]?token|password)["']?\s*[:=]\s*["']?[a-z0-9_-]{16,}/i.test(data.toString()),
    '发现疑似密钥或带凭据的地址，已停止归档');
}
export function manifest(files){
  const pkg=JSON.parse(utf8.decode(files.get('package.json')||Buffer.alloc(0)));
  check(validName(pkg.name)&&typeof pkg.version==='string'&&/^[0-9][\w.+-]{0,79}$/.test(pkg.version),'缺少有效包名或版本');
  const patch=[pkg.dsh?.bundle?.patch].flat();
  check(patch.length>0&&patch.every(f=>typeof f==='string'&&files.has(safeName(f.replace(/^\.\//,'')))),'缺少 DSH 组合包声明或补丁文件');
  const warnings=[];
  if(pkg.main&&!files.has(String(pkg.main).replace(/^\.\//,'')))warnings.push('未找到 main 入口');
  if([pkg.dependencies,pkg.peerDependencies,pkg.optionalDependencies].some(x=>x&&Object.keys(x).length))warnings.push('另有依赖，离线安装可能不完整');
  if(['install','preinstall','postinstall','prepare','prepack'].some(k=>pkg.scripts?.[k]))warnings.push('含安装或构建脚本，本次未执行');
  if([...files.keys()].some(f=>f.endsWith('.node')))warnings.push('含平台相关二进制文件');
  if(pkg.engines?.dsh)warnings.push('DSH 版本要求 '+String(pkg.engines.dsh).slice(0,100));
  return {name:pkg.name,version:pkg.version,warnings};
}
export function fingerprint(files){
  return hash(JSON.stringify([...files.keys()].sort().map(n=>[n,hash(files.get(n))])));
}
function checkedFiles(){
  const names=new Set(),files=new Map();
  let bytes=0;
  return {files,add(name,data){
    const key=safeName(name).normalize().toLowerCase();
    bytes+=data.length;
    check(!names.has(key)&&names.size<maxFiles&&bytes<=maxBytes,'归档路径重复、文件过多或过大');
    names.add(key);screen(data);files.set(name,data);
  }};
}

// Portable npm tar metadata. No lifecycle scripts or imports from the candidate.
function octal(buf,offset,size,value){
  const str=value.toString(8).padStart(size-2,'0')+' ';
  check(str.length===size-1,'归档数值过大');buf.write(str,offset,'ascii');
}
function checksum(header){
  let sum=0;
  for(let i=0;i<512;i++)sum+=i>=148&&i<156?32:header[i];
  return sum;
}
export function pack(files){
  const names=[...files.keys()].sort((a,b)=>posix.extname(a).toLowerCase().localeCompare(posix.extname(b).toLowerCase(),'en')||
    posix.basename(a).toLowerCase().localeCompare(posix.basename(b).toLowerCase(),'en')||a.localeCompare(b,'en'));
  const blocks=[];
  for(const name of names){
    const data=files.get(name),h=Buffer.alloc(512);
    let short='package/'+safeName(name),prefix='';
    while(Buffer.byteLength(short)>100&&short.includes('/')){
      const i=short.indexOf('/');
      prefix+=(prefix?'/':'')+short.slice(0,i);short=short.slice(i+1);
    }
    check(Buffer.byteLength(prefix)<=155&&Buffer.byteLength(short)<=100,'文件路径超出 USTAR 限制');
    h.write(short);h.write(prefix,345);h.write('ustar\x0000',257);
    octal(h,100,8,0o644);octal(h,124,12,data.length);octal(h,136,12,499162500);
    h[156]=48;octal(h,329,8,0);octal(h,337,8,0);octal(h,148,8,checksum(h));
    blocks.push(h,data,Buffer.alloc((512-data.length%512)%512));
  }
  blocks.push(Buffer.alloc(1024));
  const bytes=gzipSync(Buffer.concat(blocks),{level:9});bytes[9]=255;
  return bytes;
}
function tarNumber(header,offset,width){
  const raw=header.subarray(offset,offset+width).toString('latin1').replace(/\0+$/,'').trim();
  check(/^[0-7]+$/.test(raw),'归档数值无效');return parseInt(raw,8);
}
function tarText(data){
  const end=data.indexOf(0);
  check(end<0||!data.subarray(end).some(Boolean),'归档路径编码异常');
  return utf8.decode(end<0?data:data.subarray(0,end));
}
export function unpack(bytes){
  check(bytes.length<=maxBytes,'TGZ 超过 32 MiB');
  const raw=gunzipSync(bytes,{maxOutputLength:maxBytes+maxFiles*1024+1024});
  const {files,add}=checkedFiles();
  let i=0,count=0;
  while(raw[i]){
    const h=raw.subarray(i,i+512);
    check(h.length===512&&++count<=maxFiles&&tarNumber(h,148,8)===checksum(h),'TGZ 头校验失败');
    const size=tarNumber(h,124,12),type=h[156];
    const path=[tarText(h.subarray(345,500)),tarText(h.subarray(0,100))].filter(Boolean).join('/');
    check(path.startsWith('package/')&&i+512+size<=raw.length,'无效的 TGZ 目录或长度');
    const name=path.slice(8);
    if(type===53&&size===0){if(name)safeName(name.replace(/\/$/,''))}
    else{
      check(type===48||type===0,'不支持链接、扩展头或特殊文件');
      add(name,raw.subarray(i+512,i+512+size));
    }
    i+=512+Math.ceil(size/512)*512;
  }
  check(raw.length>=i+1024&&!raw.subarray(i).some(Boolean),'TGZ 结尾损坏');
  manifest(files);return files;
}
export const zip=files=>Buffer.from(zipSync(Object.fromEntries(files),{level:0,mtime:new Date(2000,0,1)}));

// Only accept simple ZIPs. Bound actual decompression, not just claimed sizes.
export function unzip(buf,outer=false){
  const end=buf.length-22,max=outer?2*maxBytes+4*1024*1024:maxBytes;
  check(end>=0&&buf.length<=max+2*1024*1024&&buf.readUInt32LE(end)===0x06054b50&&
    buf.readUInt32LE(end+4)===0&&buf.readUInt16LE(end+20)===0,'ZIP 格式无效');
  const n=buf.readUInt16LE(end+10),start=buf.readUInt32LE(end+16);
  check(n>0&&n<=(outer?5:maxFiles)&&start+buf.readUInt32LE(end+12)===end,'ZIP 文件数或目录异常');
  let i=start,total=0;
  const {files,add}=checkedFiles();
  for(let k=0;k<n;k++){
    check(buf.readUInt32LE(i)===0x02014b50,'无效的 ZIP 条目');
    const method=buf.readUInt16LE(i+10),size=buf.readUInt32LE(i+24),compressed=buf.readUInt32LE(i+20);
    const len=buf.readUInt16LE(i+28),off=buf.readUInt32LE(i+42),mode=buf.readUInt16LE(i+40)&0xf000;
    const name=safeName(utf8.decode(buf.subarray(i+46,i+46+len)));
    total+=size;
    check(total<=max&&!(buf[i+8]&1)&&(!mode||mode===0x8000)&&[0,8].includes(method)&&
      buf.readUInt32LE(off)===0x04034b50&&buf.readUInt16LE(off+8)===method&&buf.readUInt16LE(off+26)===len&&
      buf.subarray(i+46,i+46+len).equals(buf.subarray(off+30,off+30+len)),'ZIP 过大或包含不支持的条目');
    const from=off+30+len+buf.readUInt16LE(off+28);
    check(from+compressed<=start,'ZIP 条目越界');
    const data=buf.subarray(from,from+compressed),raw=method===0?data:inflateRawSync(data,{maxOutputLength:size||1});
    check(size===raw.length&&crc32(raw)===buf.readUInt32LE(i+16),'ZIP 内容校验失败');
    if(outer){
      check(['manifest.json','original.tgz','rebuilt.tgz','source.zip','README.txt'].includes(name)&&!files.has(name),'备份目录异常');
      files.set(name,raw);
    }else add(name,raw);
    i+=46+len+buf.readUInt16LE(i+30)+buf.readUInt16LE(i+32);
  }
  check(i===end,'ZIP 中央目录不完整');return files;
}
