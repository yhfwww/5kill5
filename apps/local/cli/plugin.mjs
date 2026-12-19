import {createHash} from 'node:crypto';
import {readFileSync,lstatSync} from 'node:fs';
import {isAbsolute} from 'node:path';

export async function plugin(args){
  const token=process.env.FIVEKILL5_PLUGIN_TOKEN;
  const port=Number(process.env.FIVEKILL5_PLUGIN_PORT||5515);
  if(!token||!Number.isInteger(port)||port<1||port>65535)throw Error('请配置独立的插件备份凭据与端口');
  let bytes;
  const index=args.indexOf('--archive');
  if(index!==-1){
    const file=args.splice(index,2)[1];
    if(!file||!isAbsolute(file)||!/\.(?:tgz|tar\.gz)$/i.test(file))throw Error('请使用本次安装的 TGZ 绝对路径');
    const info=lstatSync(file,{throwIfNoEntry:false});
    if(!info?.isFile()||info.size>32*1024*1024)throw Error('原包不可读或超过 32 MiB');
    bytes=readFileSync(file);
  }
  const [cmd,target,name]=args;
  let data;
  if(cmd==='inspect'&&args.length===3){
    data={profile:target,name,integrity:bytes?'sha512-'+createHash('sha512').update(bytes).digest('base64'):undefined};
  }else if(['backup','record'].includes(cmd)&&target&&args.includes('--confirmed')){
    data={plan:target,mode:cmd,confirmed:true,includeSource:args.includes('--source'),
      archive:cmd==='backup'?bytes?.toString('base64'):undefined};
  }else throw Error('用法：plugin inspect <profile> <包名> 或 plugin backup|record <plan> --confirmed');
  const op=cmd==='inspect'?'pluginInspect':'pluginConfirm';
  const response=await fetch('http://127.0.0.1:'+port+'/local/v1/agent/'+op,{
    method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify(data),redirect:'error',signal:AbortSignal.timeout(30000)
  });
  const result=await response.json();
  if(!response.ok)throw Error(result.error);
  console.log(JSON.stringify(result,null,2));
}
