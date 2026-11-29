import test from 'node:test';
import assert from 'node:assert/strict';
import {fileLocationAllowsPage} from '../src/lib/file-locations.js';
import {projectPageAllowed} from '../src/lib/server/policy.js';
test('file permissions compare encoding and Windows casing without widening path boundaries',()=>{
 const file='file:///D:/Shared/Projects/2%20Guides/Catalogs/Sample%20catalog/2027/Sample%20catalog_%202027.pdf';
 assert.ok(projectPageAllowed(file,[file]));
 assert.ok(projectPageAllowed(file.toLowerCase(),[file]));
 assert.ok(fileLocationAllowsPage(file.replace('Sample%20catalog_%20','%53ample catalog_ '),file));
 assert.ok(fileLocationAllowsPage(file,'file:///d:/shared/'));
 for(const candidate of ['file:///D:/Shared-other/file.pdf','file:///E:/Shared/file.pdf','file://server/D:/Shared/file.pdf','file:///D:/Shared/%2F../secret.pdf','file:///D:/Shared/../secret.pdf'])assert.ok(!fileLocationAllowsPage(candidate,'file:///D:/Shared/'),candidate);
 assert.ok(!fileLocationAllowsPage('file:///home/sam/File.pdf','file:///home/sam/file.pdf'),'POSIX paths stay case-sensitive');
 assert.ok(!fileLocationAllowsPage(file+'.bak',file));
});
