import { DatabaseSync } from 'node:sqlite';
import { readFileSync,mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export function openStore(dir){
  mkdirSync(dir,{recursive:true,mode:0o700});
  const db=new DatabaseSync(join(dir,'workspace.db'));
  try{
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=2500');
    const files=['001_workspace.sql','002_access.sql','003_library.sql'];
    const version=db.prepare('PRAGMA user_version').get().user_version;
    if(version>files.length)throw Error('数据库版本过高，请升级管理台');
    if(version>0&&version<files.length){
      db.prepare('VACUUM INTO ?').run(join(dir,'before-v'+version+'-'+randomUUID()+'.db'));
    }
    for(const file of files.slice(version)){
      db.exec(readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8'));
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
