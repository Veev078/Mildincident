import {createReadStream} from 'node:fs';
import fs from 'node:fs/promises';import path from 'node:path';import {DatabaseSync,backup} from 'node:sqlite';import {createHash,randomUUID} from 'node:crypto';import {requireThat} from '../errors.js';
import {PREVIEW_STAGING_DIRECTORY} from './previews.js';
async function fileDigest(filename){const hash=createHash('sha256');let bytes=0;for await(const chunk of createReadStream(filename)){bytes+=chunk.length;hash.update(chunk);}return {bytes,sha256:hash.digest('hex')};}
async function files(root,relative='',skipStaging=false){
 const out=[];for(const entry of await fs.readdir(path.join(root,relative),{withFileTypes:true})){const name=path.posix.join(relative,entry.name);requireThat(!entry.isSymbolicLink(),'UNSAFE_BACKUP_PATH','Backups do not follow symbolic links.');if(entry.isDirectory()){if(!skipStaging||name!==PREVIEW_STAGING_DIRECTORY)out.push(...await files(root,name,skipStaging));}else {requireThat(entry.isFile(),'UNSAFE_BACKUP_PATH','Backups require regular files.');out.push(name);}}return out;
}
export async function verifyWorkspaceBackup(root){
 const rootInfo=await fs.lstat(root);requireThat(rootInfo.isDirectory()&&!rootInfo.isSymbolicLink(),'UNSAFE_BACKUP_PATH','Choose a normal backup directory.');
 const manifest=JSON.parse(await fs.readFile(path.join(root,'backup-manifest.json'),'utf8'));
 requireThat(manifest.schemaVersion===1&&Array.isArray(manifest.files),'INVALID_BACKUP','Unknown private backup manifest.');
 const actual=(await files(root)).filter(name=>name!=='backup-manifest.json').sort();requireThat(JSON.stringify(actual)===JSON.stringify(manifest.files.map(f=>f.path).sort()),'INVALID_BACKUP','Backup file inventory changed.');
 for(const file of manifest.files){requireThat(!path.isAbsolute(file.path)&&!file.path.split(/[\\/]/).includes('..'),'INVALID_BACKUP','Invalid backup path.');const actual=await fileDigest(path.join(root,file.path));requireThat(actual.bytes===file.bytes&&actual.sha256===file.sha256,'INVALID_BACKUP','Backup checksum changed.');}
 return {verified:true,files:actual.length};
}
/** Private local backup only. Each SQLite snapshot is consistent; stores are not one global transaction. */
export async function backupWorkspace({source='.local/workspace',destinationRoot='.local/backups',purpose='manual'}={}){
 const inventory=await files(source,'',true);const destination=path.join(destinationRoot,new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8));await fs.mkdir(destination,{recursive:true,mode:0o700});
 try{
  for(const name of inventory.filter(name=>name.endsWith('.sqlite'))){const target=path.join(destination,name);await fs.mkdir(path.dirname(target),{recursive:true,mode:0o700});const db=new DatabaseSync(path.join(source,name),{readOnly:true});try{await backup(db,target);}finally{db.close();}await fs.chmod(target,0o600);}
  // Copy immutable media after database snapshots so their referenced blobs are present.
  for(const name of (await files(source,'',true)).filter(name=>name!=='backup-manifest.json'&&!/(?:\.sqlite|\.sqlite-wal|\.sqlite-shm)$/.test(name))){const target=path.join(destination,name);await fs.mkdir(path.dirname(target),{recursive:true,mode:0o700});await fs.copyFile(path.join(source,name),target);await fs.chmod(target,0o600);}
  const entries=[];for(const name of (await files(destination)).sort()){const info=await fileDigest(path.join(destination,name));entries.push({path:name,...info});}
  const manifest={schemaVersion:1,purpose,createdAt:new Date().toISOString(),scope:'private_workspace_only',globalTransaction:false,engineConnectionIncluded:false,files:entries};await fs.writeFile(path.join(destination,'backup-manifest.json'),JSON.stringify(manifest,null,2),{mode:0o600});await verifyWorkspaceBackup(destination);return {destination,files:entries.length,verified:true};
 }catch(error){throw error;} // Preserve an interrupted backup for inspection; never discard source data.
}

/** Explicit offline restore. Copy/verify before swapping; retain the entire previous workspace. */
export async function restoreWorkspaceBackup(backupRoot,{workspace='.local/workspace'}={}){
 const source=path.resolve(backupRoot),target=path.resolve(workspace),parent=path.dirname(target);
 requireThat(source!==target&&!source.startsWith(target+path.sep)&&!target.startsWith(source+path.sep),'INVALID_BACKUP','Choose a separate verified backup folder, not the current workspace.');
 await verifyWorkspaceBackup(source);
 try{const current=await fs.lstat(target);requireThat(current.isDirectory()&&!current.isSymbolicLink(),'UNSAFE_BACKUP_PATH','The current workspace must be a normal directory.');const inventory=await files(target);requireThat(!inventory.some(f=>/\.sqlite-(?:wal|shm)$/.test(f)),'WORKSPACE_MAY_BE_OPEN','Stop Studio first. Open or unrecovered SQLite journal files are present; nothing was replaced.');}catch(error){if(error.code!=='ENOENT')throw error;}
 await fs.mkdir(parent,{recursive:true,mode:0o700});const suffix=new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8),staging=path.join(parent,'workspace-restore-'+suffix),preserved=path.join(parent,'workspace-preserved-'+suffix);await fs.mkdir(staging,{mode:0o700});
 for(const name of await files(source)){const out=path.join(staging,name);await fs.mkdir(path.dirname(out),{recursive:true,mode:0o700});await fs.copyFile(path.join(source,name),out);await fs.chmod(out,0o600);}
 await verifyWorkspaceBackup(staging);
 // Even a read-only SQLite open may create WAL/SHM siblings. Inspect disposable copies so verified restore bytes stay untouched.
 const checks=path.join(parent,'workspace-check-'+suffix);await fs.mkdir(checks,{mode:0o700});
 try{for(const name of (await files(staging)).filter(n=>n.endsWith('.sqlite'))){const check=path.join(checks,name);await fs.mkdir(path.dirname(check),{recursive:true,mode:0o700});await fs.copyFile(path.join(staging,name),check);await fs.chmod(check,0o600);const db=new DatabaseSync(check,{readOnly:true});try{requireThat(db.prepare('PRAGMA integrity_check').get().integrity_check==='ok','INVALID_BACKUP','A copied SQLite database failed its integrity check.');}finally{db.close();}}}finally{await fs.rm(checks,{recursive:true,force:true});}
 await verifyWorkspaceBackup(staging);
 let moved=false;try{await fs.rename(target,preserved);moved=true;}catch(error){if(error.code!=='ENOENT')throw error;}
 try{await fs.rename(staging,target);}catch(error){if(moved)await fs.rename(preserved,target);throw error;}
 return {restored:true,workspace:target,preserved:moved?preserved:null,verified:true,productionApplied:false};
}
