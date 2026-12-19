import {spawnSync} from 'node:child_process';
import {join} from 'node:path';

// Fixed program and script. No private material on the command line or in the environment.
export function protectKey(input,open=false){
  if(process.platform!=='win32')throw Error('连接助手需要 Windows 当前用户数据保护服务');
  const script=`$ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Security
    $bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())
    $output=[Security.Cryptography.ProtectedData]::${open?'Unprotect':'Protect'}($bytes,$null,'CurrentUser')
    [Console]::Out.Write([Convert]::ToBase64String($output))`;
  const result=spawnSync(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',script],
    {input:input.toString('base64'),encoding:'utf8',windowsHide:true,timeout:10000});
  if(result.status!==0||!result.stdout)throw Error('无法使用 Windows 当前用户保护密钥，请检查系统账户和 PowerShell');
  return Buffer.from(result.stdout,'base64');
}
