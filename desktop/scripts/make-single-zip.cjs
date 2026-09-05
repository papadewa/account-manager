const fs=require('fs'), path=require('path'), {execSync}=require('child_process');
const src='release/Account-Manager-v1.0.0-Windows-x64-Portable.exe';
const dstRoot='release/_staging_single';
const appFolder=path.join(dstRoot,'Account Manager');
if(fs.existsSync(dstRoot)) fs.rmSync(dstRoot,{recursive:true,force:true});
fs.mkdirSync(appFolder,{recursive:true});
fs.copyFileSync(src, path.join(appFolder,'Account Manager.exe'));
console.log('copied', fs.statSync(path.join(appFolder,'Account Manager.exe')).length);
for(const d of ['database','profiles','icons','cache','backups','logs','settings']){
  const dir=path.join(appFolder,'Data',d);
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'.keep'),'');
}
fs.copyFileSync('README.txt', path.join(appFolder,'README.txt'));
console.log('staged', fs.readdirSync(appFolder));
const zipPath='release/Account-Manager-v1.0.0-Windows-x64-Portable.zip';
if(fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
execSync(`powershell -NoProfile -Command "Compress-Archive -Path '${appFolder}' -DestinationPath '${path.resolve(zipPath)}' -Force"`,{stdio:'inherit'});
console.log('zip bytes', fs.statSync(zipPath).length);
console.log('done', zipPath);
