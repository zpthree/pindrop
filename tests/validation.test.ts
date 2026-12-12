import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pdfPinInput, canonicalPage, projectLocation, projectPageAllowed, strictOrigin, pinInput, requireAdmin, reportFilter} from '../src/lib/server/policy.js';
test('strict origins and canonical page identity preserve query and drop hash; pins bounded; roles and filters',()=>{
 assert.equal(canonicalPage('https://EXAMPLE.test:443/path?x=1#pin'),'https://example.test/path?x=1');
 assert.equal(strictOrigin('https://example.test'),'https://example.test');
 for(const url of ['https://example.test/path','https://u:p@example.test','javascript:alert(1)','https://*.example.test']) assert.throws(()=>strictOrigin(url));
 assert.throws(()=>pinInput({selector:'div',x:1.1,y:0}));
 assert.deepEqual(pinInput({selector:'#target',x:.5,y:0}),{selector:'#target',x:.5,y:0});
 assert.throws(()=>requireAdmin({role:'member'})); requireAdmin({role:'admin'});
 assert.deepEqual(reportFilter(new URLSearchParams('projectId=123&status=open&assigneeId=456&q=bug')), {projectId:'123',status:'open',$or:[{assigneeIds:'456'},{assigneeId:'456'}],title:{$regex:'bug',$options:'i'}});
 assert.deepEqual(reportFilter(new URLSearchParams('assigneeIds=456,789')), {$or:[{assigneeIds:{$in:['456','789']}},{assigneeId:{$in:['456','789']}}]});
 assert.deepEqual(reportFilter(new URLSearchParams('status=unresolved')), {status:{$ne:'resolved'}});
 assert.deepEqual(reportFilter(new URLSearchParams('status=all')), {});
 assert.throws(()=>reportFilter(new URLSearchParams('status=invalid')));
});

test('file URLs preserve encoded drive paths without widening approved web origins',()=>{
 const file='file:///D:/Shared/Projects/2%20Guides/Catalogs/Sample%20catalog/2027/Sample%20catalog_%202027.pdf';
 assert.equal(canonicalPage(file),file);
 assert.equal(canonicalPage('file://server/share/My Document.pdf'),'file://server/share/My%20Document.pdf');
 assert.throws(()=>strictOrigin('file:///'));
 for(const url of ['javascript:alert(1)','data:text/html,test','ftp://server/file'])assert.throws(()=>canonicalPage(url));
});

test('project locations accept exact files and bounded file folders',()=>{
 const folder=projectLocation('file:///D:/Shared/');
 const file=projectLocation('file:///D:/Shared/Sample catalog.pdf');
 assert.equal(file,'file:///D:/Shared/Sample%20catalog.pdf');
 assert.ok(projectPageAllowed(file,[folder]));
 assert.ok(projectPageAllowed(file,[file]));
 assert.ok(!projectPageAllowed(file+'/other',[file]));
 assert.ok(!projectPageAllowed('file:///D:/Shared-other/file.pdf',[folder]));
 assert.ok(!projectPageAllowed('file:///E:/Shared/file.pdf',[folder]));
 assert.ok(!projectPageAllowed(file,['https://website.test']));
 assert.equal(projectLocation('https://example.test'),'https://example.test');
 assert.throws(()=>projectLocation('https://example.test/path'));
});

test('PDF pins validate document identity, page number and normalized position',()=>{
 const pin={x:.2,y:.8,pageNumber:2,documentId:'a'.repeat(64)};
 assert.deepEqual(pdfPinInput(pin),pin);
 for(const patch of [{pageNumber:0},{pageNumber:1.5},{pageNumber:Infinity},{documentId:'bad'},{x:2},{y:NaN}])assert.throws(()=>pdfPinInput({...pin,...patch}));
});

test('title search accepts a complete title and ignores whitespace',()=>{
 const title='x'.repeat(200);
 assert.deepEqual(reportFilter(new URLSearchParams({q:title})),{title:{$regex:title,$options:'i'}});
 assert.deepEqual(reportFilter(new URLSearchParams({q:'   '})),{});
});
