#!/bin/bash
set -e
cd "$(dirname "$0")/.."
npm run build
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --win portable --x64 -c.win.signAndEditExecutable=false
node -e "
const { NtExecutable, NtExecutableResource, Resource, Data } = require('resedit');
const fs=require('fs');
async function setIcon(exePath){
  const exe=NtExecutable.from(fs.readFileSync(exePath));
  const res=NtExecutableResource.from(exe);
  const iconFile=Data.IconFile.from(fs.readFileSync('build/icon.ico'));
  Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, iconFile.icons.map(i=>i.data));
  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
  console.log('icon set', exePath);
}
(async()=>{ await setIcon('release/win-unpacked/LNReader.exe'); await setIcon('release/LNReader.exe'); })();
"
cd build && makensis installer.nsi | tail -2
ls -lah ../release/*.exe
