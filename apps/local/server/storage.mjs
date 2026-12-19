import { DatabaseSync } from 'node:sqlite';
import { readFileSync,mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export function openStore(dir){
  mkdirSync(dir,{recursive:true,mode:0o700});
  const db=new DatabaseSync(join(dir,'workspace.db'));
  try{
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=2500');
    const files=['001_workspace.sql','002_access.sql','003_library.sql','004_opencode.sql','005_hub.sql','006_mcp.sql','007_dsh_plugins.sql','008_connections.sql'];
    const version=db.prepare('PRAGMA user_version').get().user_version;
    if(version>files.length)throw Error('数据库版本过高，请升级管理台');
    if(version>0&&version<files.length){
      db.prepare('VACUUM INTO ?').run(join(dir,'before-v'+version+'-'+randomUUID()+'.db'));
    }
    for(const file of files.slice(version)){
      const sql=readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8');
      if(!['004_opencode.sql','008_connections.sql'].includes(file)){db.exec(sql);continue}
      // Keep views, triggers and dependent IDs intact while widening the kind constraint.
      db.exec('PRAGMA foreign_keys=OFF; PRAGMA legacy_alter_table=ON');
      try{
        transaction(db,()=>{
          db.exec(sql);
          if(db.prepare('PRAGMA foreign_key_check').get())throw Error('升级后数据关联不完整，已回滚');
        });
      }finally{db.exec('PRAGMA legacy_alter_table=OFF; PRAGMA foreign_keys=ON')}
    }
    return db;
  }catch(error){db.close();throw error}
}
export function transaction(db,fn){
  db.exec('BEGIN IMMEDIATE');
  try{
    const result=fn();
    db.exec('COMMIT');
    return result;
  }catch(e){db.exec('ROLLBACK');throw e}
}
