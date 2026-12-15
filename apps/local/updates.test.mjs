import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {join} from 'node:path';
import {existsSync,mkdirSync} from 'node:fs';
import {fixture} from './test-fixture.mjs';
import {newer,readJSON} from './boot/common.mjs';
import {signedZip} from '../../scripts/package-windows.mjs';
import {assetName,unpack,sha256} from './server/update-package.mjs';
import {updateService,version,latest} from './server/updates.mjs';

const pair=generateKeyPairSync('ed25519');
const next='8.12.3';
function makeZip(v,extra={}){
  const prefix=assetName(v).slice(0,-4)+'/versions/'+v+'/';
  const paths=['runtime/node.exe','apps/local/server/index.mjs','apps/local/cli/index.mjs','apps/local/web/app.js','apps/local/web/index.html'];
  const entries=Object.fromEntries(paths.map(p=>[prefix+p,Buffer.from(p)]));
  entries[prefix+'package.json']=Buffer.from(JSON.stringify({version:v,name:'5kill5',launcher:1}));
  return signedZip({...entries,...extra},pair.privateKey);
}
const zip=makeZip(next);
const release={tag_name:'v'+next,body:'<script>alert(1)</script>',assets:[{name:assetName(next),size:zip.length,digest:'sha256:'+sha256(zip)}]};
test('stable versions only, reject invalid signatures, downgrade, path traversal and wrong package',async()=>{
  assert.equal(newer('0.10.0','0.9.1'),true);
  for(const v of ['1','v9.0.0','1.4.0-beta','../','1.0.0','0.9.9'])assert.equal(newer(v,'1.0.0'),false);
  await assert.rejects(latest(()=>Buffer.from(JSON.stringify({...release,prerelease:true}))));
  const tampered=Buffer.from(zip);tampered[40]^=1;
  for(const input of [tampered,zip.subarray(0,40),makeZip(version),makeZip(next,{[assetName(next).slice(0,-4)+'/versions/'+next+'/../escape']:Buffer.from('x')})]){
    assert.throws(()=>unpack(input,pair.publicKey,version));
  }
  assert.throws(()=>unpack(zip,generateKeyPairSync('ed25519').publicKey,version));
  assert.throws(()=>unpack(zip,pair.publicKey,version,'7.1.1'));
  assert.equal(unpack(zip,pair.publicKey,version).version,next);
});
test('GitHub check and auto-download never install, skip, postpone, consent, rejection and offline mode',async t=>{
  const fx=await fixture();
  t.after(()=>fx.close());
  const root=fx.root,dir=fx.dir;
  fx.file('boot/release-public.pem',pair.publicKey.export({format:'pem',type:'spki'}));
  fx.file('versions/keep','');
  const urls=[];
  let clock=Date.now();
  const req=async url=>{
    urls.push(url);
    return url.endsWith('latest')?Buffer.from(JSON.stringify(release)):zip;
  };
  const options={dir,root,now:()=>clock,request:req,offline:false};
  const svc=updateService(options);
  await svc.handle('updateSettings',{automatic:true,autoDownload:true});
  const result=await svc.handle('updateAuto');
  assert.equal(result.policy.installation,'confirm');
  assert.equal(result.notify,true);
  assert.equal(result.candidate.version,next);
  assert.equal(urls.length,2);
  assert.equal(urls[1],'https://github.com/yhfwww/5kill5/releases/download/v'+next+'/'+assetName(next));
  svc.tick();assert.equal(urls.length,2);
  await assert.rejects(svc.handle('updateInstall',{id:result.candidate.id}));
  await assert.rejects(svc.handle('updateInstall',{confirmed:true,id:'wrong'}));
  assert.equal(existsSync(join(root,'current.json')),false);
  await svc.handle('updateLater',{version:next});
  assert.equal(svc.status().notify,false);
  clock+=86400001;
  assert.equal(svc.status().notify,true);
  await svc.handle('updateSkip',{version:next});
  assert.equal(updateService(options).status().notify,false);
  const offline=updateService({...options,offline:true});
  offline.tick();
  await assert.rejects(offline.handle('updateCheck'));
  assert.equal(urls.length,2);
  await offline.handle('updateUpload',zip);
  const {install}=await offline.handle('updateInstall',{id:offline.status().candidate.id,confirmed:true});
  assert.equal(readJSON(join(root,'versions',install.stage,'package.json')).version,next);
  await svc.handle('updateSettings',{automatic:false,autoDownload:true});
  const paused=updateService(options);
  assert.equal(paused.status().autoDownload,true);
  const count=urls.length;
  paused.tick();
  assert.equal(urls.length,count);
  await paused.handle('updateCheck');
  assert.equal(urls.length,count+1);
  assert.equal(paused.status().candidate,null);
});
test('preference pairs survive restarts, source editing and failed writes',async t=>{
  const fx=await fixture();
  t.after(()=>fx.close());
  const {root,dir}=fx;
  for(const automatic of [false,true])for(const autoDownload of [false,true]){
    const saved=await updateService({root,dir}).handle('updateSettings',{automatic,autoDownload});
    const restarted=updateService({root,dir}).status();
    for(const s of [saved,restarted,readJSON(join(dir,'updates.json'))]){
      assert.deepEqual([s.automatic,s.autoDownload],[automatic,autoDownload]);
    }
  }
  await updateService({dir}).handle('updateSettings',{automatic:false,autoDownload:false});
  assert.equal(updateService({root,dir}).status().autoDownload,true);
  const blocked=join(root,'blocked');
  mkdirSync(join(blocked,'updates.json'),{recursive:true});
  const svc=updateService({dir:blocked,root});
  await assert.rejects(svc.handle('updateSettings',{automatic:true,autoDownload:true}));
  assert.equal(svc.status().automatic,false);
  assert.equal(svc.status().autoDownload,false);
});
test('management only: agent token cannot install or read backups, no self-update of source checkout',async t=>{
  const fx=await fixture();
  t.after(()=>fx.close());
  const status=await fx.manage('updateStatus');
  assert.equal(status.portable,false);
  assert.equal(status.automatic,false);
  const {id:project}=await fx.manage('projects',{path:join(fx.root,'项目 A'),name:'A'});
  const {id:agent}=await fx.manage('agents',{path:join(fx.root,'dsh'),kind:'dsh'});
  const {id}=await fx.manage('bind',{agent,project});
  const {token}=await fx.manage('access',{id,read:true,report:true});
  for(const op of ['updateStatus','updateInstall','updateBackup','updateSettings']){
    assert.equal((await fx.post('manage/'+op,{},token)).status,403);
  }
  assert.equal((await fx.post('manage/updateInstall',{confirmed:true})).status,409);
  const {backup}=await fx.manage('updateBackup');
  assert.ok(existsSync(join(backup,'workspace.db')));
});
