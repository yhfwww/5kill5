import { readFileSync } from 'node:fs';

async function run(){
  const [command,type]=process.argv.slice(2);
  if(command==='connect'){
    const {connect}=await import('./connect.mjs');
    return connect(process.argv.slice(3));
  }
  if(command==='plugin'){
    const {plugin}=await import('./plugin.mjs');
    return plugin(process.argv.slice(3));
  }
  const token=process.env.FIVEKILL5_TOKEN;
  if(!token||!['query','report'].includes(command))throw Error('请设置 FIVEKILL5_TOKEN，并使用 query <查询类型> 或 report < 报告.json');
  const port=Number(process.env.FIVEKILL5_PORT||5515);
  const op=command==='report'?'reports':'query';
  const body=op==='reports'?readFileSync(0,'utf8').replace(/^\uFEFF/,''):JSON.stringify({type});
  const response=await fetch('http://127.0.0.1:'+port+'/local/v1/agent/'+op,{
    method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body,redirect:'error',signal:AbortSignal.timeout(15000)
  });
  const result=await response.json();
  if(!response.ok)throw Error(result.error);
  console.log(JSON.stringify(result,null,2));
}
run().catch(error=>{console.error('5KILL5 · '+error.message);process.exitCode=1});
