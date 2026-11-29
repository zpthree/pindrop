import {test} from 'node:test';
import assert from 'node:assert/strict';
import {requestGate} from '../src/lib/server/security.js';
test('extension requests without an Origin require explicit identity hint plus bearer or one-time pairing route',()=>{
 const portal='https://portal.example.test', ext='chrome-extension://abcdefghijklmnopabcdefghijklmnop';
 const headers={'X-Fieldnote-Extension':ext,Authorization:'Bearer sample'};
 assert.equal(requestGate(new Request(portal+'/api/reports',{headers}),portal,[ext]),ext);
 assert.equal(requestGate(new Request(portal+'/api/pair/exchange',{method:'POST',headers:{'X-Fieldnote-Extension':ext}}),portal,[ext]),ext);
 assert.throws(()=>requestGate(new Request(portal+'/api/reports',{headers:{'X-Fieldnote-Extension':ext}}),portal,[ext]));
 assert.throws(()=>requestGate(new Request(portal+'/api/reports',{headers:{...headers,Origin:'https://evil.test'}}),portal,[ext]));
 assert.throws(()=>requestGate(new Request(portal+'/api/reports',{headers:{...headers,Origin:'null'}}),portal,[ext]));
 assert.throws(()=>requestGate(new Request(portal+'/api/reports',{headers}),portal,[]));
});
