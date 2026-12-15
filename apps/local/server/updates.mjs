import {randomUUID} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {backups,newer,readJSON,saveJSON,snapshot,validVersion} from '../boot/common.mjs';
import {assetName,extract,limit,sha256,unpack} from './update-package.mjs';
import {Failure,requireValue} from './files.mjs';

const repo='yhfwww/5kill5';
const day=86400000;
// The scheduler can prepare a package. Only this policy can authorize a switch.
// A future unattended policy must be supplied by the host, never by a request.
export const policy=Object.freeze({
  channel:'stable',installation:'confirm',
  authorize:(info,consent)=>!!info&&consent?.confirmed===true&&info.id===consent.id
});
export const version=JSON.parse(readFileSync(new URL('../../../package.json',import.meta.url))).version;
export async function bounded(stream,max){
  const chunks=[];
  let size=0;
  for await(const chunk of stream){
    size+=chunk.length;
    requireValue(size<=max,'文件过大，已停止读取',413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function download(url,max,timeout){
  const res=await fetch(url,{signal:AbortSignal.timeout(timeout),headers:{'User-Agent':'5KILL5-updater'}});
  requireValue(res.ok&&res.body,'GitHub 暂时不可用，请稍后重试或使用离线包');
  return bounded(res.body,max);
}
export async function latest(get=download){
  const raw=await get('https://api.github.com/repos/'+repo+'/releases/latest',1024*1024,15000);
  const release=JSON.parse(raw);
  const next=release.tag_name?.replace(/^v/,'');
  requireValue(validVersion(next)&&!release.draft&&!release.prerelease,'未找到可用的稳定版');
  const asset=release.assets?.find(a=>a.name===assetName(next));
  requireValue(asset&&asset.size>0&&asset.size<=limit,'此版本没有适用的 Windows x64 压缩包');
  return {version:next,notes:String(release.body||'').slice(0,5000),size:asset.size,
    digest:asset.digest||null,date:release.published_at||null};
}

export function updateService({db,dir,root,request=download,now=Date.now,offline=process.env.FIVEKILL5_OFFLINE==='1',installPolicy=policy}){
  const config=join(dir,'updates.json');
  const settings={automatic:!!root,autoDownload:false,checked:0,skip:'',later:0,latest:null};
  if(existsSync(config)){
    try{
      const saved=readJSON(config);
      if(typeof saved.automatic!=='boolean'||typeof saved.autoDownload!=='boolean'||
        (saved.latest&&!validVersion(saved.latest.version)))throw Error();
      Object.assign(settings,saved);
    }catch{settings.automatic=false}
  }
  const persist=()=>saveJSON(config,settings);
  let busy='',candidate=null,error='',lastTry=0;
  const status=()=>{
    const available=settings.latest&&newer(settings.latest.version,version)?settings.latest:null;
    const resultFile=root&&join(root,'last-update.json');
    return {...settings,version,policy:installPolicy,portable:!!root,dir,backups:backups(dir),offline,
      last:resultFile&&existsSync(resultFile)?readJSON(resultFile):null,
      available,notify:!!available&&settings.skip!==available.version&&now()>=settings.later,
      busy,error,candidate:candidate?.info||null};
  };
  function prepare(bytes,release){
    candidate=null;
    requireValue(root,'源码模式请使用发行包升级');
    const hash=sha256(bytes);
    if(release){
      requireValue(bytes.length===release.size&&(!release.digest||release.digest==='sha256:'+hash),'下载包校验失败');
    }
    const key=readFileSync(join(root,'boot','release-public.pem'));
    const {version:next}=unpack(bytes,key,version,release?.version);
    candidate={bytes,info:{version:next,id:randomUUID(),size:bytes.length,hash,online:!!release}};
  }
  async function fetchPackage(release){
    requireValue(!offline,'当前为离线模式');
    requireValue(release,'当前没有可下载的更新');
    busy='正在下载并验证签名';
    const url='https://github.com/'+repo+'/releases/download/v'+release.version+'/'+assetName(release.version);
    prepare(await request(url,limit,180000),release);
  }
  async function check(automatic){
    requireValue(!offline,'当前为离线模式');
    lastTry=now();
    busy='正在检查 GitHub Releases';
    const release=await latest(request);
    if(settings.latest?.version!==release.version){settings.later=0;settings.skip=''}
    settings.latest=release;
    settings.checked=now();
    persist();
    if(automatic&&root&&settings.automatic&&settings.autoDownload&&status().notify&&!candidate)await fetchPackage(release);
  }
  async function handle(op,data={}){
    if(op==='updateStatus')return status();
    requireValue(!busy,'更新操作正在进行，请稍候',409);
    error='';
    busy='正在处理';
    try{
      switch(op){
        case 'updateCheck':await check(false);break;
        case 'updateAuto':await check(true);break;
        case 'updateSettings':{
          requireValue(typeof data.automatic==='boolean'&&typeof data.autoDownload==='boolean','更新偏好无效');
          // Remember the download choice while scheduled checks are paused.
          // Source checkouts share the data directory but have no download switch.
          const next={...settings,automatic:data.automatic,autoDownload:root?data.autoDownload:settings.autoDownload};
          saveJSON(config,next);
          Object.assign(settings,next);
          break;
        }
        case 'updateSkip':
        case 'updateLater':
          requireValue(status().available?.version===data.version&&data.version,'版本已变化，请刷新');
          settings.skip=op==='updateSkip'?data.version:'';
          settings.later=op==='updateLater'?now()+day:0;
          persist();break;
        case 'updateBackup':
          settings.backup=snapshot(dir,version,db);
          persist();break;
        case 'updateDownload':
          requireValue(root,'源码模式请下载完整发行包');
          await fetchPackage(status().available);break;
        case 'updateUpload':
          requireValue(Buffer.isBuffer(data),'请上传 ZIP 文件');
          prepare(data);break;
        case 'updateCancel':candidate=null;break;
        case 'updateInstall':{
          requireValue(root&&candidate&&installPolicy.authorize(candidate.info,data),
            '请重新核对版本并确认安装',409);
          const key=readFileSync(join(root,'boot','release-public.pem'));
          const {files,version:next}=unpack(candidate.bytes,key,version,candidate.info.version);
          const stage=randomUUID();
          extract(files,join(root,'versions',stage));
          candidate=null;
          return {install:{stage,version:next}};
        }
        default:throw new Failure('未知更新操作');
      }
    }catch(e){
      error=e instanceof Failure?e.message:busy.includes('下载')||busy.includes('检查')?
        '连接 GitHub 失败，请稍后重试或使用离线升级':'操作未完成，请检查磁盘空间、目录权限和文件完整性';
      throw new Failure(error,e instanceof Failure?e.status:422);
    }finally{busy=''}
    return status();
  }
  function tick(){
    if(!offline&&!busy&&settings.automatic&&now()-Math.max(lastTry,settings.checked)>=day)
      handle('updateAuto').catch(()=>{});
  }
  return {handle,status,tick};
}
